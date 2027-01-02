import React, { useEffect } from 'react';
import { useI18n } from '@/i18n/useI18n';
import { APP_CONFIG } from '@/adapters/config';

/**
 * Privacy comparison page (#/compare): ZEC vs UNNAMED vs Tornado Cash.
 * Only publicly checkable facts for the other two. UNNAMED boundary is
 * stated plainly: positions and linkage are hidden; each trade's size
 * and time are public. No hidden-amount or hidden-PnL claims.
 */
interface Row {
  dim: { en: string; zh: string };
  zec: { en: string; zh: string };
  unnamed: { en: string; zh: string };
  tornado: { en: string; zh: string };
}

const ROWS: Row[] = [
  {
    dim: { en: 'Chain', zh: '链' },
    zec: { en: 'Its own chain (Zcash)', zh: '自有链（Zcash）' },
    unnamed: { en: 'BSC mainnet, plus a separate X Layer pool', zh: 'BSC 主网，另有独立的 X Layer 池' },
    tornado: { en: 'Ethereum and other EVM chains', zh: '以太坊及其他 EVM 链' },
  },
  {
    dim: { en: 'Private trading (buy / sell tokens)', zh: '隐私交易（买卖代币）' },
    zec: { en: '✗ No native DEX trading — transfers only', zh: '✗ 无原生 DEX 交易，只有转账' },
    unnamed: {
      en: '✓ Deposit BNB, buy and sell any BSC token from the pool; your wallet never shows the position',
      zh: '✓ 存入 BNB，从池内买卖任何 BSC 代币；钱包里不显示持仓',
    },
    tornado: { en: '✗ No trading — deposit and withdraw only', zh: '✗ 不能交易，只有存入和提现' },
  },
  {
    dim: { en: 'Shielded transfers', zh: '屏蔽转账' },
    zec: { en: '✓ Shielded pool transfers (zk-SNARK)', zh: '✓ 屏蔽池转账（zk-SNARK）' },
    unnamed: {
      en: '✓ Shielded transfer pool on BSC. Note: the public 0.1% protocol fee lets anyone derive the gross amount (fee × 1000) — sender/recipient linkage is what stays hidden',
      zh: '✓ BSC 屏蔽转账池。注意：公开的 0.1% 协议费可反推转账总额（费 × 1000），藏住的是收付款方关联',
    },
    tornado: { en: '✗ Fixed denominations only, no arbitrary-amount transfers', zh: '✗ 只有固定面额，无任意金额转账' },
  },
  {
    dim: { en: 'Fixed-denomination withdrawals', zh: '固定面额提现' },
    zec: { en: '✗ Not a fixed-denomination design', zh: '✗ 不是固定面额设计' },
    unnamed: {
      en: '✓ 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB tiers, one-time note credentials',
      zh: '✓ 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB 五档，一次性票据凭证',
    },
    tornado: { en: '✓ The original fixed-denomination design (e.g. 0.1 / 1 / 10 / 100 ETH)', zh: '✓ 固定面额的原始设计（如 0.1 / 1 / 10 / 100 ETH）' },
  },
  {
    dim: { en: 'Post-quantum signatures', zh: '抗量子签名' },
    zec: { en: '✗ Classical signatures', zh: '✗ 经典签名' },
    unnamed: {
      en: '✓ ML-DSA-65 signed transfer vault, live on BSC. Signature layer only — the ZK proof layer is not post-quantum',
      zh: '✓ ML-DSA-65 签名转账金库已上 BSC。仅签名层抗量子，ZK 证明层不抗量子',
    },
    tornado: { en: '✗ Classical signatures', zh: '✗ 经典签名' },
  },
  {
    dim: { en: 'Holdings hidden', zh: '持仓隐藏' },
    zec: { en: '✓ Shielded balances are not public', zh: '✓ 屏蔽余额不公开' },
    unnamed: {
      en: '✓ No holder list, no wallet to follow — positions stay unnamed inside the pool',
      zh: '✓ 没有持有人名单，没有可跟的钱包——池内持仓无名',
    },
    tornado: { en: 'Deposits are unlinkable to withdrawals within the anonymity set; no holdings concept', zh: '匿名集内存款与提现不可关联；没有持仓概念' },
  },
  {
    dim: { en: 'Amount / time public?', zh: '金额 / 时间公开吗' },
    zec: {
      en: 'Shielded amounts hidden; transparent transactions fully public',
      zh: '屏蔽金额隐藏；透明交易完全公开',
    },
    unnamed: {
      en: 'Public. Each trade size, direction and time are on-chain; deposit and withdrawal addresses and amounts are public. What is hidden is who holds what',
      zh: '公开。每笔交易金额、方向、时间都在链上；存入/提现地址与金额公开。藏的是谁持有多少',
    },
    tornado: { en: 'Denomination and deposit/withdrawal times are public', zh: '面额与存入/提现时间公开' },
  },
  {
    dim: { en: 'Status', zh: '状态' },
    zec: { en: 'Live since 2016', zh: '2016 年上线运行至今' },
    unnamed: { en: 'Live on BSC mainnet — website (self-custodial) and Telegram bot (custodial)', zh: 'BSC 主网运行中——网站自托管 + TG bot 托管' },
    tornado: {
      en: 'Sanctioned by OFAC in 2022 and delisted in 2025; the original frontend is no longer operated',
      zh: '2022 年被 OFAC 制裁、2025 年除名；原前端已停止运营',
    },
  },
];

export const CompareView: React.FC = () => {
  const { locale } = useI18n();
  const zh = locale === 'zh';
  const pick = (v: { en: string; zh: string }) => (zh ? v.zh : v.en);

  // Hash routing cannot carry per-page meta for crawlers; update the
  // document title/description at runtime for shares and tabs.
  useEffect(() => {
    const prevTitle = document.title;
    document.title = zh
      ? '隐私对比：ZEC vs UNNAMED vs Tornado — BSC 隐私交易'
      : 'Privacy Compared: ZEC vs UNNAMED vs Tornado — Privacy Trading on BSC';
    return () => {
      document.title = prevTitle;
    };
  }, [zh]);

  return (
    <main className="max-w-[1080px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-12">
      <div className="border border-line bg-surface p-5 md:p-8">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          09 · {zh ? '隐私对比' : 'Privacy compared'}
        </div>
        <h1 className="mt-2 text-2xl md:text-4xl font-bold leading-tight">
          {zh
            ? 'ZEC 解决了隐私转账。隐私交易还没人做完。'
            : 'ZEC solved private transfers. Private trading is still wide open.'}
        </h1>
        <p className="mt-3 text-sm md:text-base leading-relaxed text-muted max-w-[820px]">
          {zh
            ? '隐私币把“转钱不留名”做了十年，但买卖代币仍然全网直播：哪个钱包买了什么、持有多少、什么时候跑，链上看得清清楚楚。UNNAMED 把隐私做到交易这一层——BNB 存进 BSC 隐私池，池子替你买卖，持仓无名。下面把 ZEC、UNNAMED、Tornado Cash 放在一张表里，藏什么、不藏什么，都写明。'
            : 'Privacy coins spent a decade on moving money unnamed, but trading is still broadcast live: which wallet bought what, how much it holds, when it exits — all on-chain. UNNAMED takes privacy to the trading layer: deposit BNB into the BSC privacy pool, the pool trades, your positions stay unnamed. Below is ZEC, UNNAMED and Tornado Cash side by side — what each hides, and what it does not.'}
        </p>
      </div>

      <div className="border-x border-b border-line bg-bg overflow-x-auto">
        <table className="w-full min-w-[760px] text-left border-collapse">
          <thead>
            <tr className="border-b border-line bg-surface">
              <th className="p-4 md:p-5 font-mono text-[12px] font-semibold tracking-[0.070em] uppercase text-muted w-[18%]">
                {zh ? '维度' : 'Dimension'}
              </th>
              <th className="p-4 md:p-5 font-mono text-sm font-bold tracking-[0.040em] uppercase w-[24%]">ZEC</th>
              <th className="p-4 md:p-5 font-mono text-sm font-bold tracking-[0.040em] uppercase text-accent w-[34%]">
                UNNAMED
              </th>
              <th className="p-4 md:p-5 font-mono text-sm font-bold tracking-[0.040em] uppercase w-[24%]">
                Tornado Cash
              </th>
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row.dim.en} className="border-b border-line/60 align-top">
                <td className="p-4 md:p-5 font-mono text-[12px] font-semibold tracking-[0.040em] uppercase text-muted">
                  {pick(row.dim)}
                </td>
                <td className="p-4 md:p-5 text-sm leading-relaxed">{pick(row.zec)}</td>
                <td className="p-4 md:p-5 text-sm leading-relaxed font-medium">{pick(row.unnamed)}</td>
                <td className="p-4 md:p-5 text-sm leading-relaxed">{pick(row.tornado)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="border-x border-b border-line bg-surface p-5 md:p-8">
        <h2 className="text-base md:text-lg font-bold">
          {zh ? '边界说清，不夸大' : 'The boundary, stated plainly'}
        </h2>
        <ul className="mt-3 space-y-2 text-sm md:text-base leading-relaxed text-muted list-none">
          <li>
            {zh
              ? '• UNNAMED 藏持仓和交易者关联，不藏金额和时间：单笔金额、方向、时间、存取地址都公开，金额/时间对得上时关联会变强，匿名集越小越明显。'
              : '• UNNAMED hides positions and trader linkage, not amounts or timing: trade size, direction, time and deposit/withdrawal addresses are public, and matching amounts/times strengthen linkage — more so when the anonymity set is small.'}
          </li>
          <li>
            {zh
              ? '• 网站是自托管、本地生成证明；TG bot 是托管式，服务器知道账户和持仓。两条入口的隐私口径不一样，别混。'
              : '• The website is self-custodial with proofs generated locally; the Telegram bot is custodial and the server knows accounts and positions. The two entries have different privacy properties — do not mix them up.'}
          </li>
          <li>
            {zh
              ? '• 抗量子只覆盖签名层（ML-DSA-65 转账授权）；ZK 证明层、链和普通钱包不因此抗量子。'
              : '• Post-quantum coverage is the signature layer only (ML-DSA-65 transfer authorization); the ZK proof layer, the chain and ordinary wallets are not made post-quantum by it.'}
          </li>
          <li>
            {zh
              ? '• 凭证丢了资金找不回。存之前先备份。'
              : '• Lose your note credentials and the funds are unrecoverable. Back up before you deposit.'}
          </li>
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          <a
            href="#/trade"
            className="px-5 py-3.5 min-h-[48px] inline-flex items-center text-xs font-semibold tracking-[0.050em] uppercase"
            style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
          >
            {zh ? '去隐私交易' : 'Start private trading'}
          </a>
          <a
            href={APP_CONFIG.tgBotUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-5 py-3.5 min-h-[48px] inline-flex items-center text-xs font-semibold tracking-[0.050em] uppercase border border-line"
          >
            {zh ? 'TG Bot（托管）' : 'TG Bot (custodial)'} ↗
          </a>
          <a
            href="#/burn"
            className="px-5 py-3.5 min-h-[48px] inline-flex items-center text-xs font-semibold tracking-[0.050em] uppercase border border-line"
          >
            {zh ? '销毁看板' : 'Burn dashboard'}
          </a>
        </div>
        <p className="mt-5 font-mono text-[12px] tracking-[0.040em] uppercase text-muted">
          {zh ? '价格公开，持仓无名。' : 'Prices are public. Positions are not.'}
        </p>
      </div>
    </main>
  );
};
