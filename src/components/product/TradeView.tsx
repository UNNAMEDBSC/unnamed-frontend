import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { ChannelList, Eyebrow, GhostBtn, PageShell, PrimaryBtn, SectionTitle } from './shared';
import { TradePanel } from './TradePanel';

/** Private trading explainer: channels, one-trade flow, boundary, fees. */
export const TradeView: React.FC = () => {
  const { navigate, chainId } = useAppStore();
  const { t, locale } = useI18n();
  const isXlayer = chainId === 196;
  const zh = locale === 'zh';
  const tr = t.trade;
  const L = (text: string): string =>
    isXlayer ? text.replace(/BNB/g, 'OKB').replace(/BSC/g, 'X Layer') : text;
  const flow = [
    { title: L(tr.flow1Title), body: L(tr.flow1Body) },
    { title: L(tr.flow2Title), body: L(tr.flow2Body) },
    { title: L(tr.flow3Title), body: L(tr.flow3Body) },
    { title: L(tr.flow4Title), body: L(tr.flow4Body) },
  ];
  return (
    <PageShell>
      <Eyebrow>{tr.eyebrow}</Eyebrow>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {tr.title}
      </h1>
      <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">{tr.lead}</p>

      <TradePanel />

      <div className="mt-12">
        <SectionTitle num="01">{tr.channelsTitle}</SectionTitle>
        {isXlayer ? (
          <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">
            {zh
              ? 'X Layer 首期只走 Uniswap V3 的 WOKB 配对池（四档费率自动选最优）。没有 WOKB 池子的币暂时买不了，多跳路由二期再上——不假装全通。隐私发射也还没上 X Layer（BSC 专属）。'
              : 'On X Layer, routing is Uniswap V3 WOKB pairs only for now (best of the four fee tiers, automatically). Tokens without a WOKB pool cannot be bought yet; multi-hop comes in phase 2. Privacy launch is BSC-only for now.'}
          </p>
        ) : (
          <>
            <div className="mt-5">
              <ChannelList />
            </div>
            <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">{tr.channelsBody}</p>
          </>
        )}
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
          {isXlayer
            ? zh
              ? '每笔交易 1%（OKB 侧收取）：90% 部署钱包 / 10% 中继 / 0% 销毁。存款提现免费。'
              : '1% per trade on the OKB side: 90% deploy wallet / 10% relayer / 0% burn. Deposits and withdrawals: free.'
            : tr.feeBody}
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
