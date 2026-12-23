import React, { useEffect, useRef, useState } from 'react';
import { isAddress, parseUnits } from 'ethers';
import type { Dictionary } from '@/i18n/dictionary';
import type { Eip1193Provider } from '@/types/protocol';
import {
  CROSS_CHAINS,
  CROSSCHAIN_FEE_RECIPIENT,
  executeCrossQuote,
  executeSolanaQuote,
  fetchCrossQuote,
  getSolanaWallet,
  isSolanaAddress,
  pollCrossStatus,
  QUOTE_TTL_MS,
  type CrossChainInfo,
  type CrossDirection,
  type CrossQuote,
} from '@/adapters/crosschainRelay';
import { plainErrorMessage } from '@/lib/plainError';

type Stage =
  | 'idle'
  | 'quoted'
  | 'step1'
  | 'waiting'
  | 'step2ready'
  | 'step2'
  | 'done'
  | 'refunded';

interface Props {
  locale: 'zh' | 'en';
  t: { [K in keyof Dictionary['bridge']]: string };
  account: string | null;
  walletProvider: Eip1193Provider | null;
  shieldedBnbBalance: number;
  vaultUnlocked: boolean;
  onConnect: () => void;
  onUnlockVault: () => void;
  shieldDeposit: (amountBnb: string) => Promise<unknown>;
  unshieldWithdraw: (amount: string, recipient: string, selfSubmit: boolean) => Promise<unknown>;
  pushToast: (kind: 'success' | 'error', title: string, body?: string) => void;
}

const fmt = (v: string, digits = 6) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return n.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '.0');
};

/** Cross-chain tab: native coin (Ethereum / Robinhood / Base /
 *  X Layer / Solana) <-> Shielded BNB (BSC privacy pool) via Relay,
 *  no own bridge liquidity. Two wallet signatures each way; UNNAMED
 *  1% per transfer is inside the Relay quote (appFees). Solana origin
 *  signs with Phantom; Solana destination is a plain recipient. */
export const CrosschainPanel: React.FC<Props> = (props) => {
  const { t } = props;
  const [chain, setChain] = useState<CrossChainInfo>(CROSS_CHAINS[0]);
  const [direction, setDirection] = useState<CrossDirection>('in');
  const [solanaAccount, setSolanaAccount] = useState<string | null>(null);
  const [amount, setAmount] = useState('0.01');
  const [recipient, setRecipient] = useState<string | null>(null);
  const [quote, setQuote] = useState<CrossQuote | null>(null);
  // Preview quotes (no wallet connected) are display-only: their steps
  // belong to a placeholder address and must never be executed. After
  // connecting, the preview is dropped and a fresh quote is required.
  const [quoteIsPreview, setQuoteIsPreview] = useState(false);
  const [stage, setStage] = useState<Stage>('idle');
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [step2Amount, setStep2Amount] = useState('');
  const [selfSubmit, setSelfSubmit] = useState(false);
  const [, setTick] = useState(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!quote || stage !== 'quoted') return;
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [quote, stage]);

  const inbound = direction === 'in';
  const recipDefault = inbound || chain.evm ? props.account ?? '' : '';
  const recip = (recipient ?? recipDefault).trim();
  const recipValid =
    inbound || chain.evm
      ? isAddress(recip) && !/^0x0{40}$/i.test(recip)
      : isSolanaAddress(recip);
  const amtNum = Number(amount) || 0;
  const quoteExpired = quote != null && Date.now() - quote.fetchedAt > QUOTE_TTL_MS;

  // Connecting a wallet invalidates any preview quote.
  useEffect(() => {
    if ((props.account || solanaAccount) && quoteIsPreview) {
      setQuote(null);
      setQuoteIsPreview(false);
      setStage('idle');
    }
  }, [props.account, solanaAccount, quoteIsPreview]);

  const reset = (dir: CrossDirection, ch: CrossChainInfo = chain) => {
    setDirection(dir);
    setChain(ch);
    setRecipient(null);
    setQuote(null);
    setQuoteIsPreview(false);
    setStage('idle');
    setStatusText('');
    setAmount(dir === 'in' ? ch.defaultAmount : '0.02');
  };

  const connectSolana = async (): Promise<string | null> => {
    const wallet = getSolanaWallet();
    if (!wallet) {
      props.pushToast('error', t.crossSolanaNeedPhantom);
      return null;
    }
    try {
      const { publicKey } = await wallet.connect();
      const addr = publicKey.toString();
      setSolanaAccount(addr);
      return addr;
    } catch (err) {
      props.pushToast('error', t.crossSolanaNeedPhantom, plainErrorMessage(err, props.locale));
      return null;
    }
  };

  const getQuote = async (): Promise<CrossQuote | null> => {
    const solanaIn = inbound && !chain.evm;
    const preview = solanaIn ? !solanaAccount : !props.account;
    // A typed-but-invalid recipient is an error; an empty one is fine
    // for a preview (placeholder below) but not for a real quote.
    if ((recip !== '' && !recipValid) || amtNum <= 0 || (!preview && !recipValid)) {
      props.pushToast('error', t.invalidRecipient);
      return null;
    }
    if (!preview && !inbound && amtNum > props.shieldedBnbBalance) {
      props.pushToast('error', t.invalidAmount);
      return null;
    }
    setBusy(true);
    try {
      const q = await fetchCrossQuote({
        direction,
        chain,
        amountWei: parseUnits(amount.trim(), inbound ? chain.decimals : 18),
        // Preview: quote against a public placeholder address so
        // visitors see fees/estimated received before connecting.
        // Display-only — handleStep1 refuses preview quotes.
        user: solanaIn
          ? solanaAccount ?? '11111111111111111111111111111111'
          : props.account ?? CROSSCHAIN_FEE_RECIPIENT,
        recipient: recipValid
          ? recip
          : inbound || chain.evm
            ? CROSSCHAIN_FEE_RECIPIENT
            : '11111111111111111111111111111111',
      });
      if (!alive.current) return null;
      setQuote(q);
      setQuoteIsPreview(preview);
      setStage('quoted');
      return q;
    } catch (err) {
      props.pushToast('error', t.crossQuoteBtn, plainErrorMessage(err, props.locale, 'quote'));
      return null;
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const runBridgeLeg = async (q: CrossQuote): Promise<boolean> => {
    if (inbound && !chain.evm) {
      const wallet = getSolanaWallet();
      const payer = solanaAccount ?? (await connectSolana());
      if (!wallet || !payer) throw new Error(t.crossSolanaNeedPhantom);
      await executeSolanaQuote(wallet, payer, q);
    } else {
      if (!props.walletProvider) throw new Error(t.crossNeedWallet);
      await executeCrossQuote(props.walletProvider, q);
    }
    setStage('waiting');
    setStatusText(t.crossWaiting);
    const final = await pollCrossStatus(q.requestId, (s) => {
      if (alive.current) setStatusText(`${t.crossWaiting} (${s})`);
    });
    if (final === 'refund') {
      setStage('refunded');
      setStatusText(t.crossRefunded);
      return false;
    }
    if (final !== 'success') {
      throw new Error(`Bridge status: ${final}. Check Relay with requestId ${q.requestId}`);
    }
    return true;
  };

  const handleStep1 = async () => {
    if (quoteIsPreview || (inbound && !chain.evm ? !solanaAccount : !props.account)) {
      if (inbound && !chain.evm) void connectSolana();
      else props.onConnect();
      return;
    }
    if (!quote || quoteExpired) {
      await getQuote();
      return;
    }
    if (!props.vaultUnlocked) {
      props.onUnlockVault();
      return;
    }
    setBusy(true);
    setStage('step1');
    try {
      if (inbound) {
        const ok = await runBridgeLeg(quote);
        if (!ok) return;
        const out = Number(quote.amountOut);
        setStep2Amount(String(Math.max(out - 0.0005, 0).toFixed(6)));
        setStage('step2ready');
        setStatusText('');
      } else {
        // Withdraw shielded BNB to the connected BSC address first;
        // the bridge leg is step 2 (re-quoted there if expired).
        if (!props.account) throw new Error(t.crossNeedWallet);
        await props.unshieldWithdraw(amount.trim(), props.account, selfSubmit);
        setStage('step2ready');
      }
    } catch (err) {
      props.pushToast('error', t.crosschainTitle, plainErrorMessage(err, props.locale));
      setStage('quoted');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const handleStep2 = async () => {
    setBusy(true);
    setStage('step2');
    try {
      if (inbound) {
        await props.shieldDeposit(step2Amount.trim());
      } else {
        let q = quote;
        if (!q || Date.now() - q.fetchedAt > QUOTE_TTL_MS) {
          q = await getQuote();
          if (!q) {
            setStage('step2ready');
            return;
          }
        }
        const ok = await runBridgeLeg(q);
        if (!ok) return;
      }
      setStage('done');
      setStatusText(t.crossDone);
      props.pushToast('success', t.crossDone);
    } catch (err) {
      props.pushToast('error', t.crosschainTitle, plainErrorMessage(err, props.locale));
      setStage('step2ready');
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const feeRow = (label: string, fee: { amountFormatted: string; amountUsd: string; symbol: string }) => (
    <div className="flex items-center justify-between gap-2 text-[12px] text-muted">
      <span>{label}</span>
      <span className="tnum text-ink">
        {fmt(fee.amountFormatted)} {fee.symbol} (${fmt(fee.amountUsd, 4)})
      </span>
    </div>
  );

  const btnCls =
    'w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] uppercase leading-snug disabled:opacity-40';
  const btnStyle = { backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' } as const;

  return (
    <div className="max-w-xl space-y-5">
      <div className="border border-line bg-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold uppercase">{t.crosschainTitle}</div>
          <span className="px-1.5 py-0.5 border border-accent text-accent text-[12px] font-semibold">
            {t.crosschainBadge}
          </span>
        </div>
        <p className="text-xs text-muted leading-relaxed">{t.crosschainBody}</p>
      </div>

      <div>
        <label className="block text-[12px] text-muted uppercase mb-1.5">{t.crossChainLabel}</label>
        <div className="grid grid-cols-5 border border-line font-mono text-[12px] font-semibold">
          {CROSS_CHAINS.map((ch) => (
            <button
              key={ch.key}
              type="button"
              disabled={busy}
              onClick={() => reset(direction, ch)}
              className="py-3 px-1 min-h-[44px] border-r last:border-r-0 border-line/40 text-[12px] leading-tight"
              style={{
                backgroundColor: chain.key === ch.key ? 'var(--bg-inverse)' : 'var(--bg-surface)',
                color: chain.key === ch.key ? 'var(--text-inverse)' : 'var(--text-muted)',
              }}
            >
              {ch.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 border border-line font-mono text-[12px] font-semibold">
        {(
          [
            ['in', `${chain.symbol} → ${props.locale === 'zh' ? '隐私 BNB' : 'SHIELDED BNB'}`],
            ['out', `${props.locale === 'zh' ? '隐私 BNB' : 'SHIELDED BNB'} → ${chain.symbol}`],
          ] as [CrossDirection, string][]
        ).map(([dir, label]) => (
          <button
            key={dir}
            type="button"
            disabled={busy}
            onClick={() => reset(dir)}
            className="py-3 px-2 min-h-[44px] border-r last:border-r-0 border-line/40 text-[12px]"
            style={{
              backgroundColor: direction === dir ? 'var(--bg-inverse)' : 'var(--bg-surface)',
              color: direction === dir ? 'var(--text-inverse)' : 'var(--text-muted)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div>
        <label className="block text-[12px] text-muted uppercase mb-1.5">
          {t.crossAmountLabel} ({inbound ? chain.symbol : 'Shielded BNB'})
        </label>
        <input
          type="number"
          step="0.01"
          min="0"
          value={amount}
          disabled={busy || stage === 'step2ready'}
          onChange={(e) => {
            setAmount(e.target.value);
            setQuote(null);
            setStage('idle');
          }}
          className="w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent"
        />
        {inbound && (
          <div className="grid grid-cols-3 border border-line mt-2">
            {chain.presets.map((d) => (
              <button
                key={d}
                type="button"
                disabled={busy}
                onClick={() => {
                  setAmount(String(d));
                  setQuote(null);
                  setStage('idle');
                }}
                className="py-2.5 min-h-[44px] border-r last:border-r-0 border-line/40 text-[12px] font-semibold tnum"
                style={{
                  backgroundColor:
                    Number(amount) === d ? 'var(--bg-inverse)' : 'var(--bg-surface)',
                  color: Number(amount) === d ? 'var(--text-inverse)' : 'var(--text-primary)',
                }}
              >
                {d} {chain.symbol}
              </button>
            ))}
          </div>
        )}
      </div>

      <div>
        <label className="block text-[12px] text-muted uppercase mb-1.5">
          {inbound ? t.crossRecipientIn : `${t.crossRecipientOut} (${chain.name})`}
        </label>
        <input
          type="text"
          value={recipient ?? recipDefault}
          disabled={busy || stage === 'step2ready'}
          onChange={(e) => {
            setRecipient(e.target.value);
            setQuote(null);
            setStage('idle');
          }}
          placeholder={!inbound && !chain.evm ? t.crossSolanaRecipientPh : "0x…"}
          autoComplete="off"
          spellCheck={false}
          className="w-full px-3.5 py-3 border border-line bg-surface text-sm font-semibold break-all text-ink focus:outline-none focus:border-accent"
        />
        {recip !== '' && !recipValid && (
          <p className="mt-1.5 text-[12px] text-accent font-semibold">{t.invalidRecipient}</p>
        )}
        <p className="mt-1.5 text-[12px] text-muted leading-relaxed">{t.crossFreshWarn}</p>
      </div>

      {inbound && !chain.evm ? (
        <p className="text-[12px] text-muted leading-relaxed">
          {solanaAccount ? `${t.crossSolanaConnected}: ${solanaAccount}` : t.crossSolanaNote}
        </p>
      ) : (
        !props.account && (
          <p className="text-[12px] text-muted leading-relaxed">{t.crossNeedWallet}</p>
        )
      )}

      {quote && stage !== 'idle' && (
        <div className="border border-line/60 bg-surface p-3.5 space-y-1.5">
          {feeRow(t.crossFeeOurs, quote.appFee)}
          {feeRow(t.crossFeeBridge, quote.bridgeFee)}
          {feeRow(t.crossFeeGas, quote.gasFee)}
          <div className="flex items-center justify-between text-[12px] text-muted">
            <span>{t.crossSwapImpact}</span>
            <span className="tnum text-ink">{quote.swapImpactPct}%</span>
          </div>
          <div className="flex items-center justify-between text-[12px] text-muted">
            <span>{t.crossTimeEst}</span>
            <span className="tnum text-ink">
              ~{quote.timeEstimateSec} {t.crossSeconds}
            </span>
          </div>
          <div className="flex items-center justify-between font-semibold text-xs pt-1">
            <span>{t.crossEstReceive}</span>
            <span className="tnum text-accent">
              {fmt(quote.amountOut)} {quote.symbolOut} (${fmt(quote.amountOutUsd, 2)})
            </span>
          </div>
          <div className="flex items-center justify-between text-[12px] text-muted">
            <span>{t.crossMinReceive}</span>
            <span className="tnum">
              {fmt(quote.minAmountOut)} {quote.symbolOut}
            </span>
          </div>
          {quoteIsPreview && (
            <p className="text-[12px] text-accent font-semibold leading-relaxed pt-1">
              {t.crossPreviewNote}
            </p>
          )}
        </div>
      )}

      {statusText && (
        <div className="border border-accent bg-recessed p-3.5 text-xs leading-relaxed">
          {statusText}
        </div>
      )}

      {stage === 'step2ready' && inbound && (
        <div>
          <label className="block text-[12px] text-muted uppercase mb-1.5">
            {t.crossStep2Amount}
          </label>
          <input
            type="number"
            step="0.001"
            min="0"
            value={step2Amount}
            disabled={busy}
            onChange={(e) => setStep2Amount(e.target.value)}
            className="w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent"
          />
        </div>
      )}

      {stage !== 'done' && stage !== 'step2ready' && (
        <button
          type="button"
          disabled={busy}
          onClick={stage === 'quoted' || stage === 'refunded' ? handleStep1 : getQuote}
          className={btnCls}
          style={btnStyle}
        >
          {busy
            ? t.crossQuoting
            : stage === 'quoted' &&
                (inbound && !chain.evm ? !solanaAccount : !props.account)
              ? inbound && !chain.evm
                ? t.crossSolanaConnectBtn
                : t.connectRequiredBtn
              : stage === 'quoted' && quoteExpired
                ? t.crossRequoteBtn
                : stage === 'quoted' || stage === 'refunded'
                  ? inbound
                    ? `${t.crossStep1In} (${chain.name})`
                    : t.crossStep1Out
                  : t.crossQuoteBtn}
        </button>
      )}
      {stage === 'step2ready' && (
        <button type="button" disabled={busy} onClick={handleStep2} className={btnCls} style={btnStyle}>
          {busy ? t.crossWaiting : inbound ? t.crossStep2In : t.crossStep2Out}
        </button>
      )}

      {!inbound && stage !== 'done' && (
        <label className="flex items-start gap-2 text-[12px] text-muted leading-relaxed cursor-pointer select-none">
          <input
            type="checkbox"
            checked={selfSubmit}
            disabled={busy}
            onChange={(e) => setSelfSubmit(e.target.checked)}
            className="accent-[var(--accent)] mt-0.5"
          />
          <span>{t.selfSubmitLabel}</span>
        </label>
      )}

      <p className="text-[12px] text-muted leading-relaxed">{t.crossPrivacy}</p>
    </div>
  );
};
