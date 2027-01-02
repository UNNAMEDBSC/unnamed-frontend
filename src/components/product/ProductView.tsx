import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { activeNetwork, APP_CONFIG, TG_OFFICIAL50_URL } from '@/adapters/config';
import {
  ChannelList,
  Eyebrow,
  FeeSplit,
  GhostBtn,
  PageShell,
  PromoPanel,
  SectionTitle,
  TgEntry,
} from './shared';

const NET = activeNetwork();

/**
 * Product home: positioning, how it works, privacy boundary, fee
 * split, TG entry. BSC + X Layer pools; copy switches with the
 * selected chain so X Layer never shows BSC/BNB pool copy.
 */
export const ProductView: React.FC = () => {
  const { navigate, chainId } = useAppStore();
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
  const { t, locale } = useI18n();
  const p = t.product;
  const isXlayer = chainId === 196;
  const zh = locale === 'zh';
  // X Layer overrides: pool copy must say OKB / X Layer, and the fee
  // split differs (90% deploy / 10% relayer / 0% burn, no referral).
  const eyebrow = isXlayer
    ? zh ? 'UNNAMED — X LAYER 隐私交易应用' : 'UNNAMED — X LAYER PRIVACY TRADING APP'
    : p.eyebrow;
  const lead = isXlayer
    ? zh
      ? '价格公开，持仓无名。X Layer 上同样能隐私买 flap 新币与其它代币：把 OKB 存进 X Layer 隐私池，用隐私余额买入，持仓不带名字；卖出后提现到任意地址。'
      : 'Prices are public. Positions are not. On X Layer, flap new coins and other tokens can be bought privately too: deposit OKB into the X Layer privacy pool, buy from your shielded balance, hold with no name on the position, then withdraw to any address.'
    : p.lead;
  const lead2 = isXlayer
    ? zh
      ? '藏住的是谁持有多少——每笔金额和时间仍然公开。第二行：抗量子 ML-DSA 签名守签名层（只是签名层）。X Layer 池与 BSC 池完全分开，票据和余额互不混用；顶栏可切链。'
      : 'What is hidden is who holds what — each trade’s amount and time stay public. Second line: post-quantum ML-DSA signatures guard the signing layer (signatures only). The X Layer pool is fully separate from the BSC pool; notes and balances never mix. Switch chains in the top bar.'
    : p.lead2;
  const L = (text: string): string =>
    isXlayer ? text.replace(/BNB/g, 'OKB').replace(/BSC/g, 'X Layer') : text;
  const steps = [
    { title: p.step1Title, body: p.step1Body },
    { title: p.step2Title, body: p.step2Body },
    { title: p.step3Title, body: p.step3Body },
    { title: p.step4Title, body: p.step4Body },
  ];
  return (
    <PageShell>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {p.title}
      </h1>
      <p className="mt-4 text-base md:text-lg leading-relaxed text-ink/90 max-w-[760px]">{lead}</p>
      <p className="mt-3 text-sm md:text-base leading-relaxed text-muted max-w-[760px]">{lead2}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <a
          href={TG_OFFICIAL50_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase leading-snug"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {p.ctaTg}
        </a>
        <GhostBtn onClick={() => navigate('trade')}>{p.ctaTrade}</GhostBtn>
      </div>

      <div className="mt-8">
        <PromoPanel bscNote={isXlayer} />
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
        <SectionTitle num="01">{L(p.channelsTitle)}</SectionTitle>
        <div className="mt-5">
          <ChannelList />
        </div>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">{L(p.channelsNote)}</p>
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
              <h3 className="mt-1.5 text-base md:text-lg font-semibold">{L(s.title)}</h3>
              <p className="mt-1.5 text-sm md:text-base leading-relaxed text-muted">{L(s.body)}</p>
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
        <SectionTitle num="04">
          {isXlayer
            ? zh
              ? '费率 — 每笔 1%：90% 部署钱包 / 10% 中继 / 0% 销毁'
              : 'FEES — 1% PER TRADE: 90% DEPLOY WALLET / 10% RELAYER / 0% BURN'
            : p.feeTitle}
        </SectionTitle>
        <p className="mt-4 text-sm md:text-base leading-relaxed text-ink/90">{p.feeLead}</p>
        {!isXlayer && (
          <div className="mt-5">
            <FeeSplit />
          </div>
        )}
        <p className="mt-3 text-[12px] md:text-sm leading-relaxed text-muted">
          {isXlayer
            ? zh
              ? 'X Layer 池费率 1%（OKB 侧收取）：90% 部署钱包、10% 中继钱包、0% 销毁，没有返佣。存款提现免费。'
              : 'X Layer pool fee is 1% on the OKB side: 90% deploy wallet, 10% relayer wallet, 0% burn, no referral. Deposits and withdrawals are free.'
            : p.feeNote}
        </p>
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

      {NET.isDevChain && (
        <div className="mt-12 border border-line bg-surface px-4 py-4" role="alert">
          <div className="text-[12px] font-mono font-semibold tracking-[0.070em] uppercase text-accent">
            {p.statusTitle}
          </div>
          <p className="mt-1.5 text-sm md:text-base leading-relaxed">{p.statusBody}</p>
        </div>
      )}

      <div className="mt-12">
        <SectionTitle num="06">{t.promo.moreTitle}</SectionTitle>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted">{t.promo.moreBody}</p>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 border border-line divide-y sm:divide-y-0">
          {(
            [
              ['deposit', zh ? '存款 / 提现 · 屏蔽转账 · 固定面额 · 抗量子转账（存款页页签）' : 'Deposit / withdraw · shielded transfer · fixed denomination · PQ transfer (tabs on the deposit page)'],
              ['launch', zh ? '隐私发射（BSC）' : 'Privacy launch (BSC)'],
              ['quantum', zh ? '抗量子账户 — ML-DSA 签名层' : 'Quantum account — ML-DSA signing layer'],
              ['tg', zh ? 'TG bot 说明（托管，与网站自托管分开）' : 'TG bot guide (custodial, separate from website self-custody)'],
              ['compare', zh ? '与 ZEC / Tornado 对比' : 'Compared with ZEC / Tornado'],
              ['burn', zh ? 'UNN 销毁总量' : 'Total UNN burned'],
              ['docs', zh ? '文档与机制说明' : 'Docs and mechanism notes'],
            ] as const
          ).map(([id, desc]) => (
            <button
              key={id}
              type="button"
              onClick={() => navigate(id)}
              className="p-4 bg-surface text-left border-line/50 sm:[&:nth-child(odd)]:border-r sm:[&:not(:last-child)]:border-b hover:bg-recessed transition-colors min-h-[48px]"
            >
              <span className="block text-sm font-semibold">{t.nav[id]} →</span>
              <span className="mt-0.5 block text-[12px] md:text-sm text-muted leading-relaxed">{desc}</span>
            </button>
          ))}
        </div>
      </div>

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
