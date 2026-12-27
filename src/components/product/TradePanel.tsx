import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUnits, isAddress, parseUnits } from 'ethers';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';

import {
  fetchShieldLeaves,
  fetchTokenInfo,
  quoteShieldTrade,
  reconcileShieldIndices,
  shieldBalances,
  shieldConfig,
  shieldDeposit,
  shieldTrade,
  shieldWithdraw,
  type ShieldQuote,
  type TokenInfo,
} from '@/adapters/shieldRouter';
import { GhostBtn, PrimaryBtn } from './shared';

const inputCls =
  'w-full bg-recessed border border-line px-3 py-3 text-base min-h-[48px] outline-none focus:border-accent';
const labelCls = 'block text-[12px] font-mono font-semibold tracking-[0.080em] uppercase text-muted mt-4 mb-1.5';

function fmt(amount: bigint, decimals: number, maxFrac = 6): string {
  const s = formatUnits(amount, decimals);
  const [i, f = ''] = s.split('.');
  const frac = f.slice(0, maxFrac).replace(/0+$/, '');
  return frac ? `${i}.${frac}` : i;
}

/**
 * Website trading panel: deposit BNB (free) -> paste token, quote/route
 * -> private buy/sell (local proof, 1% fee 50/10/20/20) -> unnamed
 * positions -> withdraw to any recipient address (free).
 * Same ShieldRouter pool + note core as the TG Bot.
 */
export const TradePanel: React.FC = () => {
  const {
    account,
    walletProvider,
    setWalletModalOpen,
    vaultStatus,
    setVaultGateOpen,
    pushToast,
    cfg,
    chainId,
    setChainId,
  } = useAppStore();
  const { t } = useI18n();
  const ta = t.tradeApp;
  const isXlayer = chainId === 196;
  const sym = cfg.nativeSymbol; // BNB on BSC, OKB on X Layer
  /** Dictionary copy is written for BSC; on X Layer swap the native
   *  symbol / chain name so no BNB wording leaks into the OKB pool. */
  const L = (text: string): string =>
    isXlayer ? text.replace(/BNB/g, 'OKB').replace(/BSC/g, 'X Layer') : text;
  const relayerLive = cfg.relayerUrls.length > 0;
  const sc = useMemo(() => {
    try {
      return shieldConfig(cfg);
    } catch {
      return null;
    }
  }, [cfg]);

  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [depositAmt, setDepositAmt] = useState('0.01');
  const [tokenAddr, setTokenAddr] = useState('');
  const [tokenInfo, setTokenInfo] = useState<TokenInfo | null>(null);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [tradeAmt, setTradeAmt] = useState('0.005');
  const [slippage, setSlippage] = useState('5');
  const [quote, setQuote] = useState<ShieldQuote | null>(null);
  const [withdrawAmt, setWithdrawAmt] = useState('0.005');
  // Recipient defaults to the connected wallet until the user edits it;
  // any 0x address is allowed.
  const [withdrawTo, setWithdrawTo] = useState<string | null>(null);
  const recipient = (withdrawTo ?? account?.publicAddress ?? '').trim();
  const recipientValid = isAddress(recipient) && !/^0x0{40}$/i.test(recipient);
  const [selfSubmitChoice, setSelfSubmitChoice] = useState(false);
  // No X Layer relayer yet: self-submit is forced there (and labelled).
  const selfSubmit = relayerLive ? selfSubmitChoice : true;
  const setSelfSubmit = setSelfSubmitChoice;
  const [balTick, setBalTick] = useState(0);

  // Deep-link prefill (ai.md / SDK / terminals):
  // '#/trade?action=buy&token=0x…&amount=0.01&chain=bsc|xlayer'
  // Prefill only — never auto-quote-sign or auto-trade; the user
  // still reviews and confirms every step.
  useEffect(() => {
    const q = window.location.hash.split('?')[1];
    if (!q) return;
    const p = new URLSearchParams(q);
    const token = (p.get('token') || '').trim();
    if (isAddress(token) && !/^0x0{40}$/i.test(token)) setTokenAddr(token);
    const act = (p.get('action') || p.get('side') || '').toLowerCase();
    if (act === 'buy' || act === 'sell') setSide(act);
    const amt = (p.get('amount') || '').trim();
    if (/^[0-9]+(\.[0-9]+)?$/.test(amt) && Number(amt) > 0) setTradeAmt(amt);
    const ch = (p.get('chain') || '').toLowerCase();
    const target = ch === 'xlayer' || ch === '196' ? 196 : ch === 'bsc' || ch === '56' ? 56 : null;
    if (target && target !== chainId) void setChainId(target as typeof chainId);
    // Run once on mount; chainId/setChainId intentionally excluded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const balances = useMemo(
    () =>
      sc && vaultStatus === 'unlocked'
        ? shieldBalances(sc.routerAddress, sc.chainId)
        : null,
    // balTick forces recompute after each flow
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sc, vaultStatus, balTick]
  );

  const refreshBalances = useCallback(async () => {
    try {
      const leaves = await fetchShieldLeaves(cfg);
      reconcileShieldIndices(leaves, cfg.chainId, cfg.poolAddress);
    } catch {
      /* offline: keep local view */
    }
    setBalTick((x) => x + 1);
  }, [cfg]);

  useEffect(() => {
    if (vaultStatus === 'unlocked') void refreshBalances();
  }, [vaultStatus, refreshBalances]);

  // Token/quote from the other chain must never carry over.
  useEffect(() => {
    setTokenAddr('');
    setTokenInfo(null);
    setQuote(null);
    setBalTick((x) => x + 1);
  }, [chainId]);

  if (!sc) return null;

  // Withdrawals via relayer need only the unlocked vault — no wallet
  // connection (e.g. after importing a TG credential). Wallet is only
  // required for deposit/trade and for wallet self-submit.
  const requireVault = (): boolean => {
    if (vaultStatus !== 'unlocked') {
      setVaultGateOpen(true);
      return false;
    }
    if (selfSubmit && (!account || !walletProvider)) {
      setWalletModalOpen(true);
      return false;
    }
    return true;
  };

  const requireReady = (): boolean => {
    if (!account || !walletProvider) {
      setWalletModalOpen(true);
      return false;
    }
    if (vaultStatus !== 'unlocked') {
      setVaultGateOpen(true);
      return false;
    }
    return true;
  };

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setProgress('');
    try {
      const detail = await fn();
      pushToast('success', ta.done, detail);
      await refreshBalances();
    } catch (e) {
      const raw = (e as Error).message || '';
      const detail = /user rejected|user denied|ACTION_REJECTED/i.test(raw)
        ? ta.errCancelled
        : raw.length > 180 || /CALL_EXCEPTION|execution reverted|0x[0-9a-fA-F]{40,}/.test(raw)
          ? ta.errGeneric
          : raw || ta.errGeneric;
      pushToast('error', ta.failed, detail);
    } finally {
      setBusy('');
      setProgress('');
    }
  };

  const onDeposit = () =>
    requireReady() &&
    run('deposit', async () => {
      const amountWei = parseUnits(depositAmt || '0', 18);
      const res = await shieldDeposit({
        walletProvider: walletProvider!,
        account: account!.publicAddress,
        amountWei,
        cfg,
        onProgress: setProgress,
      });
      return `+${fmt(amountWei, 18)} Shielded ${sym} · ${res.txHash.slice(0, 10)}…`;
    });

  const amountIn = (info: TokenInfo): bigint => {
    let amt: bigint;
    try {
      amt = parseUnits(tradeAmt || '0', side === 'buy' ? 18 : info.decimals);
    } catch {
      throw new Error(ta.badAmount);
    }
    if (amt <= 0n) throw new Error(ta.badAmount);
    if (balances) {
      if (side === 'sell') {
        const held =
          balances.tokens.find((x) => x.token.toLowerCase() === info.address.toLowerCase())?.amount ?? 0n;
        if (amt > held)
          throw new Error(
            ta.sellExceeds.replace('{have}', fmt(held, info.decimals, 2)).replace('{symbol}', info.symbol)
          );
      } else if (amt > balances.bnbWei) {
        throw new Error(ta.buyExceeds.replace('{have}', fmt(balances.bnbWei, 18)));
      }
    }
    return amt;
  };

  // Trade/quote both go through here: if the user never pressed
  // "quote" (or edited the address since), fetch token info first
  // instead of failing.
  const ensureTokenInfo = async (): Promise<TokenInfo> => {
    const addr = tokenAddr.trim();
    if (!isAddress(addr)) throw new Error(ta.badTokenAddr);
    if (tokenInfo && tokenInfo.address.toLowerCase() === addr.toLowerCase()) return tokenInfo;
    setProgress(ta.quotingFirst);
    const info = await fetchTokenInfo(addr, cfg);
    setTokenInfo(info);
    return info;
  };

  const onQuote = () =>
    run('quote', async () => {
      const info = await ensureTokenInfo();
      const q = await quoteShieldTrade({
        token: info.address,
        isBuy: side === 'buy',
        amountIn: amountIn(info),
        slippageBps: Math.round((Number(slippage) || 0) * 100),
        cfg,
      });
      setQuote(q);
      return `${info.symbol} · ${q.channelLabel}`;
    });

  const onTrade = () =>
    requireReady() &&
    run('trade', async () => {
      const info = await ensureTokenInfo();
      const amt = amountIn(info);
      // Re-quote right before proving so minAmountOut is fresh.
      const q = await quoteShieldTrade({
        token: info.address,
        isBuy: side === 'buy',
        amountIn: amt,
        slippageBps: Math.round((Number(slippage) || 0) * 100),
        cfg,
      });
      setQuote(q);
      const res = await shieldTrade({
        token: info.address,
        tokenSymbol: info.symbol,
        tokenDecimals: info.decimals,
        isBuy: side === 'buy',
        amountIn: amt,
        quote: q,
        slippageBps: Math.round((Number(slippage) || 0) * 100),
        selfSubmitProvider: selfSubmit ? walletProvider : null,
        cfg,
        onProgress: setProgress,
      });
      const out =
        side === 'buy'
          ? `+${fmt(res.amountY, info.decimals, 2)} ${info.symbol}`
          : `+${fmt(res.amountY, 18)} Shielded ${sym}`;
      return `${out} · fee ${fmt(res.fee, 18)} ${sym} · via ${res.via} · ${res.txHash.slice(0, 10)}…`;
    });

  const onWithdraw = () =>
    requireVault() &&
    run('withdraw', async () => {
      if (!recipientValid) throw new Error(ta.withdrawBadAddress);
      const amount = parseUnits(withdrawAmt || '0', 18);
      const res = await shieldWithdraw({
        account: recipient,
        recipient,
        token: null,
        amount,
        selfSubmitProvider: selfSubmit ? walletProvider : null,
        cfg,
        onProgress: setProgress,
      });
      return `+${fmt(amount, 18)} ${sym} → ${recipient.slice(0, 8)}… · via ${res.via}`;
    });

  const onUnwrap = (token: string, symbol: string, decimals: number, amount: bigint) =>
    requireVault() &&
    run('unwrap', async () => {
      if (!recipientValid) throw new Error(ta.withdrawBadAddress);
      const res = await shieldWithdraw({
        account: recipient,
        recipient,
        token,
        amount,
        selfSubmitProvider: selfSubmit ? walletProvider : null,
        cfg,
        onProgress: setProgress,
      });
      return `+${fmt(amount, decimals, 2)} ${symbol} → ${recipient.slice(0, 8)}… · via ${res.via}`;
    });

  const estOut =
    quote && tokenInfo
      ? side === 'buy'
        ? `≈ ${fmt(quote.netOut, tokenInfo.decimals, 2)} ${tokenInfo.symbol}`
        : `≈ ${fmt(quote.netOut, 18)} Shielded ${sym}`
      : '—';

  return (
    <section className="mt-10 border border-line bg-surface p-5 md:p-7">
      <h2 className="text-lg md:text-2xl font-semibold tracking-[-0.01em]">
        {ta.panelTitle} · {cfg.network.chainName}
      </h2>
      <p className="mt-2 text-sm md:text-base leading-relaxed text-muted max-w-[820px]">
        {isXlayer ? ta.panelLeadXlayer : ta.panelLead}
      </p>
      <p className="mt-2 text-[12px] font-mono text-muted break-all">
        {ta.poolLabel} ({cfg.network.chainName} · chain {cfg.chainId}): {sc.routerAddress}
      </p>
      <p className="mt-1 text-[12px] text-muted">{ta.chainSwitchHint}</p>
      {isXlayer && (
        <div className="mt-3 border border-accent bg-recessed p-3.5 text-sm leading-relaxed">
          <p>{ta.xlayerColdStart}</p>
          {!relayerLive && <p className="mt-1.5 text-muted">{ta.xlayerRelayerPending}</p>}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {!account ? (
          <PrimaryBtn onClick={() => setWalletModalOpen(true)}>{ta.connect}</PrimaryBtn>
        ) : (
          <span className="text-sm">
            {ta.wallet}: <span className="font-mono break-all">{account.publicAddress}</span>
          </span>
        )}
        {account && vaultStatus !== 'unlocked' && (
          <GhostBtn onClick={() => setVaultGateOpen(true)}>{ta.unlock}</GhostBtn>
        )}
        <GhostBtn onClick={() => void refreshBalances()}>{ta.syncBtn}</GhostBtn>
      </div>

      {balances && (
        <div className="mt-5 border border-line divide-y divide-line/50">
          <div className="p-4 flex flex-wrap justify-between gap-2">
            <span className="text-sm text-muted">{L(ta.shieldedBnb)}</span>
            <b className="text-base">{fmt(balances.bnbWei, 18)}</b>
          </div>
          <div className="p-4">
            <span className="text-sm text-muted">{ta.positions}</span>
            {balances.tokens.length === 0 ? (
              <p className="mt-1 text-sm text-muted">{ta.noPositions}</p>
            ) : (
              balances.tokens.map((p) => (
                <div key={p.token} className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm">
                    <b>{p.symbol}</b>{' '}
                    <span className="font-mono text-[12px] text-muted break-all">{p.token}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <b>{fmt(p.amount, p.decimals, 2)}</b>
                    <button
                      type="button"
                      className="text-xs font-semibold uppercase tracking-[0.050em] underline underline-offset-4 min-h-[44px]"
                      disabled={!!busy}
                      onClick={() => {
                        setTokenAddr(p.token);
                        setSide('sell');
                        setTradeAmt(formatUnits(p.amount, p.decimals));
                      }}
                    >
                      {ta.sellTab}
                    </button>
                    <button
                      type="button"
                      className="text-xs font-semibold uppercase tracking-[0.050em] underline underline-offset-4 min-h-[44px]"
                      disabled={!!busy}
                      onClick={() => onUnwrap(p.token, p.symbol, p.decimals, p.amount)}
                    >
                      {ta.unwrapBtn}
                    </button>
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-x-8">
        <div>
          <h3 className="mt-7 text-base font-semibold">{L(ta.depositTitle)}</h3>
          <label className={labelCls}>{L(ta.depositAmt)}</label>
          <input className={inputCls} inputMode="decimal" value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} />
          <div className="mt-3">
            <PrimaryBtn onClick={onDeposit}>{busy === 'deposit' ? ta.busy : L(ta.depositBtn)}</PrimaryBtn>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted">{ta.depositHint}</p>

          <h3 className="mt-7 text-base font-semibold">{ta.withdrawTitle}</h3>
          <label className={labelCls}>{L(ta.withdrawAmt)}</label>
          <input className={inputCls} inputMode="decimal" value={withdrawAmt} onChange={(e) => setWithdrawAmt(e.target.value)} />
          <label className={labelCls}>{ta.withdrawTo}</label>
          <input
            className={inputCls + ' font-mono text-sm'}
            placeholder={ta.withdrawToPlaceholder}
            value={withdrawTo ?? account?.publicAddress ?? ''}
            onChange={(e) => setWithdrawTo(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {recipient !== '' && !recipientValid && (
            <p className="mt-2 text-sm text-accent">{ta.withdrawBadAddress}</p>
          )}
          <p className="mt-2 text-sm leading-relaxed text-muted">{ta.withdrawHint}</p>
          <div className="mt-3">
            <GhostBtn onClick={onWithdraw}>{busy === 'withdraw' ? ta.busy : ta.withdrawBtn}</GhostBtn>
          </div>
        </div>

        <div>
          <h3 className="mt-7 text-base font-semibold">{ta.tokenTitle}</h3>
          <label className={labelCls}>{L(ta.tokenAddr)}</label>
          <input
            className={inputCls + ' font-mono text-sm'}
            placeholder={ta.tokenPlaceholder}
            value={tokenAddr}
            onChange={(e) => {
              setTokenAddr(e.target.value);
              setQuote(null);
              setTokenInfo(null);
            }}
          />
          {tokenInfo && (
            <p className="mt-2 text-sm">
              <b>{tokenInfo.symbol}</b> {tokenInfo.name} · {tokenInfo.decimals} decimals
              {tokenInfo.blocked && <span className="block text-accent">{ta.blocked}</span>}
            </p>
          )}

          <h3 className="mt-7 text-base font-semibold">{ta.buyTitle}</h3>
          <div className="mt-3 flex gap-2">
            {(['buy', 'sell'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => {
                  setSide(s);
                  setQuote(null);
                }}
                className={
                  'flex-1 min-h-[48px] border text-xs font-semibold tracking-[0.050em] uppercase ' +
                  (side === s ? 'border-accent bg-recessed' : 'border-line')
                }
              >
                {s === 'buy' ? ta.buyTab : ta.sellTab}
              </button>
            ))}
          </div>
          <label className={labelCls}>{side === 'buy' ? L(ta.buyAmt) : ta.sellAmt}</label>
          <input className={inputCls} inputMode="decimal" value={tradeAmt} onChange={(e) => setTradeAmt(e.target.value)} />
          <label className={labelCls}>{ta.slippage}</label>
          <input className={inputCls} inputMode="decimal" value={slippage} onChange={(e) => setSlippage(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-3">
            <GhostBtn onClick={onQuote}>{busy === 'quote' ? ta.busy : ta.quoteBtn}</GhostBtn>
            <PrimaryBtn onClick={onTrade}>
              {busy === 'trade' ? ta.busy : side === 'buy' ? ta.buyBtn : ta.sellBtn}
            </PrimaryBtn>
          </div>
          {quote && (
            <p className="mt-3 text-sm leading-relaxed">
              {ta.route}: <b>{quote.channelLabel}</b> · {ta.estOut}: <b>{estOut}</b>
              <span className="block text-muted">{isXlayer ? ta.feeLineXlayer : ta.feeLine}</span>
            </p>
          )}
        </div>
      </div>

      <label className="mt-6 flex items-start gap-3 text-sm leading-relaxed cursor-pointer min-h-[44px]">
        <input
          type="checkbox"
          className="mt-1 w-5 h-5 shrink-0"
          checked={selfSubmit}
          disabled={!relayerLive}
          onChange={(e) => setSelfSubmit(e.target.checked)}
        />
        <span>
          {relayerLive ? ta.selfSubmit : ta.xlayerRelayerPending}
          <span className="block text-muted">{ta.selfSubmitWarn}</span>
        </span>
      </label>
      <p className="mt-2 text-sm leading-relaxed text-muted">{ta.proofNote}</p>
      {progress && <p className="mt-2 text-sm font-mono">{progress}</p>}
    </section>
  );
};
