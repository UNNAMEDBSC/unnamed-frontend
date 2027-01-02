import React from 'react';
import { PQ_TRANSFER_VAULT_ADDRESS } from '@/adapters/pqTransfer';

/**
 * Quantum page panel. Live today: the PQ transfer vault (Deposit page,
 * PQ Transfer tab) — ML-DSA-65 signature authorization on BSC mainnet.
 * Not live yet: Hooke quantum-safe smart-account deposits into the
 * privacy pool (display only, no key generation / signing here).
 * Scope: post-quantum covers the signature layer only.
 */
export const QuantumPanel: React.FC<{ t: any }> = ({ t }) => (
  <div className="max-w-xl space-y-5">
    <div className="border border-accent bg-recessed p-4 space-y-3">
      <div className="text-sm font-semibold text-ink">{t.quantumLiveTitle}</div>
      <p className="text-sm text-ink leading-relaxed">{t.quantumLiveBody}</p>
      <p className="text-[12px] text-muted break-all">
        {PQ_TRANSFER_VAULT_ADDRESS} (BSC)
      </p>
      <a
        href="#/deposit?tab=pq"
        className="inline-flex items-center px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase"
        style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
      >
        {t.quantumLiveBtn}
      </a>
    </div>

    <div className="border border-line bg-recessed p-4 space-y-3">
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

    <div className="border border-line bg-recessed p-3.5 text-[12px] leading-relaxed space-y-2">
      <div className="font-semibold text-ink">{t.quantumXlayerTitle}</div>
      <p className="text-muted">{t.quantumXlayerBody}</p>
    </div>

    <div className="border border-line/50 bg-recessed p-3.5 text-[12px] leading-relaxed space-y-2">
      <div className="font-semibold text-ink">{t.quantumEvidenceTitle}</div>
      <p className="text-muted">{t.quantumEvidenceBody}</p>
      <ul className="space-y-1.5">
        <li>
          <a className="text-accent underline underline-offset-2 break-all" href={`https://bscscan.com/address/${PQ_TRANSFER_VAULT_ADDRESS}`} target="_blank" rel="noreferrer">
            {t.quantumEvidenceDeploy} ↗
          </a>
        </li>
        <li>
          <a className="text-accent underline underline-offset-2 break-all" href="#/deposit?tab=pq">
            {t.quantumEvidenceAttest}
          </a>
        </li>
        <li>
          <a className="text-accent underline underline-offset-2 break-all" href="https://x.com/UNNAMED__BSC/status/2135187919317143825" target="_blank" rel="noreferrer">
            {t.quantumEvidenceArticle} ↗
          </a>
        </li>
      </ul>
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
