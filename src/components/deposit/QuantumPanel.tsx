import React from 'react';

/** Coming-soon panel for Hooke quantum-safe account deposits.
 *  Display only until Hooke activates on BSC mainnet: no key
 *  generation, no address, no wallet connection, no signing. */
export const QuantumPanel: React.FC<{ t: any }> = ({ t }) => (
  <div className="max-w-xl space-y-5">
    <div className="border border-accent bg-recessed p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-ink">{t.quantumTitle}</div>
        <span className="px-1.5 py-0.5 border border-accent text-accent text-[12px] font-semibold uppercase">
          {t.quantumBadge}
        </span>
      </div>
      <p className="text-sm text-ink leading-relaxed">{t.quantumBody}</p>
      <p className="text-sm text-muted leading-relaxed">{t.quantumStatus}</p>
    </div>

    <div className="border border-line/50 border-l-2 border-l-accent bg-recessed p-3.5 text-[12px] leading-relaxed">
      <p className="text-muted">{t.quantumGas}</p>
    </div>

    <button
      type="button"
      disabled
      aria-disabled="true"
      className="w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] sm:tracking-[0.060em] uppercase leading-snug opacity-40 cursor-not-allowed"
      style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
    >
      {t.quantumBtn}
    </button>
  </div>
);
