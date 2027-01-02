import React, { useState } from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { passkeyPrfMaybeSupported } from '@/adapters/notes';
import { networkForChain } from '@/adapters/config';
import { plainErrorMessage } from '@/lib/plainError';

/**
 * Note-lock gate: first-time setup (Passkey PRF preferred, password
 * fallback/recovery), legacy plaintext migration, and unlock.
 * Legacy plaintext is blocking (no dismiss) so plaintext does not linger;
 * a locked vault can be dismissed to browse public prices only.
 */
export const VaultGate: React.FC = () => {
  const {
    vaultStatus,
    vaultWraps,
    vaultGateOpen,
    setVaultGateOpen,
    setupVault,
    unlockVaultWithPassword,
    unlockVaultWithPasskey,
    pushToast,
    chainId,
  } = useAppStore();
  const NET = networkForChain(chainId);
  const { t, locale } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!vaultGateOpen || vaultStatus === 'unlocked') return null;

  const isSetup = vaultStatus === 'uninitialized' || vaultStatus === 'legacy-plaintext';
  const isLegacy = vaultStatus === 'legacy-plaintext';
  const hasPasskeyWrap = vaultWraps.some((w) => w.method === 'passkey-prf');
  const hasPasswordWrap = vaultWraps.some((w) => w.method === 'password');
  const passkeyMaybe = passkeyPrfMaybeSupported();

  const title = isLegacy
    ? t.vaultLock.legacyTitle
    : isSetup
      ? t.vaultLock.setupTitle
      : t.vaultLock.unlockTitle;
  const body = isLegacy
    ? t.vaultLock.legacyBody
    : isSetup
      ? t.vaultLock.setupBody
      : t.vaultLock.unlockBody;

  const finish = (toast: string) => {
    setPassword('');
    setConfirm('');
    setError('');
    setVaultGateOpen(false);
    pushToast('success', toast);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const handlePasskey = () =>
    run(async () => {
      try {
        if (isSetup) {
          // Passkey first; optional recovery password from the field below.
          if (password && password !== confirm) throw new Error(t.vaultLock.passwordMismatch);
          const res = await setupVault({
            usePasskey: true,
            password: password.length >= 8 ? password : undefined,
          });
          finish(isLegacy ? t.vaultLock.migratedToast : t.vaultLock.setupToast);
          void res;
        } else {
          await unlockVaultWithPasskey();
          finish(t.vaultLock.unlockedToast);
        }
      } catch (err) {
        // PRF unsupported / cancelled: keep the password path front and center.
        console.error('[unnamed] passkey failed:', err);
        throw new Error(t.vaultLock.passkeyFailed);
      }
    });

  const handlePassword = () =>
    run(async () => {
      if (isSetup) {
        if (password !== confirm) throw new Error(t.vaultLock.passwordMismatch);
        await setupVault({ usePasskey: false, password });
        finish(isLegacy ? t.vaultLock.migratedToast : t.vaultLock.setupToast);
      } else {
        await unlockVaultWithPassword(password);
        finish(t.vaultLock.unlockedToast);
      }
    });

  const inputCls =
    'w-full px-3.5 py-3 border border-line bg-surface text-sm text-ink focus:outline-none focus:border-accent';
  const labelCls = 'block text-[12px] text-muted uppercase mb-1.5';

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/65 p-0 sm:p-4">
      <div className="w-full max-w-[520px] max-h-[92dvh] overflow-y-auto border border-line bg-bg font-mono">
        <div className="px-4 sm:px-6 py-4 border-b border-line bg-surface">
          <div className="text-[12px] tracking-[0.070em] text-muted uppercase">
            UNNAMED // {NET.chainName.toUpperCase()} {NET.chainId}
          </div>
          <h2 className="text-sm sm:text-base font-semibold tracking-[0.030em] mt-1">{title}</h2>
        </div>
        <div className="px-4 sm:px-6 py-5 space-y-4">
          <p className="text-xs text-muted leading-relaxed">{body}</p>

          {(isSetup ? passkeyMaybe : hasPasskeyWrap && passkeyMaybe) && (
            <button
              type="button"
              disabled={busy}
              onClick={handlePasskey}
              className="w-full py-3.5 px-3 text-xs font-semibold tracking-[0.050em] uppercase leading-snug disabled:opacity-40"
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
            >
              {busy
                ? t.vaultLock.working
                : isSetup
                  ? t.vaultLock.passkeySetupBtn
                  : t.vaultLock.passkeyBtn}
            </button>
          )}
          {isSetup && !passkeyMaybe && (
            <p className="text-[12px] text-muted leading-relaxed border border-line/60 bg-recessed p-3">
              {t.vaultLock.passkeyUnsupported}
            </p>
          )}

          {(isSetup || hasPasswordWrap) && (
            <div className="space-y-3">
              <div>
                <label className={labelCls}>
                  {isSetup ? t.vaultLock.recoveryPasswordLabel : t.vaultLock.passwordLabel}
                </label>
                <input
                  type="password"
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.vaultLock.passwordPlaceholder}
                  className={inputCls}
                />
              </div>
              {isSetup && (
                <div>
                  <label className={labelCls}>{t.vaultLock.passwordConfirmLabel}</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    className={inputCls}
                  />
                  <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
                    {t.vaultLock.recoveryHint}
                  </p>
                </div>
              )}
              <button
                type="button"
                disabled={busy || password.length < 8}
                onClick={handlePassword}
                className="w-full py-3.5 px-3 border border-line text-xs font-semibold tracking-[0.050em] uppercase leading-snug hover:bg-recessed transition-colors disabled:opacity-40"
              >
                {busy
                  ? t.vaultLock.working
                  : isSetup
                    ? t.vaultLock.setPasswordBtn
                    : t.vaultLock.unlockPasswordBtn}
              </button>
            </div>
          )}

          {error && (
            <p className="text-[12px] text-danger leading-relaxed border border-danger bg-recessed p-3 break-words">
              {error}
            </p>
          )}

          {!isSetup && (
            <p className="text-[12px] text-muted leading-relaxed">{t.vaultLock.forgotBody}</p>
          )}

          {!isLegacy && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setVaultGateOpen(false)}
              className="w-full py-2.5 text-[12px] text-muted uppercase tracking-[0.050em] hover:text-ink transition-colors"
            >
              {t.vaultLock.browseOnlyBtn}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
