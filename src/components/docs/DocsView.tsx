import React from 'react';
import { useI18n } from '@/i18n/useI18n';
import { APP_CONFIG, activeNetwork } from '@/adapters/config';

const NET = activeNetwork();

interface Section {
  num: string;
  title: string;
  body: string[];
  bullets?: string[];
}

/**
 * Docs — mechanism documentation for the BSC privacy trading app.
 * English is the primary text; Chinese mirrors it. Status statements
 * stay truthful: BSC testnet only, mainnet not live, no date promised,
 * TG link and new app pool address are configuration placeholders
 * until filled.
 */
const EN: Section[] = [
  {
    num: '01',
    title: 'What UNNAMED is',
    body: [
      'UNNAMED is a privacy trading app on BNB Smart Chain. Prices are public. Positions are not.',
      'Deposit BNB into the privacy pool, buy and sell BSC tokens with no name on your position, sell, and withdraw to any address you choose. The Telegram bot are the main trading entry; this site is the product page and the deposit entry.',
      'No holder list. No wallet to follow.',
    ],
  },
  {
    num: '02',
    title: 'Current status — read this first',
    body: [
      'UNNAMED runs on BSC mainnet (chain 56). Deposits are uncapped — deposit any amount of BNB.',
      'The deposit page shows exactly which pool deposits use. Do not trust bot links sent privately.',
      'Start small and verify deposits and withdrawals work for you before moving larger amounts.',
    ],
  },
  {
    num: '03',
    title: 'Channels — not bound to one market',
    body: [
      'Any BSC token can be traded privately. Paste a contract address and routing is automatic — PancakeSwap, flap, four and other BSC markets are all within coverage. UNNAMED is not tied to a single market or a single token list.',
      'Trading settles through the privacy pool against the market where the token lives. The market sees a trade; it does not see your wallet or your total position.',
    ],
  },
  {
    num: '04',
    title: 'How it works',
    body: [],
    bullets: [
      'Deposit: send BNB from your wallet into the privacy pool on the Deposit page. You receive private notes.',
      'Trade: in the Telegram bot, buy BSC tokens from your shielded balance. A relayer submits the trade and pays gas, so your wallet never appears next to it.',
      'Hold: your position has no name on it. There is no holder list and no wallet to copy.',
      'Sell and withdraw: sell inside the pool, then withdraw. Withdrawals are free and can go to any address. Withdrawing to a fresh address is more private, but the withdrawal amount, time and recipient address are still public on-chain.',
    ],
  },
  {
    num: '05',
    title: 'What is public, what is unnamed',
    body: ['Privacy here has an exact boundary. We state it plainly rather than overclaim.'],
    bullets: [
      'Public: token price and market reserves, the direction and size of each individual trade, deposit and withdrawal addresses and amounts at the edge, the number of notes in the pool.',
      'Unnamed: who holds what, the holder list (it does not exist), which trades belong to the same person, your total position, and profit or loss inside the pool.',
      'The size of a single trade is public — reserves are visible, so trade size can be inferred. What is hidden is the person, not the amount.',
    ],
  },
  {
    num: '06',
    title: 'Notes, in plain language',
    body: [
      'Think of a casino. You hand BNB to the cage and receive chips. Inside, you play with chips; nobody sees your wallet, your name, or how many chips you hold. When you leave, you redeem chips to any address you choose — it does not have to be the wallet that bought them.',
      'Technically: a deposit creates a private note — a sealed record whose fingerprint (a commitment) is written on-chain. To trade, a zero-knowledge proof shows the note is yours, unspent, and that the amounts balance. The contract verifies the proof without learning who you are or what you hold in total. A relayer broadcasts the transaction and pays gas, so your wallet address never appears next to a trade.',
      'Proofs use Groth16 over the BLS12-381 curve, verified on-chain through BSC precompiles.',
    ],
  },
  {
    num: '07',
    title: 'Fees',
    body: [
      'Trading fee: 1% per trade — 50% buys back the designated token, 10% goes to the relayer wallet, 20% is operations income, 20% goes to referral rewards. Invite friends to trade in the TG bot and you earn 20% of the protocol fees they pay; rewards accrue per trade and any amount can be claimed into your shielded balance, claim gas paid by the relayer wallet. The first 100 inviters claim with no holding required; from inviter #101, claiming requires holding at least 100,000 UNN in the privacy pool. The buyback target is configured by the protocol owner. Protocol income buckets are owner-withdrawable; user note liabilities are never touched.',
      'Deposits and withdrawals are free. The only protocol income is the 1% trade service fee. Relayer gas is paid by the relayer and covered from the relayer share of protocol revenue.',
    ],
  },
  {
    num: '08',
    title: 'Withdrawal to any address',
    body: [
      'Withdrawals are free and can go to any address. Withdrawing to a fresh address is more private, but the withdrawal amount, time and recipient address are still public on-chain. You pick the recipient address at withdrawal time; the default is your connected wallet.',
      'There are no transfers between users inside the pool, and token positions cannot be withdrawn as a public balance — they exist only as notes inside the protocol. The deposit and withdrawal edges remain public and attributable.',
    ],
  },
  {
    num: '09',
    title: 'Telegram entry and safety',
    body: [
      'The Telegram bot are the main entry for trading. Only use the bot link published on this site; it will never ask for your seed phrase, and neither will we.',
      'Your notes are your balance. They live encrypted in your browser on the deposit side, protected by passkey or password, with an encrypted backup file. Lose the notes and the backup, and the funds are gone — no one, including the operator, can recover them.',
    ],
  },
  {
    num: '10',
    title: 'Security model',
    body: [],
    bullets: [
      'An emergency switch can pause new deposits. It can never pause withdrawals or settlement of existing notes.',
      'Privacy strength depends on the anonymity set: the more notes in the pool, the harder any single trade is to attribute. A small, new pool offers weaker privacy than a busy one.',
      'Depositing common amounts blends in better than depositing a unique amount.',
    ],
  },
  {
    num: '11',
    title: 'Risks',
    body: [
      'Meme coins are volatile and can go to zero. Privacy does not change that. Smart contracts and zero-knowledge circuits carry implementation risk; a bug could cause loss of funds. Note backup is your responsibility. Regulatory treatment of privacy technology varies by jurisdiction and may change.',
      'Nothing in this document is financial advice or a promise of return.',
    ],
  },
];

const ZH: Section[] = [
  {
    num: '01',
    title: 'UNNAMED 是什么',
    body: [
      'UNNAMED 是 BNB Smart Chain 上的隐私交易应用。价格公开，持仓无名。',
      '把 BNB 存进隐私池，隐私买卖 BSC 代币，持仓不带名字；卖出后提现到任意地址。两种方式都能交易：直接在本站隐私交易页存入、买卖、提现，或用 TG Bot，同一个隐私池。',
      '没有持有人名单，没有可跟的钱包。',
    ],
  },
  {
    num: '02',
    title: '当前状态——先读这一节',
    body: [
      'UNNAMED 运行在 BSC 主网（链 56）。存款不限额，存多少 BNB 都行。',
      '存款页会明示当前存款进入哪个池。不要相信私聊发给你的 Bot 链接。',
      '先小额验证存取都通，再放大金额。',
    ],
  },
  {
    num: '03',
    title: '通道——不绑单一市场',
    body: [
      '任何 BSC 代币都可以隐私买卖。发合约地址自动路由——PancakeSwap、flap、four 等 BSC 市场都在覆盖内。UNNAMED 不绑死任何单一市场，也不绑单一币单。',
      '交易经隐私池对代币所在的市场结算。市场看得到一笔交易，看不到你的钱包，也看不到你的总仓位。',
    ],
  },
  {
    num: '04',
    title: '怎么用',
    body: [],
    bullets: [
      '存入：在存款页把 BNB 从钱包存进隐私池，拿到隐私票据。',
      '交易：在本站或 TG Bot 里用隐私余额买 BSC 代币。中继替你提交交易并垫付 gas，你的钱包不会出现在交易旁边。',
      '持有：仓位不带名字。没有持有人名单，没有可跟的钱包。',
      '卖出提现：在池内卖出后提现。提现免费，可提到任意地址。提到一个新地址更隐私；但提现金额、时间和收款地址仍在链上公开。',
    ],
  },
  {
    num: '05',
    title: '什么公开，什么无名',
    body: ['这里的隐私有明确边界。我们直说，不夸大。'],
    bullets: [
      '公开：代币价格与市场储备、每笔交易的方向和金额、存取款边缘的地址与金额、池内票据数量。',
      '无名：谁持有多少、持有人名单（不存在）、哪些交易属于同一个人、你的总仓位、池内盈亏。',
      '单笔金额是公开的——储备可见，金额可推算。隐藏的是人，不是金额。',
    ],
  },
  {
    num: '06',
    title: '票据，用大白话说',
    body: [
      '像赌场：你把 BNB 交给柜台，换成筹码。场内用筹码玩，没人看得到你的钱包、名字和筹码数量。离场时，筹码可兑到任意地址，不必是买筹码的那个钱包。',
      '技术上：存款生成一张隐私票据——一份密封记录，其指纹（承诺）写在链上。交易时，零知识证明证明票据是你的、没花过、金额对得上。合约验证证明，但不知道你是谁、总共持有多少。中继负责广播交易并垫付 gas，你的钱包地址不会出现在交易旁边。',
      '证明采用 BLS12-381 曲线上的 Groth16，通过 BSC 预编译在链上验证。',
    ],
  },
  {
    num: '07',
    title: '费用',
    body: [
      '交易费：每笔 1%——50% 回购指定代币，10% 进中继钱包，20% 运营收入，20% 邀请返佣。邀请好友在 TG Bot 交易，你拿好友所付协议手续费的 20%；返佣逐笔记账，任意金额可提现进隐私余额，提现手续费由中继钱包出。前 100 名邀请人无门槛领取；第 101 名起，领取需先在隐私池持有至少 100,000 UNN。回购标的由协议 owner 配置。协议收入桶 owner 可提取，用户票据负债不受影响。',
      '存款与提现免费。协议收入只有买卖 1% 服务费。中继 gas 由中继垫付，从协议收入的中继份额覆盖。',
    ],
  },
  {
    num: '08',
    title: '提现到任意地址',
    body: [
      '提现免费，可提到任意地址。提到一个新地址更隐私；但提现金额、时间和收款地址仍在链上公开。收款地址在提现时填写，默认是当前连接的钱包。',
      '池内没有用户间转账，代币仓位也不能提现成公开余额——它们只以票据形式存在于协议内。存取款边缘保持公开、可归属。',
    ],
  },
  {
    num: '09',
    title: 'Telegram 入口与安全',
    body: [
      '本站与 TG Bot 都能交易。只用本站公布的 Bot 链接；它永远不会向你要助记词，我们也不会。',
      '票据就是你的余额。存款侧票据加密存在浏览器里，由 Passkey 或口令保护，另有加密备份文件。票据和备份都丢了，资金即消失——任何人（包括运营方）都找不回。',
    ],
  },
  {
    num: '10',
    title: '安全模型',
    body: [],
    bullets: [
      '紧急开关可暂停新存款，永远不能暂停提现或已有票据的结算。',
      '隐私强度取决于匿名集：池内票据越多，单笔交易越难归属。新开的小池子隐私弱于活跃池子。',
      '存常用金额比存独一无二的金额更不容易被单独认出来。',
    ],
  },
  {
    num: '11',
    title: '风险',
    body: [
      'Meme 币波动剧烈，可能归零。隐私改变不了这一点。智能合约与零知识电路存在实现风险，漏洞可能导致资金损失。票据备份是你的责任。隐私技术的监管待遇因司法辖区而异，且可能变化。',
      '本文档不构成财务建议，也不承诺任何收益。',
    ],
  },
];

export const DocsView: React.FC = () => {
  const { locale } = useI18n();
  const base = locale === 'zh' ? ZH : EN;
  // Status section follows the active network config — a mainnet build
  // must never carry testnet status copy (and vice versa).
  const sections = NET.isTestnet
    ? base
    : base.map((sec) =>
        sec.num === '02'
          ? {
              ...sec,
              body: [
                locale === 'zh'
                  ? 'UNNAMED 运行在 BSC 主网（链 56）。存款不限额，存多少 BNB 都行。'
                  : 'UNNAMED runs on BSC mainnet (chain 56). Deposits are uncapped — deposit any amount of BNB.',
              ],
            }
          : sec
      );
  const tgConfigured = Boolean(APP_CONFIG.tgBotUrl);
  return (
    <main className="max-w-[880px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-14 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+3.5rem)] xl:pb-16">
      <p className="text-[12px] font-mono tracking-[0.080em] uppercase text-muted">
        UNNAMED — {locale === 'zh' ? '文档' : 'Docs'} · v0.2
      </p>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {locale === 'zh' ? '价格公开，持仓无名。' : 'Prices are public. Positions are not.'}
      </h1>
      <p className="mt-4 text-sm md:text-base text-muted leading-relaxed">
        {locale === 'zh'
          ? 'BSC 隐私交易应用：任何 BSC 代币可隐私买卖，发合约地址自动路由。本文档说明机制、隐私边界与风险——不多说一句。'
          : 'A BSC privacy trading app: any BSC token, traded privately — paste a contract address, routing is automatic. This document states the mechanism, the privacy boundary, and the risks — nothing more.'}
      </p>
      {NET.isTestnet && (
        <div
          className="mt-6 border border-line px-4 py-3 text-xs md:text-sm font-mono leading-relaxed"
          style={{ backgroundColor: 'var(--bg-surface)' }}
          role="alert"
        >
          {locale === 'zh'
            ? `当前状态：BSC 主网（链 56）。TG Bot 链接${tgConfigured ? '已配置' : '尚未配置'}；隐私池地址${APP_CONFIG.flapPoolAddress ? '已配置' : '未配置'}。`
            : `Current status: BSC mainnet (chain 56). TG bot link ${tgConfigured ? 'configured' : 'not configured yet'}; privacy pool address ${APP_CONFIG.flapPoolAddress ? 'configured' : 'not configured'}.`}
        </div>
      )}
      <div className="mt-10 flex flex-col gap-10 md:gap-12">
        {sections.map((sec) => (
          <section key={sec.num} className="border-t border-line pt-6">
            <div className="flex items-baseline gap-3">
              <span className="text-[12px] font-mono tracking-widest text-muted">{sec.num}</span>
              <h2 className="text-lg md:text-2xl font-semibold tracking-[-0.01em]">{sec.title}</h2>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {sec.body.map((p, i) => (
                <p key={i} className="text-sm md:text-[16px] leading-relaxed text-ink/90">
                  {p}
                </p>
              ))}
              {sec.bullets && (
                <ul className="flex flex-col gap-2">
                  {sec.bullets.map((b, i) => (
                    <li
                      key={i}
                      className="text-sm md:text-[16px] leading-relaxed text-ink/90 pl-4 relative"
                    >
                      <span className="absolute left-0 top-0 text-muted">—</span>
                      {b}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        ))}
      </div>
      <p className="mt-14 border-t border-line pt-6 text-[12px] font-mono tracking-[0.060em] uppercase text-muted">
        UNNAMED · No holder list. No wallet to follow.
      </p>
    </main>
  );
};
