import React from 'react';
import { useI18n } from '@/i18n/useI18n';
import { QuantumPanel } from '@/components/deposit/QuantumPanel';

/** Standalone quantum-account page (top-nav 03). Coming soon until
 *  Hooke activates on BSC mainnet; reuses the deposit panel copy. */
export const QuantumView: React.FC = () => {
  const { t } = useI18n();
  return (
    <main className="max-w-[1280px] mx-auto w-full px-3 sm:px-4 md:px-6 py-6 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+2rem)] xl:pb-12">
      <div className="border border-line bg-surface p-5 md:p-6 darkroom-crosshairs">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          04 / {t.nav.quantum}
        </div>
        <p className="mt-1.5 text-xs md:text-sm text-muted">{t.bridge.quantumTitle}</p>
      </div>
      <div className="border-x border-b border-line bg-bg p-4 sm:p-5 md:p-7 font-mono">
        <QuantumPanel t={t.bridge} />
      </div>
    </main>
  );
};
