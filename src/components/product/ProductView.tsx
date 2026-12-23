import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { activeNetwork, APP_CONFIG } from '@/adapters/config';
import { DualPoolEntryCard } from './DualPoolView';
import {
  ChannelList,
  Eyebrow,
  FeeSplit,
  GhostBtn,
  PageShell,
  PrimaryBtn,
  SectionTitle,
  TgEntry,
} from './shared';

const NET = activeNetwork();

/**
 * Product home: positioning, how it works, privacy boundary, fee split,
 * TG entry, testnet status. Generic BSC privacy trading — PancakeSwap
 * main channel, flap one supported channel, no single-market binding.
 */
export const ProductView: React.FC = () => {
  const { navigate } = useAppStore();
  const [tokenCopied, setTokenCopied] = React.useState(false);
  const copyToken = async () => {
    const addr = APP_CONFIG.tokenAddress;
    try {
      await navigator.clipboard.writeText(addr);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = addr;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setTokenCopied(true);
    window.setTimeout(() => setTokenCopied(false), 2000);
  };
  const { t } = useI18n();
  const p = t.product;
  const steps = [
    { title: p.step1Title, body: p.step1Body },
    { title: p.step2Title, body: p.step2Body },
    { title: p.step3Title, body: p.step3Body },
    { title: p.step4Title, body: p.step4Body },
  ];
  return (
    <PageShell>
      <Eyebrow>{p.eyebrow}</Eyebrow>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {p.title}
      </h1>
      <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">{p.lead}</p>
      <p className="mt-3 text-sm md:text-base leading-relaxed text-muted max-w-[760px]">{p.lead2}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <PrimaryBtn onClick={() => navigate('deposit')}>{p.ctaDeposit}</PrimaryBtn>
        <GhostBtn onClick={() => navigate('tg')}>{p.ctaTg}</GhostBtn>
        <GhostBtn onClick={() => navigate('trade')}>{p.ctaTrade}</GhostBtn>
      </div>

      <div className="mt-6 max-w-[760px]">
        <DualPoolEntryCard />
      </div>

      <button
        type="button"
        onClick={copyToken}
        aria-label={p.tokenContract}
        title={p.tokenContract}
        className="mt-5 block w-full max-w-[760px] border border-line bg-surface px-4 py-3 text-left hover:border-ink/60 active:bg-recessed cursor-pointer"
      >
        <span className="block text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
          {tokenCopied ? p.tokenCopied : p.tokenContract}
        </span>
        <span className="mt-1 block break-all font-mono text-sm md:text-base font-semibold">
          {APP_CONFIG.tokenAddress}
        </span>
      </button>

      <div className="mt-12">
        <SectionTitle num="01">{p.channelsTitle}</SectionTitle>
        <div className="mt-5">
          <ChannelList />
        </div>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">{p.channelsNote}</p>
      </div>

      <div className="mt-12">
        <SectionTitle num="02">{p.howTitle}</SectionTitle>
        <ol className="mt-5 grid grid-cols-1 md:grid-cols-2 border border-line">
          {steps.map((s, i) => (
            <li
              key={s.title}
              className="p-5 bg-surface border-line/50 [&:nth-child(odd)]:md:border-r [&:not(:last-child)]:border-b md:[&:nth-child(3)]:border-b-0"
            >
              <div className="text-[12px] font-mono font-semibold tracking-widest text-accent">
                0{i + 1}
              </div>
              <h3 className="mt-1.5 text-base md:text-lg font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm md:text-base leading-relaxed text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-12">
        <SectionTitle num="03">{p.boundaryTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90">{p.boundaryLead}</p>
        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 border border-line md:divide-x divide-line/50">
          <div className="p-5">
            <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-muted">
              {p.publicTitle}
            </div>
            <ul className="mt-3 flex flex-col gap-2">
              {p.publicItems.map((item) => (
                <li key={item} className="text-sm md:text-base leading-relaxed pl-4 relative">
                  <span className="absolute left-0 top-0 text-muted">—</span>
                  {item}
                </li>
              ))}
            </ul>
          </div>
          <div className="p-5 bg-recessed border-t md:border-t-0 border-line/50">
            <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
              {p.hiddenTitle}
            </div>
            <ul className="mt-3 flex flex-col gap-2">
              {p.hiddenItems.map((item) => (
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
        <SectionTitle num="04">{p.feeTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90">{p.feeLead}</p>
        <div className="mt-5">
          <FeeSplit />
        </div>
        <p className="mt-3 text-[12px] md:text-sm leading-relaxed text-muted">{p.feeNote}</p>
      </div>

      <div className="mt-12">
        <SectionTitle num="05">{p.tgTitle}</SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90 max-w-[760px]">
          {p.tgBody}
        </p>
        <div className="mt-5 max-w-[640px]">
          <TgEntry />
        </div>
      </div>

      {NET.isTestnet && (
        <div className="mt-12 border border-line bg-surface px-4 py-4" role="alert">
          <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
            {p.statusTitle}
          </div>
          <p className="mt-1.5 text-sm md:text-base leading-relaxed">{p.statusBody}</p>
        </div>
      )}

      <p className="mt-12 border-t border-line pt-6 text-[12px] font-mono tracking-[0.060em] uppercase text-muted">
        UNNAMED · {t.brand.slogan} ·{' '}
        <a
          href={APP_CONFIG.xUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4 hover:text-ink"
        >
          𝕏 @UNNAMED__BSC
        </a>
      </p>
    </PageShell>
  );
};
