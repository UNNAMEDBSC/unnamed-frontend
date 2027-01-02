import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { plainErrorMessage } from '@/lib/plainError';
import type { WalletProviderInfo } from '@/types/protocol';
import { discoverEip6963Wallets } from '@/lib/wallet';
import { fmtNum, shortenHex } from '@/lib/crypto';
import { BackupPanel } from '@/components/backup/BackupPanel';
import { networkForChain } from '@/adapters/config';

export const WalletConnectModal: React.FC = () => {
  const {
    walletModalOpen,
    setWalletModalOpen,
    account,
    connectWallet,
    disconnectWallet,
    shieldedBnbBalance,
    tokenBalance,
    publicBnbBalance,
    pushToast,
    theme,
    setOnboardingOpen,
    chainId,
  } = useAppStore();
  const NET = networkForChain(chainId);
  const L = (text: string): string =>
    chainId === 196
      ? text.replace(/BSC MAINNET \(56\)/g, 'X LAYER (196)').replace(/BSC MAINNET/g, 'X LAYER').replace(/BSC/g, 'X Layer').replace(/BNB/g, 'OKB')
      : text;
  const { t, locale } = useI18n();

  const [detectedWallets, setDetectedWallets] = useState<WalletProviderInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => discoverEip6963Wallets(setDetectedWallets), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && walletModalOpen) setWalletModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [walletModalOpen, setWalletModalOpen]);

  if (!walletModalOpen) return null;

  const handleConnect = async (wallet: WalletProviderInfo) => {
    setBusy(true);
    try {
      await connectWallet(wallet);
      pushToast('success', t.toasts.walletConnected, `${wallet.name} (${shortenHex(wallet.rdns, 12, 4)})`);
    } catch (err) {
      pushToast('error', t.toasts.connectFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      pushToast('info', t.toasts.copied);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-end bg-black/65"
      onClick={() => setWalletModalOpen(false)}
    >
      <div
        className="h-full w-full max-w-[500px] border-l border-line bg-bg flex flex-col overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-6 py-4 border-b border-line flex items-center justify-between gap-3 bg-surface">
          <div>
            <div className="text-[12px] font-mono tracking-[0.070em] text-muted uppercase">
              BLS12-381 // EIP-6963 // {NET.chainName.toUpperCase()} {NET.chainId}
            </div>
            <h2
              className={
                theme === 'darkroom'
                  ? 'font-serif text-2xl mt-0.5 tracking-wide'
                  : 'font-mono text-sm font-semibold tracking-[0.040em] mt-0.5'
              }
            >
              {account ? t.walletModal.titleActive : t.walletModal.titleConnect}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setWalletModalOpen(false)}
            className="px-2.5 py-1 border border-line text-[12px] font-mono hover:bg-recessed transition-colors"
          >
            {t.walletModal.close}
          </button>
        </div>

        <div className="grid grid-cols-2 border-b border-line font-mono text-[12px] sm:text-[12px] tracking-wider">
          <div
            className="px-3 sm:px-5 py-2.5 border-r border-line break-words"
            style={{
              backgroundColor: !account ? 'var(--bg-inverse)' : 'var(--bg-recessed)',
              color: !account ? 'var(--text-inverse)' : 'var(--text-muted)',
            }}
          >
            {L(t.walletModal.step1Label)}
          </div>
          <div
            className="px-3 sm:px-5 py-2.5 break-words"
            style={{
              backgroundColor: account ? 'var(--bg-inverse)' : 'var(--bg-surface)',
              color: account ? 'var(--text-inverse)' : 'var(--text-muted)',
            }}
          >
            {t.walletModal.step2Label}
          </div>
        </div>

        <div className="p-4 sm:p-6 flex-1 flex flex-col gap-5">
          <button
            type="button"
            onClick={() => {
              setWalletModalOpen(false);
              setOnboardingOpen(true);
            }}
            className="w-full py-2.5 border border-line font-mono text-[12px] uppercase tracking-wider hover:bg-recessed transition-colors"
          >
            {t.onboarding.reopenBtn}
          </button>
          {!account && (
            <>
              <div>
                <div className="text-[12px] font-mono tracking-[0.050em] text-muted uppercase mb-3">
                  {t.walletModal.detectedWallets}
                </div>
                {detectedWallets.length > 0 ? (
                  <div className="border border-line divide-y divide-line/40">
                    {detectedWallets.map((w) => (
                      <button
                        key={w.uuid}
                        type="button"
                        disabled={busy}
                        onClick={() => handleConnect(w)}
                        className="w-full px-4 py-3.5 flex items-center justify-between text-left bg-surface hover:bg-recessed transition-colors disabled:opacity-50"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {w.icon ? (
                            <img src={w.icon} alt={w.name} className="w-6 h-6 object-contain" />
                          ) : (
                            <span className="w-6 h-6 border border-line flex items-center justify-center font-mono text-[12px]">
                              W
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-semibold truncate">{w.name}</div>
                            <div className="font-mono text-[12px] text-muted truncate">{w.rdns}</div>
                          </div>
                        </div>
                        <span className="font-mono text-[12px] text-accent">
                          {busy ? t.walletModal.connecting : '→'}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="border border-line p-4 bg-recessed font-mono text-xs leading-relaxed text-muted">
                    {L(t.walletModal.noWalletFound)}
                  </div>
                )}
              </div>

              <div className="border border-line p-4 bg-surface">
                <div className="text-xs font-mono font-semibold tracking-wider">
                  {t.walletModal.explainerTitle}
                </div>
                <p className="text-xs text-muted mt-2 leading-relaxed">
                  {t.walletModal.explainerBody}
                </p>
              </div>

              {/* Restore notes without a wallet connection */}
              <div className="border border-line p-4 bg-surface">
                <div className="text-xs font-mono font-semibold tracking-wider mb-3">
                  {t.bridge.backupTitle}
                </div>
                <BackupPanel compact />
              </div>
            </>
          )}

          {account && (
            <>
              <div className="border border-line divide-y divide-line/40 bg-surface font-mono text-xs">
                <div className="p-3.5">
                  <div className="text-[12px] text-muted tracking-wider">
                    {t.walletModal.publicEoaLabel}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="tnum break-all">{shortenHex(account.publicAddress, 12, 8)}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(account.publicAddress)}
                      className="px-2 py-0.5 border border-line text-[12px]"
                    >
                      {copied ? t.walletModal.copiedBtn : t.walletModal.copyBtn}
                    </button>
                  </div>
                  <div className="mt-1 text-[12px] text-muted tnum">
                    {account.walletName} • Chain {account.chainId} •{' '}
                    {fmtNum(publicBnbBalance, 4)} {NET.nativeSymbol}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[12px] text-muted tracking-wider">
                    {t.walletModal.originCommitmentLabel}
                  </div>
                  <div className="mt-1 tnum text-accent font-semibold break-all">
                    {shortenHex(account.originCommitment, 18, 10)}
                  </div>
                </div>
                <div className="p-3.5 grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[12px] text-muted tracking-wider">{t.header.shieldedBnbUnit} {t.header.notesUnit}</div>
                    <div className="mt-1 tnum font-semibold">{fmtNum(shieldedBnbBalance, 4)}</div>
                  </div>
                  <div>
                    <div className="text-[12px] text-muted tracking-wider">{t.walletModal.positionCountLabel}</div>
                    <div className="mt-1 tnum font-semibold">{fmtNum(tokenBalance, 0)}</div>
                  </div>
                </div>
              </div>

              <div className="border border-line/60 border-l-2 border-l-accent p-3.5 bg-recessed font-mono text-[12px] leading-relaxed">
                {t.walletModal.withdrawNotice}
              </div>

              <div className="border border-line p-4 bg-surface">
                <div className="text-xs font-mono font-semibold tracking-wider mb-3">
                  {t.bridge.backupTitle}
                </div>
                <BackupPanel compact />
              </div>

              <button
                type="button"
                onClick={() => {
                  disconnectWallet();
                  pushToast('info', t.toasts.walletDisconnected);
                }}
                className="w-full py-2.5 border border-line font-mono text-xs text-danger hover:bg-recessed transition-colors mt-auto"
              >
                {t.walletModal.disconnectBtn}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
