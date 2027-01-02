import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { APP_CONFIG } from '@/adapters/config';
import { Eyebrow, PageShell, PrimaryBtn, PromoPanel, SectionTitle, TgEntry } from './shared';

/**
 * TG Bot page: main trading entry. Link is configuration
 * (APP_CONFIG.tgBotUrl, env-overridable); while empty
 * the page says so plainly and warns about impersonator bots.
 */
export const TgBotView: React.FC = () => {
  const { navigate } = useAppStore();
  const { t } = useI18n();
  const tg = t.tg;
  const configured = Boolean(APP_CONFIG.tgBotUrl);
  const steps = [tg.step1, tg.step2, tg.step3, tg.step4];
  return (
    <PageShell>
      <Eyebrow>{tg.eyebrow}</Eyebrow>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {tg.title}
      </h1>
      <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">{tg.lead}</p>

      <div className="mt-8 max-w-[720px]">
        {configured ? (
          <TgEntry compact />
        ) : (
          <div className="border border-accent bg-recessed px-4 py-4" role="alert">
            <div className="text-xs md:text-sm font-mono font-semibold tracking-[0.060em] uppercase text-accent">
              {tg.pendingTitle}
            </div>
            <p className="mt-2 text-sm md:text-base leading-relaxed">{tg.pendingBody}</p>
          </div>
        )}
      </div>

      <div className="mt-8">
        <PromoPanel />
      </div>

      <div className="mt-12">
        <SectionTitle num="01">{tg.stepsTitle}</SectionTitle>
        <ol className="mt-5 flex flex-col border border-line divide-y divide-line/50">
          {steps.map((s, i) => (
            <li key={s} className="p-5 bg-surface flex gap-4">
              <span className="text-[12px] font-mono font-semibold tracking-widest text-accent shrink-0 pt-0.5">
                0{i + 1}
              </span>
              <p className="text-sm md:text-base leading-relaxed min-w-0">{s}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-12">
        <SectionTitle num="02">{tg.safetyTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[820px]">
          {tg.safetyBody}
        </p>
      </div>

      <div className="mt-10">
        <PrimaryBtn onClick={() => navigate('deposit')}>{tg.ctaDeposit}</PrimaryBtn>
      </div>
    </PageShell>
  );
};
