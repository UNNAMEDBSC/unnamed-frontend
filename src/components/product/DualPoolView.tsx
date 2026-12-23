import React, { useState } from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { Eyebrow, FeeSplit, GhostBtn, PageShell, PrimaryBtn, SectionTitle } from './shared';
import { TradePanel } from './TradePanel';

type DualMode = 'public' | 'privacy';

/**
 * UNNAMED dual-pool mode (BSC): the same token trades publicly from an
 * ordinary wallet and privately from privacy notes, both settling in
 * the same PancakeSwap pool at the same price. The privacy side reuses
 * the existing live TradePanel as-is. Public direct trading on this
 * site is not wired up yet, so that panel is explicitly coming-soon /
 * disabled with no invented quote or market data.
 */
export const DualPoolView: React.FC = () => {
  const { navigate } = useAppStore();
  const { t } = useI18n();
  const d = t.dual;
  const [mode, setMode] = useState<DualMode>('privacy');

  const flow = [
    { title: d.flow1Title, body: d.flow1Body },
    { title: d.flow2Title, body: d.flow2Body },
    { title: d.flow3Title, body: d.flow3Body },
    { title: d.flow4Title, body: d.flow4Body },
  ];

  const modeBtn = (active: boolean) =>
    `flex-1 min-w-0 px-3 py-3 min-h-[52px] border font-mono text-[13px] md:text-sm font-semibold tracking-[0.030em] leading-snug transition-colors ${
      active
        ? 'border-line bg-[var(--bg-inverse)] text-[var(--text-inverse)]'
        : 'border-line text-muted hover:bg-surface'
    }`;
  const disabledBtn =
    'px-5 py-3 min-h-[48px] font-mono text-sm font-semibold border border-line text-muted opacity-60 cursor-not-allowed';

  return (
    <PageShell>
      <div data-testid="dual-pool-page">
        <Eyebrow>{d.eyebrow}</Eyebrow>
        <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
          {d.title}
        </h1>
        <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">
          {d.lead}
        </p>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted max-w-[760px]">
          {d.lead2}
        </p>

        {/* Public / privacy mode switch */}
        <div className="mt-8">
          <div className="flex gap-2" role="tablist" aria-label={d.entryTitle}>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'privacy'}
              data-dual-mode="privacy"
              className={modeBtn(mode === 'privacy')}
              onClick={() => setMode('privacy')}
            >
              {d.modePrivacy}
              <span className="block mt-1 text-[12px] font-semibold tracking-normal opacity-80">
                {d.privacyBadge}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'public'}
              data-dual-mode="public"
              className={modeBtn(mode === 'public')}
              onClick={() => setMode('public')}
            >
              {d.modePublic}
              <span className="block mt-1 text-[12px] font-semibold tracking-normal opacity-80">
                {d.publicBadge}
              </span>
            </button>
          </div>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{d.toggleHint}</p>
        </div>

        {/* Privacy panel: existing live privacy trading, reused as-is.
            Kept mounted while switching so typed input is not lost. */}
        <section
          data-dual-panel="privacy"
          className={mode === 'privacy' ? 'mt-6' : 'hidden'}
          aria-hidden={mode !== 'privacy'}
        >
          <div className="border border-line bg-surface p-4 md:p-5">
            <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
              {d.privacyPanelTitle}
            </div>
            <p className="mt-2 text-sm md:text-base leading-relaxed">{d.privacyPanelBody}</p>
            <p className="mt-2 text-[13px] md:text-sm leading-relaxed text-muted">
              {d.privacyRouteNote}
            </p>
          </div>
          <TradePanel />
        </section>

        {/* Public panel: not wired up on this site yet. Disabled, no quote. */}
        <section
          data-dual-panel="public"
          className={mode === 'public' ? 'mt-6' : 'hidden'}
          aria-hidden={mode !== 'public'}
        >
          <div className="border border-line bg-surface p-4 md:p-5">
            <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
              {d.publicPanelTitle}
            </div>
            <p className="mt-2 text-sm md:text-base leading-relaxed">{d.publicPanelBody}</p>
            <ol className="mt-4 flex flex-col border border-line divide-y divide-line/50">
              {d.publicSteps.map((step, i) => (
                <li key={step} className="p-4 flex gap-4">
                  <span className="text-[12px] font-mono font-semibold tracking-widest text-accent shrink-0 pt-0.5">
                    0{i + 1}
                  </span>
                  <span className="text-sm md:text-base leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" disabled className={disabledBtn}>
                {d.publicBuyBtn}
              </button>
              <button type="button" disabled className={disabledBtn}>
                {d.publicSellBtn}
              </button>
            </div>
            <p className="mt-3 text-[13px] md:text-sm leading-relaxed text-muted">{d.publicNote}</p>
          </div>
        </section>

        {/* Same-pool diagram: two paths converging on one Pancake pool */}
        <div className="mt-12">
          <SectionTitle num="01">{d.sharedTitle}</SectionTitle>
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 border border-line md:divide-x divide-line/50">
            <div className="p-5">
              <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-muted">
                {d.pathPublicLabel}
              </div>
              <p className="mt-2 text-sm md:text-base font-semibold leading-relaxed break-words">
                {d.pathPublic}
              </p>
            </div>
            <div className="p-5 bg-recessed border-t md:border-t-0 border-line/50">
              <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
                {d.pathPrivacyLabel}
              </div>
              <p className="mt-2 text-sm md:text-base font-semibold leading-relaxed break-words">
                {d.pathPrivacy}
              </p>
            </div>
          </div>
          <div
            className="border-x border-b border-line px-5 py-4 text-center"
            style={{ backgroundColor: 'var(--bg-inverse)', color: 'var(--text-inverse)' }}
          >
            <div className="font-mono text-sm md:text-base font-semibold tracking-[0.060em] uppercase">
              ↓ {d.poolLabel} ↓
            </div>
            <p className="mt-2 text-sm md:text-base leading-relaxed max-w-[760px] mx-auto">
              {d.poolBody}
            </p>
          </div>
          <h3 className="mt-6 text-base md:text-lg font-semibold">{d.priceTitle}</h3>
          <p className="mt-2 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
            {d.priceBody}
          </p>
          <p className="mt-2 text-sm md:text-base leading-relaxed text-muted max-w-[820px]">
            {d.priceNote}
          </p>
        </div>

        {/* Comparison: stacks on narrow screens, no wide table to scroll */}
        <div className="mt-12">
          <SectionTitle num="02">{d.compareTitle}</SectionTitle>
          <div className="mt-5 border border-line">
            <div className="hidden md:grid md:grid-cols-[180px_1fr_1fr] border-b border-line bg-surface">
              {d.compareHead.map((h, i) => (
                <div
                  key={i}
                  className="px-4 py-3 text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-muted"
                >
                  {h}
                </div>
              ))}
            </div>
            {d.compareRows.map(([label, pub, priv]) => (
              <div
                key={label}
                className="grid grid-cols-1 md:grid-cols-[180px_1fr_1fr] border-b last:border-b-0 border-line/50"
              >
                <div className="px-4 pt-3 md:py-3 text-[12px] font-mono font-semibold tracking-[0.060em] uppercase text-muted">
                  {label}
                </div>
                <div className="px-4 py-2 md:py-3 text-sm md:text-base leading-relaxed">
                  <span className="md:hidden font-mono text-[12px] font-semibold text-muted">
                    {d.compareHead[1]} ·{' '}
                  </span>
                  {pub}
                </div>
                <div className="px-4 pb-3 md:py-3 text-sm md:text-base leading-relaxed bg-recessed/60">
                  <span className="md:hidden font-mono text-[12px] font-semibold text-accent">
                    {d.compareHead[2]} ·{' '}
                  </span>
                  {priv}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-12">
          <SectionTitle num="03">{d.flowTitle}</SectionTitle>
          <ol className="mt-5 flex flex-col border border-line divide-y divide-line/50">
            {flow.map((s, i) => (
              <li key={s.title} className="p-5 bg-surface flex gap-4">
                <span className="text-[12px] font-mono font-semibold tracking-widest text-accent shrink-0 pt-1">
                  0{i + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="text-base md:text-lg font-semibold">{s.title}</h3>
                  <p className="mt-1 text-sm md:text-base leading-relaxed text-muted">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div className="mt-12">
          <SectionTitle num="04">{d.boundaryTitle}</SectionTitle>
          <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
            {d.boundaryBody}
          </p>
          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 border border-line md:divide-x divide-line/50">
            <div className="p-5">
              <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-muted">
                {t.product.publicTitle}
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {t.product.publicItems.map((item) => (
                  <li key={item} className="text-sm md:text-base leading-relaxed pl-4 relative">
                    <span className="absolute left-0 top-0 text-muted">—</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="p-5 bg-recessed border-t md:border-t-0 border-line/50">
              <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
                {t.product.hiddenTitle}
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {t.product.hiddenItems.map((item) => (
                  <li key={item} className="text-sm md:text-base leading-relaxed pl-4 relative">
                    <span className="absolute left-0 top-0 text-accent">—</span>
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-12">
          <SectionTitle num="05">{d.feeTitle}</SectionTitle>
          <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
            {d.feeBody}
          </p>
          <div className="mt-5">
            <FeeSplit />
          </div>
        </div>

        <div className="mt-10 flex flex-wrap gap-3">
          <PrimaryBtn onClick={() => navigate('deposit')}>{d.ctaDeposit}</PrimaryBtn>
          <GhostBtn onClick={() => navigate('trade')}>{d.ctaTrade}</GhostBtn>
          <GhostBtn onClick={() => navigate('tg')}>{d.ctaTg}</GhostBtn>
        </div>
      </div>
    </PageShell>
  );
};

/** Entry card used on the product page and the privacy-trading page. */
export const DualPoolEntryCard: React.FC = () => {
  const { navigate } = useAppStore();
  const { t } = useI18n();
  const d = t.dual;
  return (
    <div className="border border-line bg-surface p-5 md:p-6 flex flex-col sm:flex-row sm:items-center gap-4">
      <div className="min-w-0 flex-1">
        <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
          {d.entryTitle}
        </div>
        <p className="mt-1.5 text-sm md:text-base leading-relaxed">{d.entryBody}</p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">
          {d.modePrivacy} · {d.privacyBadge} / {d.modePublic} · {d.publicBadge}
        </p>
      </div>
      <button
        type="button"
        onClick={() => navigate('dual')}
        className="shrink-0 px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase leading-snug"
        style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
      >
        {d.entryBtn}
      </button>
    </div>
  );
};
