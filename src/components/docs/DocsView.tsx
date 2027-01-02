import React from 'react';
import { useI18n } from '@/i18n/useI18n';

interface Section {
  num: string;
  title: string;
  body: string[];
  bullets?: string[];
}

/**
 * Docs — mechanism documentation for the UNNAMED privacy trading app.
 * English is the primary text; Chinese mirrors it. BSC mainnet live
 * since 2026-12-20; privacy launch + cross-chain live 2026-12-23;
 * X Layer pool live 2026-12-26; shielded-transfer pool live
 * 2026-12-28; fixed-denomination pool + PQ transfer vault live
 * 2026-12-29. The ML-DSA smart-account deposit entry is not live yet.
 */
const EN: Section[] = [
  {
    num: '01',
    title: 'What UNNAMED is',
    body: [
      'UNNAMED is a privacy trading app on BNB Smart Chain. Prices are public. Positions are not.',
      'Deposit BNB into the privacy pool, buy and sell BSC tokens with no name on your position, sell, and withdraw to any address you choose. Trade on this site (self-custodial, proofs made locally) or in the Telegram bot (custodial). Both use the same on-chain pool contract, but accounts, notes and balances are separate by default — a balance in one entry does not automatically appear in the other.',
      'No holder list. No wallet to follow.',
    ],
  },
  {
    num: '02',
    title: 'Current status — read this first',
    body: [
      'UNNAMED runs on BSC mainnet (chain 56) and X Layer mainnet (chain 196), as two separate privacy pools. Switch chains in the top bar. Deposits are uncapped on both — deposit any amount of BNB or OKB.',
      'Also live on BSC, as separate contracts with separate notes: the shielded-transfer pool, the fixed-denomination pool (0.01 / 0.05 / 0.1 / 0.5 / 1 BNB) and the ML-DSA-65 post-quantum transfer vault (see §08 and §14). X Layer trading routes through Uniswap V3 / V2 / V4 (hookless pools), flap and multi-hop (see §15).',
      'The deposit page shows exactly which pool deposits use. Do not trust bot links sent privately.',
      'Start small and verify deposits and withdrawals work for you before moving larger amounts.',
    ],
  },
  {
    num: '03',
    title: 'Channels — not bound to one market',
    body: [
      'Any BSC token can be traded privately. Paste a contract address and routing is automatic — PancakeSwap V2/V3, flap and four curves, and multi-hop routes for non-BNB pairs (including stock-paired meme tokens) are all within coverage. UNNAMED is not tied to a single market or a single token list.',
      'Trading settles through the privacy pool against the market where the token lives. The market sees a trade; it does not see your wallet or your total position.',
    ],
  },
  {
    num: '04',
    title: 'How it works',
    body: [],
    bullets: [
      'Deposit: send BNB from your wallet into the privacy pool on the Deposit page. You receive private notes.',
      'Trade: on this site or in the Telegram bot, buy BSC tokens from that entry’s own shielded balance (website and TG balances are separate by default). A relayer submits the trade and pays gas, so your wallet never appears next to it.',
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
      'Unnamed: who holds what, the holder list (it does not exist), which trades belong to the same person, your total position.',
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
      'Trading fee: 1% per trade — 50% buys back and burns UNN, 10% goes to the relayer wallet, 20% is operations income, 20% goes to referral rewards. Invite friends to trade in the TG bot and you earn 20% of the protocol fees they pay; rewards accrue per trade and any amount can be claimed into your TG shielded balance, claim gas paid by the relayer wallet. The first 100 inviters claim with no holding required; from inviter #101, claiming requires holding at least 100,000 UNN in the privacy pool. Protocol income buckets are owner-withdrawable; user note liabilities are never touched.',
      'Deposits and withdrawals on the trading pool are free. Protocol income is not just the trade fee: trading 1% (above), cross-chain transfers 1% each way (§13), shielded-transfer pool transfers 0.1% of the gross amount, and fixed-denomination pool withdrawals 0.1% (§08) — the last two also carry a separate relayer fee that covers submission gas. Relayer gas on trades is paid by the relayer and covered from the relayer share of protocol revenue.',
    ],
  },
  {
    num: '08',
    title: 'Withdrawal to any address — and the separate transfer pools',
    body: [
      'Withdrawals are free and can go to any address. Withdrawing to a fresh address is more private, but the withdrawal amount, time and recipient address are still public on-chain. You pick the recipient address at withdrawal time; the default is your connected wallet.',
      'Inside the trading pool itself there are no user-to-user transfers, and token positions cannot be withdrawn as a public balance — they exist only as notes inside the protocol. The deposit and withdrawal edges remain public and attributable.',
      'Separate from the trading pool, the shielded-transfer pool is live on BSC (since 2026-12-28): deposit BNB, transfer inside the pool with sender and recipient relation hidden, and the recipient withdraws. Its notes never mix with trading-pool notes. Deposit and withdrawal address, amount and time are public; the transfer charges 0.1% of the gross amount (the public fee lets anyone infer the gross, so the amount is not fully hidden) plus a 0.00015 BNB relayer fee. The anonymity set is still small.',
      'Also separate, the fixed-denomination pool is live on BSC (since 2026-12-29): deposit exactly 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB and withdraw the whole credential to any address, hiding which deposit matches which withdrawal. Deposit and withdrawal address, denomination and time are public. Withdrawals charge 0.1% plus a relayer fee (default 0.0002 BNB, minimum 0.00012 BNB). Privacy grows with the number of unwithdrawn same-denomination deposits (total deposits minus total withdrawals); with few unwithdrawn deposits it is weak.',
    ],
  },
  {
    num: '09',
    title: 'Telegram entry and safety',
    body: [
      'Only use the bot link published on this site; it will never ask for your seed phrase, and neither will we.',
      'Custody differs by entry and the privacy promise differs with it. This site is self-custodial: note secrets stay on your device and proofs are made locally. The Telegram bot is custodial: the server operates your account and knows which account holds what, even though positions are not public on-chain. Do not treat the two as the same promise. Balances are also separate by default: depositing on the website does not fund your TG account, and a TG balance does not show on the website. The one exception is explicit: exporting your TG credential with /export and importing it on this site copies the same notes to the website — after that the same notes exist in both places and whoever spends first wins, so never share that credential.',
      'On this site, your notes are your balance. They live encrypted in your browser on the deposit side, protected by passkey or password, with an encrypted backup file. Lose the notes and the backup, and the funds are gone — no one, including the operator, can recover them.',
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
  {
    num: '12',
    title: 'Privacy launch',
    body: [
      'New tokens can launch with unnamed buyers, two ways. Privacy Curve: create a token on our own curve (graduation tier 4 or 8 BNB, chosen by the creator); buyers can buy and sell from privacy notes, or publicly with a wallet under a clear warning. Flap Presale: subscribe from privacy notes (minimum 0.01 BNB); when the presale fills, the token is created on flap and bought to graduation in one transaction, and your share arrives as privacy notes. Exiting a flap presale before it fills costs 1%.',
      'Fees do not stack: a privacy-pool trade costs 1% in total on the curve (creator 0.3%, protocol 0.7%), and any creator-set buy/sell tax is separate. Creating, depositing and withdrawing are free. The creator is not unnamed: creation is wallet-signed and the creator address is public. Flap presale privacy covers BNB-paired tokens; other pair assets are public-subscription only for now.',
    ],
  },
  {
    num: '13',
    title: 'Cross-chain',
    body: [
      'BNB can move between BSC and Ethereum, Base, X Layer, Robinhood Chain and Solana through Relay, at 1% per transfer each way, separate from the 1% trade fee. Cross-chain privacy is weaker: the bridge sees the order and amount and timing can be linked across chains. Holdings are hidden only after funds enter the privacy pool. Other-chain buying inside the Telegram bot is custodial and is not privacy trading — the server knows those positions.',
    ],
  },
  {
    num: '14',
    title: 'Post-quantum transfer vault — live on BSC',
    body: [
      'The post-quantum (PQ) transfer vault is live on BSC mainnet (since 2026-12-29, contract 0x6539cE9c80fc83AC0fbdE4b18D255C59F68faEC3, entry on the Deposit page): deposit BNB credited to an ML-DSA-65 key, and transferring out requires an ML-DSA-65 signature binding recipient, amount, nonce and expiry. That signature layer is post-quantum. Amounts and addresses are public — this is authorization hardening, not privacy.',
      'BSC’s Hooke ML-DSA-65 precompile (0x71, BEP-736) is not active on mainnet yet (expected mid-to-late January 2027), so the vault currently verifies signatures in software and switches to the precompile once Hooke activates. A separate ML-DSA-65 signed smart-account entry for depositing into the privacy pool is prepared but not live. On X Layer the ML-DSA-65 signature precompile is already live on mainnet, but our quantum-safe account entry there is phase 2 and not open yet. Scope, plainly: post-quantum covers the signature layer only — the Groth16 privacy proofs are not post-quantum, and neither chain is fully quantum-resistant.',
    ],
  },
  {
    num: '15',
    title: 'X Layer pool',
    body: [
      'The X Layer pool (chain 196, live since 2026-12-26) is a separate privacy pool: deposit OKB, trade X Layer tokens through channel 1 Uniswap V3, channel 2 Uniswap V2, channel 5 Uniswap V4 (hookless pools only — hook pools are not supported), channel 7 flap, or channel 8 multi-hop routing, and withdraw to any address. ShieldRouter 0x26C032BDa064b5a96b21bd3dB29266119adFB253 — the same contract address as BSC, on a different chain. Notes, balances and anonymity sets never mix across chains; the site keeps credentials separated by chainId.',
      'Fees on X Layer: deposits and withdrawals free; trading 1% on the OKB side, split 90% deploy wallet / 10% relayer / 0% burn. Routing picks the best available channel automatically; a token still needs a route on one of those channels. Privacy launch is BSC-only for now and is not on X Layer yet.',
      'Cold start, stated plainly: the X Layer anonymity set begins at zero and is still small, so early deposits and trades are easier to single out than on BSC. Start small. The X Layer relayer is not live yet, so trades and withdrawals are submitted from your own wallet for now — your wallet address is public next to the trade (amounts were always public; positions stay unnamed).',
    ],
  },
  {
    num: '16',
    title: 'For AI agents and bots — API / MCP-style integration',
    body: [
      'Two modes. Default (no authorization): the user sends a contract address, the agent quotes through the protocol, returns a quote card with a deep link, and the user confirms and trades inside UNNAMED. The agent holds no keys, signs nothing, and never sees the position. Authorized agent-wallet mode (opt-in only): the agent creates a fresh dedicated wallet, the user funds only that wallet and records chains, per-trade/daily limits, scope, max slippage, a withdrawal allowlist and expiry/revocation — then the agent may deposit, buy, sell and withdraw directly inside those limits, reporting every tx hash. A contract address or quote request alone is never trading authorization, and the user’s main wallet is never used. This mode is custodial by the agent operator: whoever controls that wallet key and the note secrets controls the funds.',
      'Simple flow, authorized mode: 1) agent creates a dedicated address; 2) user funds it with only what the agent may trade; 3) user sends a contract address and amount; 4) agent quotes first (route, 1% fee, min-out, ~15s expiry), persists note secrets before broadcast, keeps a gas reserve, then trades through the privacy pool; 5) sells settle back into pool notes, withdrawals go only to the allowlisted address. Verified on BSC mainnet 2026-12-27: 0.05 BNB funded → 0.045 BNB deposited → 634,796 UNN bought → full position sold → withdrawn, final wallet balance 0.046546 BNB, nothing lost.',
      'Read-only API, no key required (set a browser-like User-Agent or Cloudflare returns 403/1010). BSC: https://relay.unnamed.meme/v1 — X Layer: https://relay.unnamed.meme/xlayer/v1. Endpoints: /health, /config, /quote?token=&side=&amountInWei=&slippageBps=, /pool/stats. Quotes return the best route (Pancake / flap / multi-hop on BSC; Uniswap V3 (ch1) / V2 (ch2) / V4 hookless (ch5) / flap (ch7) / multi-hop (ch8) on X Layer), the 1% fee split, min-out and expiry — re-quote if expired, reject the zero address and wrapped-native agent-side, and surface NO_ROUTE plainly instead of inventing a price.',
      'Execution links (default mode): self-custodial web https://unnamed.meme/#/trade?action=buy&token=<token>&amount=<amount>&chain=bsc&ref=<your-id> (chain=xlayer for X Layer; token, amount, side, chain and ref prefill and it never auto-trades) and custodial TG https://t.me/unnamedbsc_bot?start=buy_<token>. In the official bot a bare contract address already returns a quote card.',
      'Full agent document — MCP-style tool definitions (unnamed_quote, unnamed_deep_link, unnamed_pool_stats, unnamed_config), bot flow, authorized-wallet rules, Node example and a system-prompt snippet: https://unnamed.meme/ai.md. Hard rules: never custody the user’s main-wallet keys or credentials; no auto-execution without recorded authorization; inside authorization, limits are enforced in code, note secrets are persisted before broadcast and never enter chat/logs, “stop” halts immediately; no hidden-amount or absolute-anonymity promises — size and time are public, positions and identity linkage are not.',
    ],
  },
];

const ZH: Section[] = [
  {
    num: '01',
    title: 'UNNAMED 是什么',
    body: [
      'UNNAMED 是 BNB Smart Chain 上的隐私交易应用。价格公开，持仓无名。',
      '把 BNB 存进隐私池，隐私买卖 BSC 代币，持仓不带名字；卖出后提现到任意地址。两种方式都能交易：直接在本站隐私交易页存入、买卖、提现，或用 TG Bot。两边用的是同一个链上池合约，但账户、票据和余额默认分开——一个入口的余额不会自动出现在另一个入口。',
      '没有持有人名单，没有可跟的钱包。',
    ],
  },
  {
    num: '02',
    title: '当前状态——先读这一节',
    body: [
      'UNNAMED 运行在 BSC 主网（链 56）和 X Layer 主网（链 196），是两个分开的隐私池，顶栏切链。两边存款都不限额，BNB / OKB 存多少都行。',
      'BSC 上另有三个独立合约、票据互不混用的产品已上线：屏蔽转账池、固定面额池（0.01 / 0.05 / 0.1 / 0.5 / 1 BNB）和 ML-DSA-65 抗量子转账金库（见 §08、§14）。X Layer 交易走 Uniswap V3 / V2 / V4（无 hook 池）、flap 和多跳路由（见 §15）。',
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
      '交易：在本站或 TG Bot 里用该入口自己的隐私余额买 BSC 代币（网站与 TG 余额默认分开）。中继替你提交交易并垫付 gas，你的钱包不会出现在交易旁边。',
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
      '无名：谁持有多少、持有人名单（不存在）、哪些交易属于同一个人、你的总仓位。',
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
      '交易费：每笔 1%——50% 回购并销毁 UNN，10% 进中继钱包，20% 运营收入，20% 邀请返佣。邀请好友在 TG Bot 交易，你拿好友所付协议手续费的 20%；返佣逐笔记账，任意金额可提现进 TG 隐私余额，提现手续费由中继钱包出。前 100 名邀请人无门槛领取；第 101 名起，领取需先在隐私池持有至少 100,000 UNN。协议收入桶 owner 可提取，用户票据负债不受影响。',
      '隐私交易池存款与提现免费。协议收入不止交易费一项：买卖 1%（上）、跨链每程 1%（§13）、屏蔽转账池池内转账收总额的 0.1%、固定面额池提现收 0.1%（§08）——后两项另收一笔中继费覆盖提交 gas。交易的中继 gas 由中继垫付，从协议收入的中继份额覆盖。',
    ],
  },
  {
    num: '08',
    title: '提现到任意地址——与独立转账池',
    body: [
      '提现免费，可提到任意地址。提到一个新地址更隐私；但提现金额、时间和收款地址仍在链上公开。收款地址在提现时填写，默认是当前连接的钱包。',
      '隐私交易池本身没有用户间转账，代币仓位也不能提现成公开余额——它们只以票据形式存在于协议内。存取款边缘保持公开、可归属。',
      '与交易池分开的屏蔽转账池已在 BSC 上线（2026-12-28）：存入 BNB，在池内转账时藏住付款方与收款方的关联，收款人再提现。它的票据与交易池票据互不混用。存入和提现的地址、金额、时间公开；池内转账收总额的 0.1%（这笔公开费率能让人反推总额，所以金额不是完全隐藏），另加 0.00015 BNB 中继费。匿名集现在还小。',
      '同样独立的固定面额池已在 BSC 上线（2026-12-29）：只能存固定五档 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB，整张凭证一次提到任意地址，藏的是哪笔存款对应哪笔提现。存入和提现的地址、面额、时间公开。提现收 0.1%，另加中继费（默认 0.0002 BNB，最低 0.00012 BNB）。同面额还没提现的存款越多隐私越强（总存款减总提现）；未提现的少时隐私很弱。',
    ],
  },
  {
    num: '09',
    title: 'Telegram 入口与安全',
    body: [
      '本站与 TG Bot 都能交易。只用本站公布的 Bot 链接；它永远不会向你要助记词，我们也不会。',
      '两个入口的托管方式不同，隐私承诺也不同。本站是自托管：票据秘密只在本机，证明在本机生成。TG Bot 是托管：服务器替你操作账户、知道哪个账户持有多少，只是持仓不在链上公开。不要把两者当成同一个承诺。余额默认也分开：在网站存款不会给 TG 账户充值，TG 余额也不会自动出现在网站上。唯一例外是显式操作：在 TG 里用 /export 导出凭证、再导入本站，同一批票据会被复制到网站——之后两边都有同一批票据，谁先花谁得，凭证绝不能发给任何人。',
      '在本站，票据就是你的余额。存款侧票据加密存在浏览器里，由 Passkey 或口令保护，另有加密备份文件。票据和备份都丢了，资金即消失——任何人（包括运营方）都找不回。',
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
  {
    num: '12',
    title: '隐私发射',
    body: [
      '新币可以让买家无名地参与发射，两条路。隐私曲线：在自有曲线上创建代币（毕业档位 4 或 8 BNB，创建者选）；买家可用隐私票据买卖，也可公开用钱包直买（页面有明确警告）。flap 认购：用隐私票据认购（最低 0.01 BNB）；认满后一笔交易在 flap 创建代币并买到毕业，你的份额以隐私票据到账。认满前退出 flap 认购扣 1%。',
      '费用不叠加：隐私池在曲线上买卖总共 1%（创建者 0.3%、协议 0.7%），创建者自设的买卖税另算。创建、存款、提现免费。创建者不是无名的：创建由钱包签名，创建地址公开。flap 认购的隐私路径只覆盖 BNB 配对代币；其它配对资产目前只有公开认购。',
    ],
  },
  {
    num: '13',
    title: '跨链',
    body: [
      'BNB 可经 Relay 在 BSC 与以太坊、Base、X Layer、Robinhood Chain、Solana 之间跨链，每程 1%，与买卖 1% 分开算。跨链隐私弱一档：桥看得到订单，金额和时间可跨链对上；资金进入隐私池之后持仓才隐藏。TG Bot 里的其它链代买是托管、不是隐私交易——服务器知道那些持仓。',
    ],
  },
  {
    num: '14',
    title: '抗量子转账金库——BSC 已上线',
    body: [
      '抗量子（PQ）转账金库已在 BSC 主网上线（2026-12-29，合约 0x6539cE9c80fc83AC0fbdE4b18D255C59F68faEC3，入口在存款页）：存入的 BNB 记在一把 ML-DSA-65 钥匙名下，转出必须有 ML-DSA-65 签名，签名绑定收款地址、金额、nonce 和过期时间。抗量子的是这一签名层。金额和地址公开——这是授权加固，不是隐私。',
      'BSC 的 Hooke ML-DSA-65 预编译（0x71，BEP-736）尚未在主网激活（预计 2027 年 1 月中下旬），所以金库目前用软件验签，Hooke 激活后自动切到预编译。另一个用 ML-DSA-65 签名的智能账户存入隐私池入口已备好但未上线。X Layer 主网的 ML-DSA-65 签名预编译已经可用，但我们的抗量子账户入口是二期、还没开放。口径说清：抗量子只覆盖签名层——Groth16 隐私证明不是抗量子的，两条链也都不是整链抗量子。',
    ],
  },
  {
    num: '15',
    title: 'X Layer 池',
    body: [
      'X Layer 池（链 196，2026-12-26 上线）是独立的隐私池：存 OKB，经通道 1 Uniswap V3、通道 2 Uniswap V2、通道 5 Uniswap V4（只支持无 hook 池，带 hook 的池不支持）、通道 7 flap 或通道 8 多跳路由买卖 X Layer 代币，提现到任意地址。ShieldRouter 0x26C032BDa064b5a96b21bd3dB29266119adFB253——与 BSC 同一个合约地址、不同链。两条链的票据、余额、匿名集互不混用，网站按 chainId 隔离凭证。',
      'X Layer 费用：存款提现免费；买卖收 OKB 侧 1%，拆分 90% 部署钱包 / 10% 中继 / 0% 销毁。路由自动选最优通道；代币仍需在上述任一通道有路由才买得了。隐私发射目前是 BSC 专属，还没上 X Layer。',
      '冷启动明说：X Layer 匿名集从零开始、现在还很小，早期的存款和交易比 BSC 更容易被单独认出，先小额。X Layer 中继还没上线，买卖和提现暂时用你自己的钱包提交——钱包地址会公开出现在交易旁边（金额本来就公开；持仓仍然无名）。',
    ],
  },
  {
    num: '16',
    title: '给 AI 工具和 Bot——API / MCP 风格接入',
    body: [
      '两种模式。默认模式（无授权）：用户发合约地址，工具走协议报价，返回报价卡加深链，用户在 UNNAMED 里确认成交；工具不碰私钥、不签名、看不到持仓。授权钱包模式（用户明确 opt-in 才有）：agent 先创建一个专用新钱包，用户只往这个钱包转它能交易的钱，并记录链、单笔/每日限额、买卖范围、最大滑点、提现白名单地址和到期/撤销条件——之后 agent 可以在限额内直接存入、买入、卖出、提现，每笔报 tx。只发合约地址或只要报价，不等于交易授权；永不用用户主钱包。这个模式是 agent 运营方托管：谁控制这个钱包的钥匙和票据秘密，谁就控制资金，明说不装自托管。',
      '授权模式简单流程：1）agent 创建专用地址；2）用户把要交易的钱转过去；3）用户发合约地址和金额；4）agent 先报价（路由、1% 费、最小到账、约 15 秒有效期），票据秘密广播前先落盘、留好 gas，再走隐私池成交；5）卖出回到池内票据，提现只到白名单地址。BSC 主网已实测闭环（2026-12-27）：转入 0.05 BNB → 存池 0.045 BNB → 买入 634,796 UNN → 全部卖出 → 提现，钱包最后剩 0.046546 BNB，无丢失。',
      '只读 API，免 key（必须带浏览器式 User-Agent，否则 Cloudflare 返回 403/1010）。BSC：https://relay.unnamed.meme/v1；X Layer：https://relay.unnamed.meme/xlayer/v1。接口：/health、/config、/quote?token=&side=&amountInWei=&slippageBps=、/pool/stats。报价返回最优路由（BSC 走 Pancake / flap / 多跳；X Layer 走 Uniswap V3（ch1）/ V2（ch2）/ V4 无 hook（ch5）/ flap（ch7）/ 多跳（ch8））、1% 费拆分、最小到账和有效期——过期重新报价，零地址和包装原生币在 agent 侧拒绝，查不到路由就直说 NO_ROUTE，不编价格。',
      '成交深链（默认模式）：自托管网站 https://unnamed.meme/#/trade?action=buy&token=<合约>&amount=<金额>&chain=bsc&ref=<你的标识>（X Layer 用 chain=xlayer；token、金额、方向、链和 ref 都会预填、绝不自动成交）；托管 TG https://t.me/unnamedbsc_bot?start=buy_<合约>。官方 bot 里直接发合约地址就会出报价卡。',
      '完整 AI 文档——MCP 风格工具定义（unnamed_quote、unnamed_deep_link、unnamed_pool_stats、unnamed_config）、bot 流程、授权钱包规则、Node 示例和系统提示词片段：https://unnamed.meme/ai.md。硬规则：永不托管用户主钱包私钥和凭证；没有记录在案的授权不自动成交；有授权时限额必须代码强制、票据秘密广播前落盘且永不进聊天/日志、说“停”立即停；不承诺隐藏金额或绝对匿名——金额和时间公开，持仓和身份关联无名。',
    ],
  },
];

export const DocsView: React.FC = () => {
  const { locale } = useI18n();
  const sections = locale === 'zh' ? ZH : EN;
  return (
    <main className="max-w-[880px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-14 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+3.5rem)] xl:pb-16">
      <p className="text-[12px] font-mono tracking-[0.080em] uppercase text-muted">
        UNNAMED — {locale === 'zh' ? '文档' : 'Docs'} · v0.5 · 2026-12-31
      </p>
      <h1 className="mt-3 text-3xl md:text-5xl font-bold tracking-[-0.02em] leading-tight">
        {locale === 'zh' ? '价格公开，持仓无名。' : 'Prices are public. Positions are not.'}
      </h1>
      <p className="mt-4 text-sm md:text-base text-muted leading-relaxed">
        {locale === 'zh'
          ? 'BSC 与 X Layer 隐私交易应用：发合约地址自动路由，另有屏蔽转账、固定面额与抗量子转账金库。本文档说明机制、隐私边界与风险——不多说一句。'
          : 'A privacy trading app on BSC and X Layer: paste a contract address, routing is automatic — plus shielded transfers, fixed denominations and a post-quantum transfer vault. This document states the mechanism, the privacy boundary, and the risks — nothing more.'}
      </p>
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
