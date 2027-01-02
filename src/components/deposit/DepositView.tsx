import React, { useEffect, useState } from 'react';
import { isAddress } from 'ethers';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { fmtNum, shortenHex } from '@/lib/crypto';
import { BackupPanel } from '@/components/backup/BackupPanel';
import { CrosschainPanel } from '@/components/deposit/CrosschainPanel';
import { ShieldTransferPanel } from '@/components/deposit/ShieldTransferPanel';
import { FixedDenomPanel } from '@/components/deposit/FixedDenomPanel';
import { PqTransferPanel } from '@/components/deposit/PqTransferPanel';
import { plainErrorMessage } from '@/lib/plainError';

type BridgeTab = 'shield' | 'unshield' | 'crosschain' | 'transfer' | 'fixed' | 'pq' | 'backup';

const STANDARD_DENOMS = [0.1, 0.5, 1.0, 5.0];

/** Deposit entry wired to the ShieldRouter pool — same on-chain pool contract
 *  as the Trade page and the TG Bot, but website notes/balances are
 *  self-custodial and separate from TG by default. Withdrawals are free
 *  and can go to any recipient address (default: connected wallet). */
export const DepositView: React.FC = () => {
  const {
    account,
    setWalletModalOpen,
    publicBnbBalance,
    shieldedBnbBalance,
    pool,
    selectedPool,
    shieldDeposit,
    unshieldWithdraw,
    pushToast,
    vaultStatus,
    setVaultGateOpen,
    prefetchProof,
    navigate,
    walletProvider,
    cfg,
    chainId,
  } = useAppStore();
  const SYM = cfg.nativeSymbol;
  const isXlayer = chainId === 196;
  /** Bridge copy is written for BSC/BNB; swap symbols on X Layer. */
  const L = (text: string): string =>
    isXlayer ? text.replace(/BNB/g, 'OKB').replace(/BSC/g, 'X Layer') : text;
  const { t, locale } = useI18n();
  const shieldedUnit = isXlayer ? t.header.shieldedOkbUnit : t.header.shieldedBnbUnit;

  const [tab, setTab] = useState<BridgeTab>(() => {
    // Deep link: '#/deposit?tab=pq' (Quantum page) etc.
    const q = window.location.hash.split('?')[1];
    const want = q ? new URLSearchParams(q).get('tab') : null;
    const tabs: BridgeTab[] = ['shield', 'unshield', 'crosschain', 'transfer', 'fixed', 'pq', 'backup'];
    return tabs.includes(want as BridgeTab) ? (want as BridgeTab) : 'shield';
  });
  const [depositAmount, setDepositAmount] = useState<string>('0.10');
  const [withdrawAmount, setWithdrawAmount] = useState<string>('0.10');
  // Recipient defaults to the connected wallet until edited; any 0x
  // address is allowed.
  const [withdrawTo, setWithdrawTo] = useState<string | null>(null);
  const recipient = (withdrawTo ?? account?.publicAddress ?? '').trim();
  const recipientValid = isAddress(recipient) && !/^0x0{40}$/i.test(recipient);
  const [busy, setBusy] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [selfSubmitChoice, setSelfSubmitChoice] = useState(false);
  const relayerLive = cfg.network.relayerLive && cfg.relayerUrls.length > 0;
  const selfSubmit = relayerLive ? selfSubmitChoice : true;
  const setSelfSubmit = setSelfSubmitChoice;
  // Cross-chain panel targets the BSC pool; never show it on X Layer.
  useEffect(() => {
    if (isXlayer && (tab === 'crosschain' || tab === 'transfer' || tab === 'fixed' || tab === 'pq')) setTab('shield');
  }, [isXlayer, tab]);

  // Idle-prefetch withdraw proof files once the user can actually withdraw.
  useEffect(() => {
    if (tab === 'unshield' && shieldedBnbBalance > 0) prefetchProof('withdraw');
  }, [tab, shieldedBnbBalance, prefetchProof]);

  const depNum = Number(depositAmount) || 0;
  const witNum = Number(withdrawAmount) || 0;

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account) {
      setWalletModalOpen(true);
      return;
    }
    if (vaultStatus !== 'unlocked') {
      setVaultGateOpen(true);
      return;
    }
    if (pool.depositsPaused) {
      pushToast('error', t.bridge.depositsPaused);
      return;
    }
    if (depNum <= 0 || (publicBnbBalance != null && depNum > publicBnbBalance)) {
      pushToast('error', t.bridge.invalidAmount);
      return;
    }
    setBusy(true);
    try {
      const res = await shieldDeposit(depositAmount.trim());
      pushToast(
        'success',
        t.bridge.depositSuccess,
        `+${fmtNum(res.netShieldedBnb, 4)} ${shieldedUnit} • ${res.txHash.slice(0, 10)}…`
      );
    } catch (err) {
      pushToast('error', t.toasts.depositFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account) {
      setWalletModalOpen(true);
      return;
    }
    if (vaultStatus !== 'unlocked') {
      setVaultGateOpen(true);
      return;
    }
    if (witNum <= 0 || witNum > shieldedBnbBalance) {
      pushToast('error', t.bridge.invalidAmount);
      return;
    }
    if (!recipientValid) {
      pushToast('error', t.bridge.invalidRecipient);
      return;
    }
    setBusy(true);
    setProgressLabel('');
    try {
      const res = await unshieldWithdraw(withdrawAmount.trim(), recipient, selfSubmit, (label) =>
        setProgressLabel(label)
      );
      pushToast(
        'success',
        t.bridge.withdrawSuccess,
        `+${fmtNum(res.netBnb, 4)} ${SYM} → ${shortenHex(recipient)} • ${res.txHash.slice(0, 10)}…`
      );
    } catch (err) {
      pushToast('error', t.toasts.withdrawFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
      setProgressLabel('');
    }
  };


  return (
    <main className="max-w-[1280px] mx-auto w-full px-3 sm:px-4 md:px-6 py-6 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+2rem)] xl:pb-12">
      <div className="border border-line bg-surface p-5 md:p-6 darkroom-crosshairs">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          {t.bridge.title} · {cfg.network.chainName}
        </div>
        <p className="mt-1.5 text-xs md:text-sm text-muted">{L(t.bridge.subtitle)}</p>
        {isXlayer && (
          <p className="mt-2 text-xs md:text-sm leading-relaxed text-muted">
            {t.tradeApp.xlayerColdStart}
            {!relayerLive ? ' ' + t.tradeApp.xlayerRelayerPending : ''}
          </p>
        )}
      </div>

      <div className="grid grid-cols-2 border-x border-b border-line divide-x divide-line bg-bg font-mono">
        <div className="p-4 md:p-5">
          <div className="text-[12px] text-muted uppercase">{t.bridge.publicWalletBal}</div>
          <div className="text-lg sm:text-xl md:text-2xl font-bold tnum mt-1 break-all">
            {fmtNum(publicBnbBalance, 4)} {SYM}
          </div>
        </div>
        <div className="p-4 md:p-5">
          <div className="text-[12px] text-muted uppercase">{L(t.bridge.shieldedPoolBal)}</div>
          <div className="text-lg sm:text-xl md:text-2xl font-bold text-accent tnum mt-1 break-all">
            {fmtNum(shieldedBnbBalance, 4)} {shieldedUnit}
          </div>
        </div>
      </div>

      <div className="border-x border-b border-line bg-recessed px-4 md:px-5 py-4 font-mono text-[12px]">
        <div className="font-semibold uppercase tracking-[0.050em]">{t.bridge.poolConfigTitle}</div>
        <div className="mt-2.5">
          <span className="text-muted uppercase">{t.bridge.currentPoolLabel}: </span>
          <span className="font-semibold break-all">{selectedPool.address}</span>
          <span className="text-muted"> ({cfg.network.chainName} · chain {cfg.chainId})</span>
        </div>
        <p className="mt-2 leading-relaxed text-muted">
          {isXlayer
            ? 'X Layer ShieldRouter pool (channels: Uniswap V3/V2/V4 hookless, flap, multi-hop). Separate from the BSC pool — same contract address, different chain; notes never mix.'
            : t.bridge.flapPoolConfigured}
        </p>
        <div className="mt-3 border-t border-line/40 pt-3">
          <span className="font-semibold uppercase">{t.bridge.afterDepositTitle}: </span>
          <span className="text-muted">{L(t.bridge.afterDepositBody)}</span>{' '}
          <button
            type="button"
            onClick={() => navigate('tg')}
            className="underline underline-offset-4 font-semibold uppercase"
          >
            {t.bridge.goTgBtn}
          </button>
        </div>
      </div>

      <p className="border-x border-b border-line bg-bg px-4 py-1.5 text-[12px] text-muted md:hidden">
        {locale === 'zh' ? '页签可左右滑动查看更多 →' : 'Swipe the tabs sideways for more →'}
      </p>
      <div className="flex overflow-x-auto border-x border-b border-line font-mono text-[12px] font-semibold [scrollbar-width:thin]">
        {(
          [
            ['shield', L(t.bridge.shieldTab)],
            ['unshield', L(t.bridge.unshieldTab)],
            ...(isXlayer
              ? []
              : [
                  ['crosschain', t.bridge.crosschainTab] as [BridgeTab, string],
                  ['transfer', t.bridge.transferTab] as [BridgeTab, string],
                  ['fixed', t.bridge.fixedTab] as [BridgeTab, string],
                  ['pq', t.bridge.pqTab] as [BridgeTab, string],
                ]),
            ['backup', t.bridge.backupTab],
          ] as [BridgeTab, string][]
        ).map(([tid, label]) => (
          <button
            key={tid}
            type="button"
            onClick={() => setTab(tid)}
            className="flex-1 min-w-[104px] sm:min-w-[118px] py-3 px-1.5 sm:px-2 min-h-[48px] border-r last:border-r-0 border-line/40 transition-colors break-words leading-snug text-[12px]"
            style={{
              backgroundColor: tab === tid ? 'var(--bg-inverse)' : 'var(--bg-surface)',
              color: tab === tid ? 'var(--text-inverse)' : 'var(--text-muted)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="border-x border-b border-line bg-bg p-4 sm:p-5 md:p-7 font-mono">
        {tab === 'shield' && (
          <form onSubmit={handleDeposit} className="max-w-xl space-y-5">
            {pool.depositsPaused && (
              <div className="border border-danger bg-recessed p-3.5 text-xs text-danger font-semibold">
                {t.bridge.depositsPaused}
              </div>
            )}
            <div>
              <div className="text-[12px] text-muted uppercase mb-2">
                {t.bridge.standardDenomLabel}
              </div>
              <div className="grid grid-cols-4 border border-line">
                {STANDARD_DENOMS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDepositAmount(String(d))}
                    className="py-2.5 px-0.5 min-h-[44px] border-r last:border-r-0 border-line/40 text-[12px] sm:text-xs font-semibold tnum whitespace-nowrap"
                    style={{
                      backgroundColor:
                        Number(depositAmount) === d ? 'var(--bg-inverse)' : 'var(--bg-surface)',
                      color:
                        Number(depositAmount) === d
                          ? 'var(--text-inverse)'
                          : 'var(--text-primary)',
                    }}
                  >
                    {d} {SYM}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[12px] text-muted">{t.bridge.standardDenomHint}</p>
            </div>

            <div>
              <label className="block text-[12px] text-muted uppercase mb-1.5">
                {t.bridge.customAmountLabel} ({SYM})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
                className="w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent"
              />
            </div>

            <div className="border border-line/60 bg-surface p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-muted">
                <span>{t.bridge.depositFee}</span>
                <span className="tnum">0 {SYM}</span>
              </div>
              <div className="text-[12px] text-muted">{L(t.bridge.depositCapNote)}</div>
              <div className="flex items-center justify-between font-semibold">
                <span>{t.bridge.estReceiveLabel}</span>
                <span className="tnum text-accent">{fmtNum(depNum, 4)} {shieldedUnit}</span>
              </div>
            </div>

            <div className="border border-line/50 border-l-2 border-l-accent bg-recessed p-3.5 text-[12px] leading-relaxed">
              <div className="font-semibold text-ink">{t.bridge.withdrawBoxTitle}</div>
              <p className="mt-1 text-muted">{L(t.bridge.withdrawBoxBody)}</p>
            </div>

            <button
              type="submit"
              disabled={busy || Boolean(pool.depositsPaused)}
              className="w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] sm:tracking-[0.060em] uppercase leading-snug disabled:opacity-40"
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
            >
              {!account
                ? t.bridge.connectRequiredBtn
                : busy
                  ? t.bridge.depositingBtn
                  : t.bridge.depositBtn}
            </button>
          </form>
        )}

        {tab === 'unshield' && (
          <form onSubmit={handleWithdraw} className="max-w-xl space-y-5">
            <div className="border border-accent bg-recessed p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span className="text-accent font-semibold uppercase">
                  {t.bridge.recipientLabel}
                </span>
                <span className="px-1.5 py-0.5 border border-accent text-accent">
                  {t.bridge.recipientBadge}
                </span>
              </div>
              <input
                type="text"
                value={withdrawTo ?? account?.publicAddress ?? ''}
                onChange={(e) => setWithdrawTo(e.target.value)}
                placeholder={t.bridge.withdrawToPlaceholder}
                autoComplete="off"
                spellCheck={false}
                className="w-full px-3.5 py-3 border border-line bg-surface text-sm font-semibold break-all text-ink focus:outline-none focus:border-accent"
              />
              {recipient !== '' && !recipientValid && (
                <p className="text-[12px] text-accent font-semibold">{t.bridge.invalidRecipient}</p>
              )}
              <p className="text-[12px] text-muted leading-relaxed pt-1">
                {t.bridge.withdrawHint}
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between text-[12px] text-muted uppercase mb-1.5">
                <span>{t.bridge.customAmountLabel} ({shieldedUnit})</span>
                <button
                  type="button"
                  onClick={() => setWithdrawAmount(String(shieldedBnbBalance))}
                  className="underline text-ink tnum"
                >
                  MAX: {fmtNum(shieldedBnbBalance, 4)}
                </button>
              </div>
              <input
                type="number"
                step="0.01"
                min="0"
                value={withdrawAmount}
                onChange={(e) => setWithdrawAmount(e.target.value)}
                className="w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent"
              />
            </div>

            <div className="border border-line/60 bg-surface p-3.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-[12px] text-muted">
                <span>{t.bridge.withdrawFee}</span>
                <span className="tnum">0 {shieldedUnit}</span>
              </div>
              <div className="text-[12px] text-muted">{L(t.bridge.depositCapNote)}</div>
              <div className="flex items-center justify-between font-semibold">
                <span>{t.bridge.estReceiveLabel}</span>
                <span className="tnum text-accent">{fmtNum(witNum, 4)} {SYM}</span>
              </div>
            </div>

            <label className="flex items-center gap-2 text-[12px] text-muted uppercase cursor-pointer select-none">
              <input
                type="checkbox"
                checked={selfSubmit}
                disabled={busy || !relayerLive}
                onChange={(e) => setSelfSubmit(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              {relayerLive ? t.bridge.selfSubmitLabel : t.tradeApp.xlayerRelayerPending}
            </label>

            <button
              type="submit"
              disabled={busy}
              className="w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] sm:tracking-[0.060em] uppercase leading-snug disabled:opacity-40"
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
            >
              {!account
                ? t.bridge.connectRequiredBtn
                : busy
                  ? progressLabel || t.bridge.withdrawingBtn
                  : t.bridge.withdrawBtn}
            </button>
          </form>
        )}

        {tab === 'crosschain' && !isXlayer && (
          <CrosschainPanel
            t={t.bridge}
            locale={locale}
            account={account?.publicAddress ?? null}
            walletProvider={walletProvider}
            shieldedBnbBalance={shieldedBnbBalance}
            vaultUnlocked={vaultStatus === 'unlocked'}
            onConnect={() => setWalletModalOpen(true)}
            onUnlockVault={() => setVaultGateOpen(true)}
            shieldDeposit={shieldDeposit}
            unshieldWithdraw={(amt, recip, self) => unshieldWithdraw(amt, recip, self)}
            pushToast={pushToast}
          />
        )}

        {tab === 'transfer' && !isXlayer && (
          <ShieldTransferPanel
            locale={locale}
            account={account?.publicAddress ?? null}
            walletProvider={walletProvider}
            vaultUnlocked={vaultStatus === 'unlocked'}
            onConnect={() => setWalletModalOpen(true)}
            onUnlockVault={() => setVaultGateOpen(true)}
            pushToast={pushToast}
          />
        )}

        {tab === 'fixed' && !isXlayer && (
          <FixedDenomPanel
            locale={locale}
            account={account?.publicAddress ?? null}
            walletProvider={walletProvider}
            vaultUnlocked={vaultStatus === 'unlocked'}
            onConnect={() => setWalletModalOpen(true)}
            onUnlockVault={() => setVaultGateOpen(true)}
            pushToast={pushToast}
          />
        )}

        {tab === 'pq' && !isXlayer && (
          <PqTransferPanel
            locale={locale}
            account={account?.publicAddress ?? null}
            walletProvider={walletProvider}
            onConnect={() => setWalletModalOpen(true)}
            pushToast={pushToast}
          />
        )}

        {tab === 'backup' && (
          <div className="max-w-3xl space-y-5">
            <div className="border border-accent bg-recessed p-4">
              <div className="text-xs font-semibold text-accent">{t.bridge.contractGuarantee}</div>
              <p className="mt-2 text-xs text-ink leading-relaxed">{L(t.bridge.backupBody)}</p>
              <p className="mt-2 text-xs text-muted leading-relaxed">{L(t.bridge.ragequitBody)}</p>
            </div>

            <div className="border border-line bg-surface p-4">
              <div className="text-[12px] font-semibold uppercase mb-3">
                {t.bridge.backupTitle}
              </div>
              <BackupPanel />
            </div>

            <div className="border border-line bg-surface p-4 space-y-2">
              <div className="text-[12px] font-semibold uppercase">{L(t.bridge.poolAddressLabel)}</div>
              <pre className="p-3 bg-bg border border-line/50 text-[12px] overflow-x-auto text-ink break-all whitespace-pre-wrap">
                {selectedPool.address}
                {'\n'}
                {`withdraw(uint256[16] proof, uint256[6] publicSignals, address token, address recipient, uint256 amountW)`}
              </pre>
            </div>
          </div>
        )}
      </div>
    </main>
  );
};
