# UNNAMED — Frontend

**Prices are public. Positions are not.**

Live app: https://unnamed.meme · Telegram bot: https://t.me/unnamedbsc_bot · X: https://x.com/UNNAMED__BSC

UNNAMED is a privacy trading app on BNB Smart Chain. Deposit BNB into the
shielded pool, buy and sell any BSC token (PancakeSwap main channel, flap
curve tokens and multi-hop pairs supported), and withdraw to any address.
Holdings and PnL stay unnamed; prices, reserves and single-trade amounts are
public on-chain. This repository is the web frontend: self-custodial, with
zero-knowledge proofs generated locally in the browser (snarkjs + the circuit
artifacts in `public/circuits/`).

> Your notes are your balance. Keep the encrypted backup from the deposit
> page offline — if the credential is lost, the funds cannot be recovered.

## Run locally

```bash
npm install
npm run dev        # Vite dev server
npm run build      # typecheck + production build into dist/
npm run typecheck
```

Configuration is via `VITE_*` environment variables (see
`src/adapters/config.ts`); every value has a production default baked in, so
the app runs with no `.env` file at all. `_worker.js` + `_routes.json` are the
Cloudflare Pages worker that proxies `/relay-api/*` and `/crosschain/*`; the
cross-chain API key, when used, is a server-side secret and never reaches the
browser.

## Contracts (BSC mainnet)

| Contract | Address |
| --- | --- |
| ShieldRouter (privacy pool) | `0x26C032BDa064b5a96b21bd3dB29266119adFB253` |
| Privacy launch curve | `0x790AC79eEAC20Ba796f5D660261F895E47565a82` |
| Flap privacy presale | `0x9B4836747C6ce8d094517561675BAbB2690a452f` |
| UNN token | `0x3bd96570693f73d3e19a14a42f1a0763d6787777` |

Fees: deposits and withdrawals are free; buys/sells cost 1% in total.

## Layout

- `src/` — React + TypeScript app (trade, deposit, privacy launch, docs)
- `src/adapters/` — chain, pool, prover, note vault, cross-chain adapters
- `public/circuits/` — Groth16 proving artifacts (wasm + zkey, gzip + raw)
- `scripts/` — packaging / circuit compression helpers
- `_worker.js`, `functions/` — Pages proxy for relay and cross-chain routes

## License

MIT — see [LICENSE](LICENSE).

---

# UNNAMED — 前端

**价格公开，持仓无名。**

线上应用：https://unnamed.meme · Telegram 机器人：https://t.me/unnamedbsc_bot · X：https://x.com/UNNAMED__BSC

UNNAMED 是 BSC 上的隐私交易应用。把 BNB 存入隐私池，即可买卖 BSC 上任何
代币（PancakeSwap 主通道，支持 flap 曲线币与多跳交易对），并提现到任意
地址。持仓与盈亏无名；价格、储备与单笔金额在链上公开。本仓库是网页前端：
自托管，零知识证明在浏览器本地生成（snarkjs + `public/circuits/` 里的
电路文件）。

> 票据就是余额。请把存款页的加密备份离线保管——凭证丢失，资金无法找回。

## 本地运行

```bash
npm install
npm run dev        # Vite 开发服务器
npm run build      # 类型检查 + 生产构建到 dist/
npm run typecheck
```

配置走 `VITE_*` 环境变量（见 `src/adapters/config.ts`），每个值都有内置的
生产默认值，不写 `.env` 也能直接跑。`_worker.js` + `_routes.json` 是
Cloudflare Pages 的代理层，转发 `/relay-api/*` 与 `/crosschain/*`；跨链
API 密钥如有使用，只存在服务端，不进浏览器。

## 合约（BSC 主网）

| 合约 | 地址 |
| --- | --- |
| ShieldRouter（隐私池） | `0x26C032BDa064b5a96b21bd3dB29266119adFB253` |
| 隐私发射曲线 | `0x790AC79eEAC20Ba796f5D660261F895E47565a82` |
| flap 隐私认购 | `0x9B4836747C6ce8d094517561675BAbB2690a452f` |
| UNN 代币 | `0x3bd96570693f73d3e19a14a42f1a0763d6787777` |

费率：存取免费；买卖总共 1%。

## 目录

- `src/` — React + TypeScript 应用（交易、存款、隐私发射、文档）
- `src/adapters/` — 链、隐私池、证明器、票据库、跨链适配层
- `public/circuits/` — Groth16 证明文件（wasm + zkey，gzip 与原始各一份）
- `scripts/` — 打包 / 电路压缩脚本
- `_worker.js`、`functions/` — relay 与跨链路由的 Pages 代理

## 许可

MIT — 见 [LICENSE](LICENSE)。

## Update 2026-12-28

Synced with unnamed.meme mainnet: X Layer pool switching, PQ-signed launch toggle + verify tab, AI agent doc (`public/ai.md`, authorized agent-wallet mode), deep-link prefill fix, Docs section 16 dual-mode sync.
