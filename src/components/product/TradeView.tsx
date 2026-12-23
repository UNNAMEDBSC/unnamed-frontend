import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { ChannelList, Eyebrow, GhostBtn, PageShell, PrimaryBtn, SectionTitle } from './shared';
import { TradePanel } from './TradePanel';
import { DualPoolEntryCard } from './DualPoolView';

/** Private trading explainer: channels, one-trade flow, boundary, fees. */
export const TradeView: React.FC = () => {
  const { navigate } = useAppStore();
  const { t } = useI18n();
  const tr = t.trade;
  const flow = [
    { title: tr.flow1Title, body: tr.flow1Body },
    { title: tr.flow2Title, body: tr.flow2Body },
    { title: tr.flow3Title, body: tr.flow3Body },
    { title: tr.flow4Title, body: tr.flow4Body },
  ];
  return (
    <PageShell>
      <Eyebrow>{tr.eyebrow}</Eyebrow>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {tr.title}
      </h1>
      <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">{tr.lead}</p>

      <div className="mt-6">
        <DualPoolEntryCard />
      </div>

      <TradePanel />

      <div className="mt-12">
        <SectionTitle num="01">{tr.channelsTitle}</SectionTitle>
        <div className="mt-5">
          <ChannelList />
        </div>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">{tr.channelsBody}</p>
      </div>

      <div className="mt-12">
        <SectionTitle num="02">{tr.flowTitle}</SectionTitle>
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
        <SectionTitle num="03">{tr.boundaryTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
          {tr.boundaryBody}
        </p>
      </div>

      <div className="mt-12">
        <SectionTitle num="04">{tr.feeTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
          {tr.feeBody}
        </p>
        <p className="mt-3 text-[12px] md:text-sm leading-relaxed text-muted">{t.product.feeNote}</p>
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <PrimaryBtn onClick={() => navigate('deposit')}>{tr.ctaDeposit}</PrimaryBtn>
        <GhostBtn onClick={() => navigate('tg')}>{tr.ctaTg}</GhostBtn>
      </div>
    </PageShell>
  );
};
