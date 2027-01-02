import React, { useEffect, useState } from 'react';
import { ONBOARDING_STORAGE_KEY, useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';

/**
 * First-visit 3-step guide: connect wallet -> deposit -> trade on
 * this website (self-custodial) or in Telegram (custodial, separate
 * balance).
 * Skippable, persisted once finished/skipped, reopenable from the header
 * GUIDE button and the wallet panel. Steps auto-advance when the underlying
 * state is already done (wallet connected / shielded balance present).
 */
export const OnboardingGuide: React.FC = () => {
  const {
    onboardingOpen,
    setOnboardingOpen,
    account,
    shieldedBnbBalance,
    vaultStatus,
    setWalletModalOpen,
    setVaultGateOpen,
    navigate,
  } = useAppStore();
  const { t, locale } = useI18n();
  const [step, setStep] = useState(0);

  const stepDone = [!!account, shieldedBnbBalance > 0, false];

  // Auto-advance past already-completed steps (only forward).
  useEffect(() => {
    if (!onboardingOpen) return;
    if (step === 0 && stepDone[0]) setStep(1);
    else if (step === 1 && stepDone[1]) setStep(2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onboardingOpen, step, account, shieldedBnbBalance]);

  // Do not stack on top of the blocking legacy-migration / unlock gate.
  if (!onboardingOpen || vaultStatus === 'legacy-plaintext') return null;

  const persistDone = () => {
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, 'done');
    } catch {
      /* storage unavailable */
    }
  };
  const close = (markDone: boolean) => {
    if (markDone) persistDone();
    setOnboardingOpen(false);
    setStep(0);
  };

  const steps = [
    {
      title: t.onboarding.step1Title,
      body: t.onboarding.step1Body,
      doneText: t.onboarding.step1Done,
      cta: t.onboarding.step1Cta,
      onCta: () => setWalletModalOpen(true),
    },
    {
      title: t.onboarding.step2Title,
      body: t.onboarding.step2Body,
      doneText: t.onboarding.step2Done,
      cta: t.onboarding.step2Cta,
      onCta: () => {
        close(false);
        navigate('deposit');
        if (vaultStatus !== 'unlocked') setVaultGateOpen(true);
      },
    },
    {
      title: t.onboarding.step3Title,
      body: t.onboarding.step3Body,
      doneText: '',
      cta: t.onboarding.step3Cta,
      onCta: () => {
        close(true);
        navigate('tg');
      },
    },
  ];
  const current = steps[step];

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
      <div className="w-full max-w-[520px] max-h-[92dvh] overflow-y-auto border border-line bg-bg font-mono">
        <div className="px-4 sm:px-6 py-4 border-b border-line bg-surface flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[12px] tracking-[0.070em] text-muted uppercase">
              {t.onboarding.title}
            </div>
            <div className="text-[12px] text-accent font-semibold mt-1">
              {locale === 'zh'
                ? `${t.onboarding.stepOf} ${step + 1} / 3 步`
                : `${t.onboarding.stepOf} ${step + 1} / 3`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => close(true)}
            className="shrink-0 px-2.5 py-2 border border-line text-[12px] uppercase tracking-wider hover:bg-recessed transition-colors"
          >
            {t.onboarding.skipBtn}
          </button>
        </div>

        <div className="grid grid-cols-3 border-b border-line">
          {steps.map((s, i) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setStep(i)}
              className="py-2.5 px-1 border-r last:border-r-0 border-line/40 text-[12px] font-semibold tracking-wider transition-colors"
              style={{
                backgroundColor: i === step ? 'var(--bg-inverse)' : 'transparent',
                color: i === step ? 'var(--text-inverse)' : 'var(--text-muted)',
              }}
            >
              0{i + 1}
              {stepDone[i] ? ' ✓' : ''}
            </button>
          ))}
        </div>

        <div className="px-4 sm:px-6 py-5 space-y-4">
          <h2 className="text-base sm:text-lg font-semibold tracking-[0.020em]">{current.title}</h2>
          <p className="text-xs sm:text-[14px] text-muted leading-relaxed">{current.body}</p>
          {stepDone[step] && current.doneText && (
            <p className="text-[12px] text-accent font-semibold">{current.doneText}</p>
          )}
          <p className="text-[12px] text-muted leading-relaxed border border-line/50 bg-recessed p-3">
            {t.onboarding.privacyNote}
          </p>

          <button
            type="button"
            onClick={current.onCta}
            className="w-full py-3.5 px-3 text-xs font-semibold tracking-[0.050em] uppercase leading-snug"
            style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
          >
            {current.cta}
          </button>

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="px-3 py-2.5 border border-line text-[12px] uppercase tracking-wider disabled:opacity-30 hover:bg-recessed transition-colors"
            >
              {t.onboarding.backBtn}
            </button>
            {step < 2 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(2, s + 1))}
                className="px-3 py-2.5 border border-line text-[12px] uppercase tracking-wider hover:bg-recessed transition-colors"
              >
                {t.onboarding.nextBtn} →
              </button>
            ) : (
              <button
                type="button"
                onClick={() => close(true)}
                className="px-3 py-2.5 border border-line text-[12px] uppercase tracking-wider hover:bg-recessed transition-colors"
              >
                {t.onboarding.finishBtn}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
