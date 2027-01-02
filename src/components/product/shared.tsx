import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { APP_CONFIG, PROTOCOL_FEE_SPLIT, TG_OFFICIAL50_URL } from '@/adapters/config';

/** Page shell shared by product / trade / tg pages (font-fix typography:
 *  system sans, >=12px labels, 15-16px prose, no horizontal scroll). */
export const PageShell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <main className="max-w-[1080px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-12 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+3rem)] xl:pb-16">
    {children}
  </main>
);

export const Eyebrow: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-[12px] font-mono font-semibold tracking-[0.080em] uppercase text-accent">
    {children}
  </p>
);

export const SectionTitle: React.FC<{ num: string; children: React.ReactNode }> = ({
  num,
  children,
}) => (
  <div className="flex items-baseline gap-3 border-t border-line pt-6">
    <span className="text-[12px] font-mono tracking-widest text-muted shrink-0">{num}</span>
    <h2 className="text-lg md:text-2xl font-semibold tracking-[-0.01em]">{children}</h2>
  </div>
);

export const PrimaryBtn: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
}> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className="px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase leading-snug"
    style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
  >
    {children}
  </button>
);

export const GhostBtn: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
}> = ({ onClick, children }) => (
  <button
    type="button"
    onClick={onClick}
    className="px-5 py-3.5 min-h-[48px] border border-line text-xs font-semibold tracking-[0.050em] uppercase leading-snug hover:bg-surface transition-colors"
  >
    {children}
  </button>
);

/**
 * TG entry: links come from APP_CONFIG (env-configurable). Empty config
 * renders an explicit placeholder — never a fake link.
 */
export const TgEntry: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const { navigate } = useAppStore();
  const { t } = useI18n();
  const hasBot = Boolean(APP_CONFIG.tgBotUrl);
  if (!hasBot) {
    return (
      <div className="border border-accent bg-recessed px-4 py-3.5">
        <p className="text-xs md:text-sm font-semibold leading-relaxed">{t.product.tgPending}</p>
        {!compact && (
          <button
            type="button"
            onClick={() => navigate('tg')}
            className="mt-2 text-xs font-semibold uppercase tracking-[0.050em] underline underline-offset-4"
          >
            {t.product.tgPageBtn}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-3">
      {hasBot && (
        <a
          href={TG_OFFICIAL50_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {t.product.tgOpenBtn}
        </a>
      )}
      <a
        href={APP_CONFIG.xUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center px-5 py-3.5 min-h-[48px] border border-line text-xs font-semibold tracking-[0.050em] uppercase hover:bg-surface transition-colors"
      >
        𝕏 @UNNAMED__BSC
      </a>
    </div>
  );
};

/** 1% trade fee split 50/10/20/20 (percentages from config, labels i18n). */
export const FeeSplit: React.FC = () => {
  const { t } = useI18n();
  const labels: Record<string, string> = {
    buyback: t.fee.buyback,
    relayer: t.fee.relayer,
    ops: t.fee.ops,
    referral: t.fee.referral,
  };
  return (
    <div>
      <div className="flex w-full border border-line overflow-hidden" aria-hidden="true">
        {PROTOCOL_FEE_SPLIT.map((b, i) => (
          <div
            key={b.key}
            className="h-3"
            style={{
              width: `${b.pct}%`,
              backgroundColor: i === 0 ? 'var(--bg-inverse)' : 'var(--accent)',
              opacity: i === 0 ? 1 : 1 - i * 0.22,
            }}
          />
        ))}
      </div>
      <ul className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
        {PROTOCOL_FEE_SPLIT.map((b) => (
          <li key={b.key} className="text-sm leading-relaxed">
            <span className="font-mono font-semibold tnum">{b.pct}%</span>{' '}
            <span className="text-muted">{labels[b.key].replace(/^\d+%\s*/, '')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** Supported channels, main channel first (config order). */
export const ChannelList: React.FC = () => {
  const { t, locale } = useI18n();
  const { chainId } = useAppStore();
  const isXlayer = chainId === 196;
  const zh = locale === 'zh';
  const cells = isXlayer
    ? [
        { label: t.product.channelsMain, value: t.product.channelsMainValue },
        {
          label: zh ? '覆盖市场（通道）' : 'Markets covered (channels)',
          value: 'Uniswap V3 · V2 · V4 (hookless) · flap · multi-hop',
        },
      ]
    : [
        { label: t.product.channelsMain, value: t.product.channelsMainValue },
        { label: t.product.channelsAlso, value: t.product.channelsAlsoValue },
      ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 border border-line divide-y sm:divide-y-0 sm:divide-x divide-line/50">
      {cells.map((c) => (
        <div key={c.label} className="p-4 md:p-5 bg-surface">
          <div className="text-[12px] font-mono tracking-[0.060em] uppercase text-muted">
            {c.label}
          </div>
          <div className="mt-1 text-xl md:text-2xl font-bold tracking-[-0.01em]">{c.value}</div>
        </div>
      ))}
    </div>
  );
};

/**
 * official50 + referral panel: the one promoted path (TG bot private
 * buying, first 100 half fee) with referral rules stated as-is.
 * TG = custodial, website = self-custodial, balances separate;
 * hidden = who holds what, public = amount/time (copy in dictionary).
 */
export const PromoPanel: React.FC<{ bscNote?: boolean }> = ({ bscNote }) => {
  const { t } = useI18n();
  const pr = t.promo;
  return (
    <div className="border-2 border-accent bg-surface">
      <div className="p-5 md:p-6">
        <div className="text-[12px] font-mono font-semibold tracking-[0.080em] uppercase text-accent">
          {pr.eyebrow}
        </div>
        <h2 className="mt-2 text-xl md:text-3xl font-bold tracking-[-0.01em] leading-tight">
          {pr.title}
        </h2>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-ink/90 max-w-[760px]">
          {pr.body}
        </p>
        <a
          href={TG_OFFICIAL50_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 inline-flex items-center px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {pr.cta}
        </a>
        {bscNote && (
          <p className="mt-3 text-[12px] md:text-sm leading-relaxed text-muted">{pr.bscNote}</p>
        )}
      </div>
      <div className="border-t border-line/60 p-5 md:p-6 bg-recessed">
        <h3 className="text-base md:text-lg font-semibold">{pr.referralTitle}</h3>
        <p className="mt-2 text-sm md:text-base leading-relaxed text-muted max-w-[760px]">
          {pr.referralBody}
        </p>
        <a
          href={APP_CONFIG.tgBotUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex items-center px-5 py-3 min-h-[48px] border border-line text-xs font-semibold tracking-[0.050em] uppercase hover:bg-surface transition-colors"
        >
          {pr.referralCta}
        </a>
      </div>
    </div>
  );
};
