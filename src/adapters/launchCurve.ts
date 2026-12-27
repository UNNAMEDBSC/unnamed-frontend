/**
 * Privacy Curve (own launchpad) adapter -- public #/launch page.
 *
 * Dual graduation tiers: the creator picks 4 BNB or 8 BNB at
 * creation (default 8 in the UI); the choice rides in extraData as
 * baseTarget (wei) and is bound into the CREATE2 salt on-chain.
 *
 * Unnamed trades reuse the existing ShieldRouter pool / local proving
 * / relayer submission (shieldTrade) with a forced CURVE_CHANNEL
 * quote built from the curve's own quoteBuy/quoteSell, so the public
 * quote API can never reroute a curve coin to Pancake/flap
 * pre-graduation. Creation is wallet-signed createToken, so the
 * creating wallet is the tx sender and is visible on-chain -- the UI
 * says so plainly. Creator fee claim address = the connected wallet,
 * bound at creation.
 */

export const CURVE_ADDRESS = '0x790AC79eEAC20Ba796f5D660261F895E47565a82'; // 双档 4/8 + 分红白名单 v2 曲线, deployed 2026-12-23
export const CURVE_CHANNEL = 10;
export const CURVE_DEPLOY_BLOCK = 141033327;

/** Graduation tiers offered at creation, in BNB. Default is 8. */
export const GRADUATION_TIERS_BNB = [4, 8] as const;
export type GraduationTierBnb = (typeof GRADUATION_TIERS_BNB)[number];

import {
  AbiCoder,
  BrowserProvider,
  Contract,
  FetchRequest,
  JsonRpcProvider,
  ZeroAddress,
  getAddress,
  keccak256,
  parseEther,
  toUtf8Bytes,
} from 'ethers';
import type { Eip1193Provider } from '@/types/protocol';
import { DEFAULT_POOL_CHAIN_ID, getRuntimeConfig, type ProtocolRuntimeConfig } from '@/adapters/config';
import { getProvider } from '@/adapters/chain';
import type { ShieldQuote } from '@/adapters/shieldRouter';
import { ownerId, randomField } from '@/lib/poseidon2';
import { saveCreatorSecret } from '@/adapters/notes';

const PANCAKE_V2_ROUTER = '0x10ED43C718714eb63d5aA57B78B54704E256024E';
const WBNB = '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c';

export const CURVE_ABI = [
  'function launchedCount() view returns (uint256)',
  'function launchedTokens(uint256) view returns (address)',
  'function tierLowTarget() view returns (uint256)',
  'function tierHighTarget() view returns (uint256)',
  'function getCurve(address token) view returns (tuple(bool exists,address baseAsset,uint256 target,bool graduated,uint256 raised,uint256 sold,uint256 creatorOwnerId,uint256 creatorFeeBlinding,address creator,uint256 creatorFeesClaimed,uint256 creatorFeesPending,address pair,uint256 creatorRebatePending,uint256 creatorRebateFunded,address vault,uint16 buyTaxBps,uint16 sellTaxBps,uint16 allocDividendBps,uint16 allocBuybackBps,uint16 allocMarketingBps,uint16 allocLiquidityBps,address dividendAsset,uint256 dividendMinHold,address marketingWallet))',
  'function quoteBuy(address token,uint256 bnbInNet) view returns (uint256)',
  'function quoteSell(address token,uint256 tokensIn) view returns (uint256)',
  'function maxCurveNetIn(address token) view returns (uint256)',
  'function spotPrice(address token) view returns (uint256)',
  'function progressBps(address token) view returns (uint256)',
  'function creatorOf(address token) view returns (address)',
  'function creatorTokens(address creator) view returns (address[])',
  'function creatorClaimable(address token) view returns (uint256 baseAmount,uint256 rebateBnbAmount)',
  'function mechanismHashOf(uint16,uint16,uint16,uint16,uint16,uint16,address,uint256,address) pure returns (bytes32)',
  'function predictToken(string,string,bytes32,uint256,uint256,address,uint256,bytes32,address,string,string) view returns (address)',
  'function createToken(bytes extraData) returns (address)',
  'function publicBuy(address token,uint256 minOut) payable returns (uint256)',
  'function publicSell(address token,uint256 amountIn,uint256 minOut) returns (uint256)',
  'function claimCreatorFees(address token) returns (uint256)',
  'event Launched(address indexed token,string name,string symbol,address baseAsset,uint256 target,string imageURI,string metadataURI,uint16 buyTaxBps,uint16 sellTaxBps,uint16 allocDividendBps,uint16 allocBuybackBps,uint16 allocMarketingBps,uint16 allocLiquidityBps,address dividendAsset,uint256 dividendMinHold,address marketingWallet,address vault,address creator)',
  'event CurveBuy(address indexed token,uint256 curveIn,uint256 tokensOut,uint256 raised,uint256 excessBase,uint256 sold,uint256 reserveBase,uint256 reserveToken,uint256 spotPriceX18,uint256 progressBps,address indexed trader)',
  'event CurveSell(address indexed token,uint256 tokensIn,uint256 grossBaseOut,uint256 bnbOut,uint256 raised,uint256 sold,uint256 reserveBase,uint256 reserveToken,uint256 spotPriceX18,uint256 progressBps,address indexed trader)',
] as const;

const PAIR_ABI = [
  'function token0() view returns (address)',
  'event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)',
] as const;

export interface LaunchCandle {
  /** bucket start, unix seconds */
  time: number;
  /** market cap in BNB (spot price x 1e9 supply) */
  open: number;
  high: number;
  low: number;
  close: number;
  volumeBnb: number;
  trades: number;
}

interface TradePoint {
  blockNumber: number;
  logIndex: number;
  mcapBnb: number;
  volumeBnb: number;
}

/**
 * K-line candles straight from chain events: CurveBuy/CurveSell
 * carry the post-trade spotPriceX18, so mcap = spot x 1e9. After
 * graduation, Pancake pair Swap amounts give the outer price.
 * Log scan is chunked (5k blocks, halving on range limits) with
 * RPC rotation; block timestamps are fetched only for blocks that
 * actually traded. No indexer, no simulated points: a coin with
 * no trades returns [] and the UI shows the empty state.
 */
export async function fetchLaunchCandles(args: {
  token: string;
  pair?: string;
  graduated?: boolean;
  intervalSec: number;
  cfg?: ProtocolRuntimeConfig;
}): Promise<LaunchCandle[]> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const token = getAddress(args.token);
  const points = await withRpcRotation(cfg, async (curve, provider) => {
    const head = await provider.getBlockNumber();
    const CHUNK = 5000;
    const MAX_CHUNKS = 160; // ~800k blocks of history max
    const floor = Math.max(CURVE_DEPLOY_BLOCK, head - CHUNK * MAX_CHUNKS + 1);
    const ranges: Array<[number, number]> = [];
    for (let to = head; to >= floor; to -= CHUNK) {
      ranges.push([Math.max(floor, to - CHUNK + 1), to]);
    }
    const scan = async (
      contract: Contract,
      filter: unknown,
      a: number,
      b: number
    ): Promise<Array<{ blockNumber: number; index: number; args: Record<string, unknown> }>> => {
      try {
        return (await contract.queryFilter(filter as never, a, b)) as never;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (b > a && /limit|range|-32005|too many|403/i.test(msg)) {
          const mid = Math.floor((a + b) / 2);
          return [
            ...(await scan(contract, filter, a, mid)),
            ...(await scan(contract, filter, mid + 1, b)),
          ];
        }
        throw e;
      }
    };
    const pts: TradePoint[] = [];
    const pair =
      args.graduated && args.pair && args.pair !== ZeroAddress
        ? new Contract(getAddress(args.pair), PAIR_ABI as unknown as string[], provider)
        : null;
    const tokenIs0 = pair
      ? getAddress(String(await pair.token0())) === token
      : false;
    // newest ranges first, small parallel batches
    for (let i = 0; i < ranges.length; i += 6) {
      const batch = ranges.slice(i, i + 6);
      const results = await Promise.all(
        batch.map(async ([a, b]) => {
          const [buys, sells, swaps] = await Promise.all([
            scan(curve, curve.filters.CurveBuy(token), a, b),
            scan(curve, curve.filters.CurveSell(token), a, b),
            pair ? scan(pair, pair.filters.Swap(), a, b) : Promise.resolve([]),
          ]);
          return { buys, sells, swaps };
        })
      );
      for (const { buys, sells, swaps } of results) {
        for (const l of buys) {
          pts.push({
            blockNumber: l.blockNumber,
            logIndex: l.index,
            mcapBnb: Number(BigInt(l.args.spotPriceX18 as bigint)) / 1e9,
            volumeBnb: Number(BigInt(l.args.curveIn as bigint)) / 1e18,
          });
        }
        for (const l of sells) {
          pts.push({
            blockNumber: l.blockNumber,
            logIndex: l.index,
            mcapBnb: Number(BigInt(l.args.spotPriceX18 as bigint)) / 1e9,
            volumeBnb: Number(BigInt(l.args.grossBaseOut as bigint)) / 1e18,
          });
        }
        for (const l of swaps) {
          const a0In = BigInt(l.args.amount0In as bigint);
          const a1In = BigInt(l.args.amount1In as bigint);
          const a0Out = BigInt(l.args.amount0Out as bigint);
          const a1Out = BigInt(l.args.amount1Out as bigint);
          const tokenAmt = tokenIs0 ? a0In + a0Out : a1In + a1Out;
          const bnbAmt = tokenIs0 ? a1In + a1Out : a0In + a0Out;
          if (tokenAmt === 0n || bnbAmt === 0n) continue;
          pts.push({
            blockNumber: l.blockNumber,
            logIndex: l.index,
            mcapBnb: (Number(bnbAmt) / Number(tokenAmt)) * 1e9,
            volumeBnb: Number(bnbAmt) / 1e18,
          });
        }
      }
    }
    if (!pts.length) return [] as LaunchCandle[];
    pts.sort((x, y) => x.blockNumber - y.blockNumber || x.logIndex - y.logIndex);
    // timestamps only for traded blocks (capped)
    const blocks = [...new Set(pts.map((p) => p.blockNumber))].slice(-400);
    const ts = new Map<number, number>();
    for (let i = 0; i < blocks.length; i += 20) {
      const got = await Promise.all(
        blocks.slice(i, i + 20).map(async (n) => {
          const blk = await provider.getBlock(n).catch(() => null);
          return [n, blk ? Number(blk.timestamp) : 0] as const;
        })
      );
      for (const [n, t] of got) if (t) ts.set(n, t);
    }
    const interval = Math.max(60, args.intervalSec);
    const buckets = new Map<number, LaunchCandle>();
    let lastTs = 0;
    for (const p of pts) {
      const t = ts.get(p.blockNumber) ?? lastTs;
      if (!t) continue;
      lastTs = t;
      const bucket = Math.floor(t / interval) * interval;
      const c = buckets.get(bucket);
      if (!c) {
        buckets.set(bucket, {
          time: bucket,
          open: p.mcapBnb,
          high: p.mcapBnb,
          low: p.mcapBnb,
          close: p.mcapBnb,
          volumeBnb: p.volumeBnb,
          trades: 1,
        });
      } else {
        c.high = Math.max(c.high, p.mcapBnb);
        c.low = Math.min(c.low, p.mcapBnb);
        c.close = p.mcapBnb;
        c.volumeBnb += p.volumeBnb;
        c.trades += 1;
      }
    }
    // carry previous close as next open so candles connect
    const candles = [...buckets.values()].sort((a, b) => a.time - b.time);
    for (let i = 1; i < candles.length; i++) {
      candles[i].open = candles[i - 1].close;
      candles[i].high = Math.max(candles[i].high, candles[i].open);
      candles[i].low = Math.min(candles[i].low, candles[i].open);
    }
    return candles;
  });
  return points;
}

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
] as const;

const PANCAKE_ABI = [
  'function getAmountsOut(uint256,address[]) view returns (uint256[])',
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline)',
] as const;

export interface LaunchCoin {
  token: string;
  name: string;
  symbol: string;
  imageURI: string;
  metadataURI: string;
  creator: string;
  buyTaxBps: number;
  sellTaxBps: number;
  target: bigint;
  raised: bigint;
  sold: bigint;
  graduated: boolean;
  pair: string;
  progressBps: number;
  spotPriceX18: bigint;
  blockNumber: number;
}

function curveRead(cfg: ProtocolRuntimeConfig): Contract {
  return new Contract(CURVE_ADDRESS, CURVE_ABI as unknown as string[], getProvider(cfg));
}

async function signerOf(provider: Eip1193Provider) {
  const browser = new BrowserProvider(provider as never);
  return browser.getSigner();
}

/**
 * Extra public BSC mainnet read endpoints for the coin list only.
 * The configured dataseed nodes cap eth_getLogs ranges hard
 * (-32005 limit exceeded at 5000-block chunks), so list reads rotate
 * across several public nodes with backoff instead of dying on one.
 */
const EXTRA_BSC_RPCS = [
  // publicnode first: dataseed rejects eth_getLogs (-32005) even
  // at 200-block ranges, publicnode accepts them (verified live).
  'https://bsc-rpc.publicnode.com',
  'https://bsc-dataseed3.bnbchain.org',
  'https://bsc-dataseed4.bnbchain.org',
];

function listRpcUrls(cfg: ProtocolRuntimeConfig): string[] {
  const urls = [...(cfg.rpcUrls?.length ? cfg.rpcUrls : [cfg.rpcUrl])];
  if (cfg.chainId === 56) {
    for (const u of EXTRA_BSC_RPCS) if (!urls.includes(u)) urls.push(u);
  }
  return urls;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run a read against each RPC in turn (2 rounds, backoff between),
 * so one rate-limited public node never blanks the coin list.
 */
let preferredRpc = '';

async function withRpcRotation<T>(
  cfg: ProtocolRuntimeConfig,
  fn: (curve: Contract, provider: JsonRpcProvider) => Promise<T>
): Promise<T> {
  const all = listRpcUrls(cfg);
  // A node that just worked goes first: dataseed caps eth_getLogs
  // even at 200 blocks, re-trying it per chunk would stall the list.
  const urls = preferredRpc && all.includes(preferredRpc)
    ? [preferredRpc, ...all.filter((u) => u !== preferredRpc)]
    : all;
  let lastError: unknown = null;
  for (let round = 0; round < 2; round++) {
    for (const url of urls) {
      const req = new FetchRequest(url);
      req.timeout = 10_000;
      const provider = new JsonRpcProvider(req, cfg.chainId, { staticNetwork: true });
      const curve = new Contract(
        CURVE_ADDRESS,
        CURVE_ABI as unknown as string[],
        provider
      );
      try {
        const out = await fn(curve, provider);
        preferredRpc = url;
        return out;
      } catch (e) {
        lastError = e;
      } finally {
        provider.destroy();
      }
    }
    if (round === 0) await sleep(600);
  }
  throw lastError instanceof Error ? lastError : new Error('RPC 读取失败');
}

interface LaunchMeta {
  name: string;
  symbol: string;
  imageURI: string;
  metadataURI: string;
  blockNumber: number;
}

/**
 * Best-effort Launched-event metadata (image/metadata URI) in
 * <=200-block chunks with RPC rotation and halving on range-limit
 * errors. Bounded to the most recent window; a failure here only
 * loses the avatar, never the coin list or the buy entry.
 */
async function fetchLaunchMeta(
  cfg: ProtocolRuntimeConfig,
  head: number,
  want: number
): Promise<Map<string, LaunchMeta>> {
  const meta = new Map<string, LaunchMeta>();
  const CHUNK = 200;
  const MAX_CHUNKS = 80; // most recent ~16k blocks of metadata
  const floor = Math.max(CURVE_DEPLOY_BLOCK, head - CHUNK * MAX_CHUNKS + 1);
  // Newest first, stop as soon as every coin's metadata is found.
  for (let to = head; to >= floor && meta.size < want; to -= CHUNK) {
    const from = Math.max(floor, to - CHUNK + 1);
    try {
      const logs = await withRpcRotation(cfg, async (curve) => {
        const scan = async (a: number, b: number): Promise<unknown[]> => {
          try {
            return await curve.queryFilter(curve.filters.Launched(), a, b);
          } catch (e) {
            const msg = String((e as Error)?.message ?? e);
            if (b > a && /limit|range|-32005|too many/i.test(msg)) {
              const mid = Math.floor((a + b) / 2);
              return [...(await scan(a, mid)), ...(await scan(mid + 1, b))];
            }
            throw e;
          }
        };
        return scan(from, to);
      });
      for (const log of logs as Array<{ blockNumber: number }>) {
        const curve = curveRead(cfg);
        const ev = curve.interface.parseLog(log as never);
        if (!ev) continue;
        meta.set(getAddress(ev.args.token as string), {
          name: String(ev.args.name),
          symbol: String(ev.args.symbol),
          imageURI: String(ev.args.imageURI || ''),
          metadataURI: String(ev.args.metadataURI || ''),
          blockNumber: log.blockNumber,
        });
      }
    } catch {
      /* metadata is optional; keep scanning other chunks */
    }
  }
  return meta;
}

/**
 * Coin list straight from chain. launchedCount first: zero coins
 * returns the empty state without touching eth_getLogs at all.
 * Otherwise coins are enumerated via launchedTokens(i) + live curve
 * state (no log dependency), with Launched-event metadata merged
 * in best-effort. No indexer, no placeholder data.
 */
export async function fetchLaunchCoins(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<LaunchCoin[]> {
  const count = await withRpcRotation(cfg, async (curve) =>
    Number(await curve.launchedCount())
  );
  if (count === 0) return [];

  const { tokens, head } = await withRpcRotation(cfg, async (curve, provider) => {
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      list.push(getAddress(await curve.launchedTokens(i)));
    }
    return { tokens: list, head: await provider.getBlockNumber() };
  });

  const meta = await fetchLaunchMeta(cfg, head, count).catch(
    () => new Map<string, LaunchMeta>()
  );

  const coins: LaunchCoin[] = [];
  for (const token of tokens) {
    const m = meta.get(token);
    const coin = await withRpcRotation(cfg, async (curve, provider) => {
      const [state, spot, progress] = await Promise.all([
        curve.getCurve(token),
        curve.spotPrice(token).catch(() => 0n),
        curve.progressBps(token).catch(() => 0n),
      ]);
      let name = m?.name ?? '';
      let symbol = m?.symbol ?? '';
      if (!name || !symbol) {
        const erc = new Contract(token, ERC20_ABI as unknown as string[], provider);
        if (!name) name = String(await erc.name().catch(() => ''));
        if (!symbol) symbol = String(await erc.symbol().catch(() => ''));
      }
      return {
        token,
        name: name || token.slice(0, 10),
        symbol: symbol || '—',
        imageURI: m?.imageURI ?? '',
        metadataURI: m?.metadataURI ?? '',
        creator: getAddress(state.creator as string),
        buyTaxBps: Number(state.buyTaxBps),
        sellTaxBps: Number(state.sellTaxBps),
        target: BigInt(state.target),
        raised: BigInt(state.raised),
        sold: BigInt(state.sold),
        graduated: Boolean(state.graduated),
        pair: String(state.pair),
        progressBps: Number(progress),
        spotPriceX18: BigInt(spot),
        blockNumber: m?.blockNumber ?? 0,
      } satisfies LaunchCoin;
    });
    coins.push(coin);
  }
  return coins.reverse(); // newest first
}

export interface CreateCoinParams {
  /** Graduation tier chosen at creation: 4 or 8 BNB (UI default 8). */
  graduationTierBnb: GraduationTierBnb;
  name: string;
  symbol: string;
  description: string;
  imageURI: string;
  /** ipfs://<metadata CID> when avatar+description are pinned on IPFS; '' = data-URI description fallback. */
  metadataURI?: string;
  buyTaxBps: number;
  sellTaxBps: number;
  allocDividendBps: number;
  allocBuybackBps: number;
  allocMarketingBps: number;
  allocLiquidityBps: number;
  dividendAsset: string; // asset address; zero address = BNB
  dividendMinHold: bigint;
  marketingWallet: string; // '' = creator privacy note
}

/**
 * Wallet-signed free creation on the dual-tier curve; the sender
 * address is visible on-chain. The bound creator
 * claim address is the connected wallet. Creator secret is saved in
 * the encrypted note vault (requires it unlocked) before broadcast.
 */
export async function createCoin(args: {
  walletProvider: Eip1193Provider;
  account: string;
  params: CreateCoinParams;
  cfg?: ProtocolRuntimeConfig;
  /** ML-DSA-65 signed launch via PQLaunchAuthorizer (fail-closed pre-Hooke). */
  pq?: boolean;
}): Promise<{ txHash: string; token: string }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const p = args.params;
  const creator = getAddress(args.account);
  const creatorSecret = randomField();
  const creatorOwnerId = ownerId(creatorSecret);
  const feeBlinding = randomField();
  const salt = keccak256(
    toUtf8Bytes(`unnamed-launch-${creator}-${Date.now()}-${Math.random()}`)
  );
  const marketingWallet = p.marketingWallet ? getAddress(p.marketingWallet) : ZeroAddress;
  // Graduation tier -> extraData baseTarget (wei). The contract
  // requires exactly tierLowTarget (4 BNB) or tierHighTarget (8 BNB)
  // for a BNB-base launch and binds the choice into the salt.
  const baseTarget = parseEther(String(p.graduationTierBnb));
  const metadataURI =
    p.metadataURI ||
    (p.description
      ? 'data:application/json,' +
        encodeURIComponent(JSON.stringify({ description: p.description }))
      : '');
  const extraData = AbiCoder.defaultAbiCoder().encode(
    [
      'string', 'string', 'bytes32', 'uint256', 'uint256', 'address', 'uint256',
      'string', 'string', 'uint16', 'uint16', 'uint16', 'uint16', 'uint16',
      'uint16', 'address', 'uint256', 'address', 'address',
    ],
    [
      p.name, p.symbol, salt, creatorOwnerId, feeBlinding, ZeroAddress, baseTarget,
      p.imageURI.slice(0, 256), metadataURI.slice(0, 256),
      p.buyTaxBps, p.sellTaxBps, p.allocDividendBps, p.allocBuybackBps,
      p.allocMarketingBps, p.allocLiquidityBps, p.dividendAsset,
      p.dividendMinHold, marketingWallet, creator,
    ]
  );
  const read = curveRead(cfg);
  // Tier guard: refuse to broadcast if the wired curve does not offer
  // the chosen tier (e.g. CURVE_ADDRESS still pointing at a curve
  // without the 4/8 tiers). The contract enforces this too; checking
  // here turns an opaque on-chain revert into a plain message.
  const [tierLow, tierHigh] = await Promise.all([
    read.tierLowTarget().catch(() => 0n),
    read.tierHighTarget().catch(() => 0n),
  ]);
  if (BigInt(tierLow) !== baseTarget && BigInt(tierHigh) !== baseTarget) {
    throw new Error('所选毕业档位与曲线合约不一致，创建未发送。请刷新后重试。');
  }
  const mh: string = await read.mechanismHashOf(
    p.buyTaxBps, p.sellTaxBps, p.allocDividendBps, p.allocBuybackBps,
    p.allocMarketingBps, p.allocLiquidityBps, p.dividendAsset,
    p.dividendMinHold, marketingWallet
  );
  const token: string = await read.predictToken(
    p.name, p.symbol, salt, creatorOwnerId, feeBlinding, ZeroAddress, baseTarget, mh,
    creator, p.imageURI.slice(0, 256), metadataURI.slice(0, 256)
  );
  // Persist the creator secret BEFORE broadcast (vault must be unlocked).
  saveCreatorSecret(token, {
    ownerSecret: creatorSecret.toString(),
    ownerId: creatorOwnerId.toString(),
    creatorAddress: creator,
  });
  const signer = await signerOf(args.walletProvider);
  if (args.pq) {
    const { submitPqLaunch } = await import('@/adapters/pqLaunch');
    const res = await submitPqLaunch({ signer, extraData, cfg });
    return { txHash: res.txHash, token: getAddress(token) };
  }
  const curve = new Contract(CURVE_ADDRESS, CURVE_ABI as unknown as string[], signer);
  const tx = await curve.createToken(extraData);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('创建交易失败');
  return { txHash: tx.hash as string, token: getAddress(token) };
}

/**
 * Forced CURVE_CHANNEL quote for unnamed (privacy pool) trades.
 * Pre-graduation curve coins always quote on the new curve channel.
 * Buy: ShieldRouter takes 1% off the note amount, the net enters the
 * curve in full. quoteBuy covers the curve portion only; any excess
 * over graduation buys on Pancake in the same tx, so the estimate is
 * conservative. Sell: curve gross returns in full, router takes 1%.
 */
export async function quoteCurveShield(args: {
  token: string;
  isBuy: boolean;
  amountIn: bigint;
  cfg?: ProtocolRuntimeConfig;
}): Promise<ShieldQuote> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const curve = curveRead(cfg);
  const token = getAddress(args.token);
  if (args.isBuy) {
    const feeWei = (args.amountIn * 100n) / 10000n;
    const netIn = args.amountIn - feeWei;
    const out: bigint = await curve.quoteBuy(token, netIn);
    if (out <= 0n) throw new Error('报价为零，金额太小');
    return {
      channelId: CURVE_CHANNEL,
      channelLabel: '隐私曲线',
      grossOut: out,
      netOut: out,
      feeWei,
      extraData: '0x',
    };
  }
  const gross: bigint = await curve.quoteSell(token, args.amountIn);
  const feeWei = (gross * 100n) / 10000n;
  const netOut = gross - feeWei;
  if (netOut <= 0n) throw new Error('报价为零，金额太小');
  return {
    channelId: CURVE_CHANNEL,
    channelLabel: '隐私曲线',
    grossOut: gross,
    netOut,
    feeWei,
    extraData: '0x',
  };
}

/** Public direct buy on the curve (pre-graduation) or Pancake
 *  SupportingFeeOnTransfer (post-graduation, tax-safe). */
export async function publicBuyCoin(args: {
  walletProvider: Eip1193Provider;
  account: string;
  token: string;
  amountBnbWei: bigint;
  minOut: bigint;
  graduated: boolean;
}): Promise<{ txHash: string }> {
  const signer = await signerOf(args.walletProvider);
  if (!args.graduated) {
    const curve = new Contract(CURVE_ADDRESS, CURVE_ABI as unknown as string[], signer);
    const tx = await curve.publicBuy(getAddress(args.token), args.minOut, {
      value: args.amountBnbWei,
    });
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error('公开购入失败');
    return { txHash: tx.hash as string };
  }
  const router = new Contract(PANCAKE_V2_ROUTER, PANCAKE_ABI as unknown as string[], signer);
  const deadline = Math.floor(Date.now() / 1000) + 1200;
  const tx = await router.swapExactETHForTokensSupportingFeeOnTransferTokens(
    args.minOut,
    [WBNB, getAddress(args.token)],
    getAddress(args.account),
    deadline,
    { value: args.amountBnbWei }
  );
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('公开购入失败');
  return { txHash: tx.hash as string };
}

/** Public direct sell: curve publicSell pre-graduation; Pancake
 *  SupportingFeeOnTransfer post-graduation (plain swap reverts on
 *  tax tokens -- verified on testnet). Handles approval. */
export async function publicSellCoin(args: {
  walletProvider: Eip1193Provider;
  account: string;
  token: string;
  amountIn: bigint;
  minOut: bigint;
  graduated: boolean;
  onProgress?: (label: string) => void;
}): Promise<{ txHash: string }> {
  const signer = await signerOf(args.walletProvider);
  const token = getAddress(args.token);
  const spender = args.graduated ? PANCAKE_V2_ROUTER : CURVE_ADDRESS;
  const erc = new Contract(token, ERC20_ABI as unknown as string[], signer);
  const allowance: bigint = await erc.allowance(getAddress(args.account), spender);
  if (allowance < args.amountIn) {
    args.onProgress?.('授权中…');
    const approveTx = await erc.approve(spender, args.amountIn);
    await approveTx.wait();
  }
  if (!args.graduated) {
    const curve = new Contract(CURVE_ADDRESS, CURVE_ABI as unknown as string[], signer);
    const tx = await curve.publicSell(token, args.amountIn, args.minOut);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error('公开卖出失败');
    return { txHash: tx.hash as string };
  }
  const router = new Contract(PANCAKE_V2_ROUTER, PANCAKE_ABI as unknown as string[], signer);
  const deadline = Math.floor(Date.now() / 1000) + 1200;
  const tx = await router.swapExactTokensForETHSupportingFeeOnTransferTokens(
    args.amountIn,
    args.minOut,
    [token, WBNB],
    getAddress(args.account),
    deadline
  );
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('公开卖出失败');
  return { txHash: tx.hash as string };
}

/** Public-mode quote helpers (gross in, 1% total fee inside). */
export async function quotePublicTrade(args: {
  token: string;
  isBuy: boolean;
  amountIn: bigint;
  graduated: boolean;
  cfg?: ProtocolRuntimeConfig;
}): Promise<bigint> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const token = getAddress(args.token);
  if (!args.graduated) {
    const curve = curveRead(cfg);
    if (args.isBuy) {
      const netIn = (args.amountIn * 9900n) / 10000n;
      return BigInt(await curve.quoteBuy(token, netIn));
    }
    const gross: bigint = await curve.quoteSell(token, args.amountIn);
    return (gross * 9900n) / 10000n;
  }
  const router = new Contract(
    PANCAKE_V2_ROUTER,
    PANCAKE_ABI as unknown as string[],
    getProvider(cfg)
  );
  const path = args.isBuy ? [WBNB, token] : [token, WBNB];
  const amounts: bigint[] = await router.getAmountsOut(args.amountIn, path);
  return BigInt(amounts[amounts.length - 1]);
}

export async function fetchCreatorClaimable(
  token: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<{ baseAmount: bigint; rebateBnbAmount: bigint }> {
  const curve = curveRead(cfg);
  const [baseAmount, rebateBnbAmount] = await curve.creatorClaimable(getAddress(token));
  return { baseAmount: BigInt(baseAmount), rebateBnbAmount: BigInt(rebateBnbAmount) };
}

export async function fetchCreatorTokens(
  creator: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<string[]> {
  const curve = curveRead(cfg);
  const tokens: string[] = await curve.creatorTokens(getAddress(creator));
  return tokens.map((t) => getAddress(t));
}

export async function claimCreatorFees(args: {
  walletProvider: Eip1193Provider;
  token: string;
}): Promise<{ txHash: string }> {
  const signer = await signerOf(args.walletProvider);
  const curve = new Contract(CURVE_ADDRESS, CURVE_ABI as unknown as string[], signer);
  const tx = await curve.claimCreatorFees(getAddress(args.token));
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('领取失败');
  return { txHash: tx.hash as string };
}

export async function fetchPublicTokenBalance(
  token: string,
  account: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<bigint> {
  const erc = new Contract(
    getAddress(token),
    ERC20_ABI as unknown as string[],
    getProvider(cfg)
  );
  return BigInt(await erc.balanceOf(getAddress(account)));
}
