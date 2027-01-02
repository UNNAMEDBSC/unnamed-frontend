import React, { useRef, useState } from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { plainErrorMessage } from '@/lib/plainError';

/**
 * Note-lock status + password-encrypted note backup export / restore.
 * Notes are encrypted at rest in this browser (Passkey PRF / lock password,
 * adapters/noteVault.ts); the backup file is a separate PBKDF2-SHA256 +
 * AES-256-GCM export. Plaintext export intentionally does not exist.
 * Backup export/import require an unlocked vault.
 */
export const BackupPanel: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const {
    exportEncryptedBackup,
    importEncryptedBackup,
    importTgCredential,
    backupNoteCount,
    pushToast,
    vaultStatus,
    vaultWraps,
    vaultPersistError,
    setVaultGateOpen,
    lockVault,
    addVaultUnlockMethod,
  } = useAppStore();
  const { t, locale } = useI18n();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [tgCred, setTgCred] = useState('');
  const unlocked = vaultStatus === 'unlocked';
  const statusText =
    vaultStatus === 'unlocked'
      ? t.vaultLock.statusUnlocked
      : vaultStatus === 'locked'
        ? t.vaultLock.statusLocked
        : vaultStatus === 'legacy-plaintext'
          ? t.vaultLock.statusLegacy
          : t.vaultLock.statusUninitialized;
  const wrapsText = vaultWraps
    .map((w) => (w.method === 'passkey-prf' ? t.vaultLock.wrapPasskey : t.vaultLock.wrapPassword))
    .join(' + ');

  const handleAddUnlockMethod = async (kind: 'passkey' | 'password') => {
    setVaultBusy(true);
    try {
      await addVaultUnlockMethod(kind, kind === 'password' ? password : undefined);
      pushToast('success', t.vaultLock.setupToast);
    } catch (err) {
      pushToast(
        'error',
        kind === 'passkey' ? t.vaultLock.passkeyFailed : t.toasts.backupFailed,
        plainErrorMessage(err, locale)
      );
    } finally {
      setVaultBusy(false);
    }
  };
  const fileRef = useRef<HTMLInputElement | null>(null);

  const handleExport = async () => {
    setBusy(true);
    try {
      await exportEncryptedBackup(password);
      pushToast('success', t.toasts.backupDownloaded, `${backupNoteCount} ${t.header.notesUnit}`);
    } catch (err) {
      pushToast('error', t.toasts.backupFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setBusy(true);
    try {
      const res = await importEncryptedBackup(file, password);
      pushToast('success', t.toasts.backupImported, `+${res.added} / ${res.total}`);
    } catch (err) {
      pushToast('error', t.toasts.backupFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleImportTgCred = async () => {
    setBusy(true);
    try {
      const res = await importTgCredential(tgCred);
      setTgCred('');
      const bnb = (Number(BigInt(res.bnbWei)) / 1e18).toString();
      pushToast(
        'success',
        t.bridge.tgCredDone,
        `+${res.added} · ${bnb} BNB` + (res.tokenNotes ? ` · ${res.tokenNotes} token` : '')
      );
    } catch (err) {
      pushToast('error', t.toasts.backupFailed, plainErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 font-mono">
      <div className="border border-line/60 bg-recessed p-3 space-y-2">
        <div className="text-[12px] font-semibold">{statusText}</div>
        {wrapsText && (
          <div className="text-[12px] text-muted">
            {t.vaultLock.wrapsLabel}: {wrapsText}
          </div>
        )}
        {vaultPersistError && (
          <p className="text-[12px] text-danger leading-relaxed">{t.vaultLock.persistError}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {unlocked ? (
            <>
              <button
                type="button"
                onClick={() => {
                  lockVault();
                  pushToast('info', t.vaultLock.lockedToast);
                }}
                className="px-3 py-2 border border-line text-[12px] font-semibold uppercase tracking-wider hover:bg-surface transition-colors"
              >
                {t.vaultLock.lockNowBtn}
              </button>
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleAddUnlockMethod('passkey')}
                className="px-3 py-2 border border-line text-[12px] font-semibold uppercase tracking-wider hover:bg-surface transition-colors disabled:opacity-40"
              >
                {t.vaultLock.addPasskeyBtn}
              </button>
              <button
                type="button"
                disabled={vaultBusy || password.length < 8}
                onClick={() => void handleAddUnlockMethod('password')}
                className="px-3 py-2 border border-line text-[12px] font-semibold uppercase tracking-wider hover:bg-surface transition-colors disabled:opacity-40"
              >
                {t.vaultLock.addPasswordBtn}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setVaultGateOpen(true)}
              className="px-3 py-2 text-[12px] font-semibold uppercase tracking-wider"
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
            >
              {vaultStatus === 'locked' ? t.vaultLock.unlockBtn : t.vaultLock.setupBtn}
            </button>
          )}
        </div>
        {!unlocked && (
          <p className="text-[12px] text-muted leading-relaxed">{t.vaultLock.backupNeedsUnlock}</p>
        )}
      </div>
      <div>
        <label className="block text-[12px] text-muted uppercase mb-1.5">
          {t.walletModal.backupPasswordLabel}
        </label>
        <input
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t.walletModal.backupPasswordPlaceholder}
          className="w-full px-3.5 py-3 border border-line bg-surface text-sm text-ink focus:outline-none focus:border-accent"
        />
        <p className="mt-1.5 text-[12px] text-muted leading-relaxed">{t.walletModal.backupHint}</p>
        <p className="mt-1.5 text-[12px] leading-relaxed">
          {locale === 'zh'
            ? '注意：这份加密备份包含全部链的隐私票据，但不包含抗量子（PQ）转账钥匙和 PQ 发射创建者钥匙——那两把钥匙要在抗量子转账页签 / 发射页单独导出保管。'
            : 'Note: this encrypted backup covers shield notes on all chains, but NOT your post-quantum (PQ) transfer key or PQ launch creator key — export those separately from the PQ transfer tab / Launch page.'}
        </p>
      </div>
      <div className={`grid ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'} gap-2.5`}>
        <button
          type="button"
          disabled={busy || !unlocked || password.length < 8}
          onClick={handleExport}
          className="py-3 px-2 min-h-[44px] text-xs font-semibold tracking-[0.050em] uppercase leading-snug disabled:opacity-40"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {t.bridge.exportBackupBtn} [{backupNoteCount}]
        </button>
        <button
          type="button"
          disabled={busy || !unlocked || password.length < 8}
          onClick={() => fileRef.current?.click()}
          className="py-3 px-2 min-h-[44px] border border-line text-xs font-semibold tracking-[0.050em] uppercase leading-snug hover:bg-recessed transition-colors disabled:opacity-40"
        >
          {t.bridge.importBackupBtn}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportFile(f);
          }}
        />
      </div>
      <div className="border border-line/60 bg-recessed p-3 space-y-2">
        <div className="text-[12px] font-semibold">{t.bridge.tgCredTitle}</div>
        <p className="text-[12px] text-muted leading-relaxed">{t.bridge.tgCredBody}</p>
        <textarea
          value={tgCred}
          onChange={(e) => setTgCred(e.target.value)}
          placeholder={t.bridge.tgCredPlaceholder}
          rows={4}
          autoComplete="off"
          spellCheck={false}
          className="w-full px-3.5 py-3 border border-line bg-surface text-[12px] text-ink focus:outline-none focus:border-accent break-all"
        />
        <button
          type="button"
          disabled={busy || !unlocked || tgCred.trim().length < 20}
          onClick={() => void handleImportTgCred()}
          className="w-full py-3 px-2 min-h-[44px] text-xs font-semibold tracking-[0.050em] uppercase leading-snug disabled:opacity-40"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {t.bridge.tgCredBtn}
        </button>
      </div>
    </div>
  );
};
