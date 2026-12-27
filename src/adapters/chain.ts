/**
 * Chain reads: pool state via RPC, market history via the local indexer
 * (phase1/services/indexer.js, per-pool via ?pool=) with a direct RPC
 * event-scan fallback (incremental, cached per pool). Factory registry
 * reads for standard coins. No simulated data anywhere — failures
 * surface as empty/null state.
 */
import {
  AbstractProvider,
  Contract,
  FallbackProvider,
  FetchRequest,
  JsonRpcProvider,
  formatEther,
  type Log,
} from 'ethers';
import { FACTORY_ABI, POOL_ABI, STANDARD_POOL_ABI } from './abi';
import {
  getRuntimeConfig,
  platformDescriptor,
  type PoolDescriptor,
  type ProtocolRuntimeConfig,
} from './config';
import { createRelayClient, type RelayerHealth } from './relay';
import type { BlindTrade, CandleBar, DispersionBucket, TaxAllocation } from '@/types/protocol';
import { parseCoinMetadata, parseSocials } from '@/lib/coinMetadata';

export interface MiningChainState {
  epochDay: number;
  incentiveRemainingWei: bigint | null;
  incentiveIssuedWei: bigint | null;
}

/**
 * Protocol-revenue readouts (1% trade fee, four buckets) plus
 * buyback/airdrop/burn totals. Every field is null when the view is
 * unreadable on the deployed pool — empty state, never a fake zero.
 */
export interface ProtocolChainState {
  feeBucketOpsWei: bigint | null;
  feeBucketRelayerWei: bigint | null;
  feeBucketAirdropWei: bigint | null;
  feeBucketBuybackBurnWei: bigint | null;
  buybackBurnedTotalWei: bigint | null;
  airdropPoolWei: bigint | null;
  totalBurnedWei: bigint | null;
  dividendReserveWei: bigint | null;
  circulatingSupplyWei: bigint | null;
  /** Cumulative traded BNB volume (airdrop-buyback volume gate). */
  cumulativeVolumeWei: bigint | null;
}

/** Coin tax readouts; taxBps 0 = no tax, null = unreadable. */
export interface TaxChainState {
  taxBps: number | null;
  taxAllocBps: TaxAllocation | null;
  creatorWallet: string | null;
}

export interface PoolChainState {
  poolAddress: string;
  kind: 'platform' | 'standard';
  headBlock: number;
  nextIndex: number;
  currentRoot: string;
  virtualBnbReserve: bigint;
  realBnbReserve: bigint;
  tokenReserve: bigint;
  /** curveBnb() = virtual + pool-owned BNB on both kinds (deposits do
   *  not move the price); null only when unreadable. */
  curveBnbWei: bigint | null;
  priceWei: bigint;
  depositsPaused: boolean;
  mining: MiningChainState;
  protocol: ProtocolChainState;
  tax: TaxChainState;
}

export interface RawTrade {
  assetIn: number;
  amountX: string;
  assetOut: number;
  amountY: string;
  fee: string;
  priceAfter: number;
  timestamp: number;
  txHash: string | null;
  blockNumber: number | null;
}

export interface MarketData {
  trades: RawTrade[]; // newest first
  leaves: string[];
  source: 'indexer' | 'rpc';
  lastBlock: number | null;
}

const providers = new Map<string, AbstractProvider>();
const poolContracts = new Map<string, Contract>();

/**
 * Read provider. With more than one configured RPC (testnet defaults),
 * a FallbackProvider (quorum 1) starts the next endpoint when the
 * primary errors, so a single dead public RPC no longer blanks
 * reserves/protocol readouts. Each endpoint's fetch is capped at 10s
 * (ethers' default is 300s — a hanging RPC would otherwise stall
 * every read for minutes before any fallback could help). All
 * endpoints are same-network
 * (config NETWORKS) and staticNetwork-pinned to cfg.chainId; reads
 * only — wallet signing never goes through here.
 */
export function getProvider(cfg: ProtocolRuntimeConfig = getRuntimeConfig()): AbstractProvider {
  // Cached per (chainId, RPC list): BSC and X Layer providers must
  // never be swapped — the pool address is identical on both chains.
  const cacheKey = cfg.chainId + ':' + (cfg.rpcUrls?.join(',') || cfg.rpcUrl);
  let provider = providers.get(cacheKey);
  if (!provider) {
    const urls = cfg.rpcUrls?.length ? cfg.rpcUrls : [cfg.rpcUrl];
    const mk = (url: string): JsonRpcProvider => {
      const req = new FetchRequest(url);
      req.timeout = 10_000;
      return new JsonRpcProvider(req, cfg.chainId, { staticNetwork: true });
    };
    provider =
      urls.length === 1
        ? mk(urls[0])
        : new FallbackProvider(
            urls.map((url, i) => ({
              provider: mk(url),
              priority: i + 1,
              stallTimeout: 2500,
              weight: 1,
            })),
            cfg.chainId,
            { quorum: 1 }
          );
    providers.set(cacheKey, provider);
  }
  return provider;
}

export function abiForKind(kind: 'platform' | 'standard'): string[] {
  return (kind === 'standard' ? STANDARD_POOL_ABI : POOL_ABI) as unknown as string[];
}

export function getPoolContract(
  descriptor: PoolDescriptor,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Contract {
  const key = cfg.chainId + ':' + descriptor.kind + ':' + descriptor.address.toLowerCase();
  let c = poolContracts.get(key);
  if (!c) {
    c = new Contract(descriptor.address, abiForKind(descriptor.kind), getProvider(cfg));
    poolContracts.set(key, c);
  }
  return c;
}

/** Back-compat: platform pool contract. */
export function getPool(cfg: ProtocolRuntimeConfig = getRuntimeConfig()): Contract {
  return getPoolContract(platformDescriptor(cfg), cfg);
}

export function getFactory(cfg: ProtocolRuntimeConfig = getRuntimeConfig()): Contract {
  return new Contract(cfg.factoryAddress, FACTORY_ABI as unknown as string[], getProvider(cfg));
}

async function assertNetwork(cfg: ProtocolRuntimeConfig): Promise<void> {
  const net = await getProvider(cfg).getNetwork();
  if (Number(net.chainId) !== cfg.chainId)
    throw new Error(
      `Refusing chainId=${net.chainId}; this build is ${cfg.network.chainName} (${cfg.chainId}) only`
    );
}


/** Protocol/tax readouts from the pool's own views. Each read is
 *  independent: a reverting view yields null (empty state). */
async function probeProtocolAndTax(
  descriptor: PoolDescriptor,
  cfg: ProtocolRuntimeConfig
): Promise<{ protocol: ProtocolChainState; tax: TaxChainState }> {
  const c = getPoolContract(descriptor, cfg);
  const readUint = async (fn: () => Promise<unknown>): Promise<bigint | null> => {
    try {
      return BigInt((await fn()) as bigint);
    } catch {
      return null;
    }
  };
  let buckets: [bigint, bigint, bigint, bigint] | null = null;
  try {
    const r = (await c.protocolBuckets()) as unknown[];
    buckets = [BigInt(r[0] as bigint), BigInt(r[1] as bigint), BigInt(r[2] as bigint), BigInt(r[3] as bigint)];
  } catch {
    buckets = null;
  }
  const isPlatform = descriptor.kind === 'platform';
  const [
    buybackBurnedTotalWei,
    airdropPoolWei,
    totalBurnedWei,
    dividendReserveWei,
    circulatingSupplyWei,
    cumulativeVolumeWei,
  ] = await Promise.all([
    isPlatform ? readUint(() => c.totalBuybackBurned()) : Promise.resolve(null),
    readUint(() => c.airdropReserve()),
    readUint(() => c.totalBurned()),
    isPlatform ? Promise.resolve(null) : readUint(() => c.dividendReserve()),
    readUint(() => c.circulatingSupply()),
    readUint(() => c.cumulativeVolume()),
  ]);
  let tax: TaxChainState = { taxBps: null, taxAllocBps: null, creatorWallet: null };
  if (!isPlatform) {
    try {
      const r = (await c.taxConfig()) as unknown[];
      tax = {
        taxBps: Number(r[0]),
        taxAllocBps: {
          creator: Number(r[1]),
          burn: Number(r[2]),
          dividend: Number(r[3]),
          liquidity: Number(r[4]),
        },
        creatorWallet: descriptor.creator,
      };
    } catch {
      tax = {
        taxBps: descriptor.taxBps ?? null,
        taxAllocBps: descriptor.taxAllocBps ?? null,
        creatorWallet: descriptor.creator,
      };
    }
  } else {
    tax = { taxBps: 0, taxAllocBps: null, creatorWallet: null };
  }
  return {
    protocol: {
      feeBucketOpsWei: buckets ? buckets[0] : null,
      feeBucketRelayerWei: buckets ? buckets[1] : null,
      feeBucketAirdropWei: buckets ? buckets[2] : null,
      feeBucketBuybackBurnWei: buckets ? buckets[3] : null,
      buybackBurnedTotalWei,
      airdropPoolWei,
      totalBurnedWei,
      dividendReserveWei,
      circulatingSupplyWei,
      cumulativeVolumeWei,
    },
    tax,
  };
}

export async function fetchPoolState(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(),
  descriptor: PoolDescriptor = platformDescriptor(cfg)
): Promise<PoolChainState> {
  const p = getProvider(cfg);
  await assertNetwork(cfg);
  const c = getPoolContract(descriptor, cfg);
  const latest = await p.getBlock('latest').catch(() => null);
  const epochDay = Math.floor((latest?.timestamp ?? Math.floor(Date.now() / 1000)) / 86400);
  const readOrNull = async (fn: () => Promise<unknown>): Promise<bigint | null> => {
    try {
      return BigInt((await fn()) as bigint);
    } catch {
      return null;
    }
  };
  const isPlatform = descriptor.kind === 'platform';
  const [incentiveRemainingWei, incentiveIssuedWei, curveBnbWei, protocolTax] =
    await Promise.all([
      isPlatform ? readOrNull(() => c.incentiveRemaining()) : Promise.resolve(null),
      isPlatform ? readOrNull(() => c.incentiveDistributed()) : Promise.resolve(null),
      readOrNull(() => c.curveBnb()), // both kinds: deposits do not move price
      probeProtocolAndTax(descriptor, cfg),
    ]);
  const mining: MiningChainState = { epochDay, incentiveRemainingWei, incentiveIssuedWei };
  const [
    headBlock,
    nextIndex,
    currentRoot,
    virtualBnbReserve,
    realBnbReserve,
    tokenReserve,
    priceWei,
    depositsPaused,
  ] = await Promise.all([
    p.getBlockNumber(),
    c.nextIndex(),
    c.currentRoot(),
    c.virtualBnbReserve(),
    c.realBnbReserve(),
    c.tokenReserve(),
    c.price(),
    c.depositsPaused(),
  ]);
  return {
    poolAddress: descriptor.address,
    kind: descriptor.kind,
    headBlock,
    nextIndex: Number(nextIndex),
    currentRoot: '0x' + BigInt(currentRoot).toString(16),
    virtualBnbReserve: BigInt(virtualBnbReserve),
    realBnbReserve: BigInt(realBnbReserve),
    tokenReserve: BigInt(tokenReserve),
    curveBnbWei,
    priceWei: BigInt(priceWei),
    depositsPaused: Boolean(depositsPaused),
    mining,
    protocol: protocolTax.protocol,
    tax: protocolTax.tax,
  };
}

// ---- factory registry -------------------------------------------------------
export interface FactoryCoin extends PoolDescriptor {
  kind: 'standard';
  /** Light market reads for the list; null when unreadable. */
  priceWei: bigint | null;
  tokenReserveWei: bigint | null;
  nextIndex: number | null;
}

/**
 * Read the factory registry (latest `limit` coins, newest last in chain
 * order; returned newest first for display) plus light per-coin state.
 * Symbols are not unique — identity is pool address + creator.
 */
export async function fetchFactoryCoins(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(),
  limit = 50
): Promise<{ total: number; coins: FactoryCoin[] }> {
  await assertNetwork(cfg);
  const f = getFactory(cfg);
  const total = Number(await f.coinCount());
  if (total === 0) return { total, coins: [] };
  const offset = Math.max(0, total - limit);
  const page = (await f.getCoins(offset, total - offset)) as unknown[][];
  const coins: FactoryCoin[] = [];
  for (let i = 0; i < page.length; i++) {
    const r = page[i] as unknown as {
      pool: string;
      creator: string;
      name: string;
      symbol: string;
      metadataURI: string;
      createdAt: bigint;
    };
    // ethers returns both indexed and named fields for tuples.
    const pool = String(r.pool ?? page[i][0]);
    const metadataURI = String(r.metadataURI ?? page[i][4] ?? '');
    const avatarRaw = String((r as { avatar?: string }).avatar ?? page[i][5] ?? '');
    const socialsRaw = String((r as { socials?: string }).socials ?? page[i][6] ?? '');
    const meta = parseCoinMetadata(metadataURI);
    const taxBpsRaw = (r as { taxBps?: bigint }).taxBps ?? page[i][7];
    const descriptor: PoolDescriptor = {
      kind: 'standard',
      address: pool,
      creator: String(r.creator ?? page[i][1]),
      name: String(r.name ?? page[i][2]),
      symbol: String(r.symbol ?? page[i][3]),
      metadataURI,
      avatar: avatarRaw || meta.avatar,
      socials: socialsRaw ? parseSocials(socialsRaw) : meta.socials,
      description: meta.description || metadataURI,
      taxBps: taxBpsRaw == null ? null : Number(taxBpsRaw),
      taxAllocBps:
        page[i][8] == null
          ? null
          : {
              creator: Number(page[i][8]),
              burn: Number(page[i][9]),
              dividend: Number(page[i][10]),
              liquidity: Number(page[i][11]),
            },
      creatorWallet: String(r.creator ?? page[i][1]),
      index: offset + i,
      createdAt: Number(r.createdAt ?? page[i][13] ?? page[i][5]),
      deployBlock: cfg.factoryDeployBlock,
    };
    const c = getPoolContract(descriptor, cfg);
    const readOrNull = async (fn: () => Promise<unknown>): Promise<bigint | null> => {
      try {
        return BigInt((await fn()) as bigint);
      } catch {
        return null;
      }
    };
    const [priceWei, tokenReserveWei, nextIndexWei] = await Promise.all([
      readOrNull(() => c.price()),
      readOrNull(() => c.tokenReserve()),
      readOrNull(() => c.nextIndex()),
    ]);
    coins.push({
      ...descriptor,
      kind: 'standard',
      priceWei,
      tokenReserveWei,
      nextIndex: nextIndexWei == null ? null : Number(nextIndexWei),
    });
  }
  coins.reverse(); // newest first
  return { total, coins };
}

async function fetchJson(url: string, timeoutMs = 4000): Promise<unknown> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    window.clearTimeout(timer);
  }
}

export async function probeNode(
  url: string
): Promise<{ healthy: boolean; latencyMs: number | null; body: Record<string, unknown> | null }> {
  const start = performance.now();
  try {
    const body = (await fetchJson(url.replace(/\/$/, '') + '/health', 3000)) as Record<
      string,
      unknown
    >;
    return {
      healthy: body?.ok !== false,
      latencyMs: Math.round(performance.now() - start),
      body,
    };
  } catch {
    return { healthy: false, latencyMs: null, body: null };
  }
}

/** Parallel health probe of the whole relayer list (never throws). */
export async function probeRelayers(urls: string[]): Promise<RelayerHealth[]> {
  if (!urls.length) return [];
  return createRelayClient({ relayers: urls, healthTimeoutMs: 3000 }).health();
}

/**
 * Indexer first (per-pool ?pool=; the response must echo the same pool,
 * otherwise an old single-pool indexer would silently serve platform
 * leaves for a standard coin — that is rejected); on any failure fall
 * back to scanning RPC logs for this pool.
 */
export async function fetchMarketData(
  indexerUrl: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(),
  descriptor: PoolDescriptor = platformDescriptor(cfg)
): Promise<MarketData> {
  const base = indexerUrl.replace(/\/$/, '');
  if (!base) return scanEventsRpc(cfg, descriptor); // no indexer configured
  const q = '?pool=' + encodeURIComponent(descriptor.address);
  try {
    const [tradesRes, leavesRes] = (await Promise.all([
      fetchJson(base + '/trades?limit=1000&pool=' + encodeURIComponent(descriptor.address)),
      fetchJson(base + '/leaves' + q),
    ])) as [
      { pool?: string; trades: RawTrade[] },
      { pool?: string; nextIndex: number; leaves: string[] },
    ];
    const want = descriptor.address.toLowerCase();
    if (
      String(tradesRes.pool || '').toLowerCase() !== want ||
      String(leavesRes.pool || '').toLowerCase() !== want
    )
      throw new Error('indexer does not serve this pool (pool echo mismatch)');
    return {
      trades: tradesRes.trades || [],
      leaves: (leavesRes.leaves || []).map(String),
      source: 'indexer',
      lastBlock: null,
    };
  } catch {
    return scanEventsRpc(cfg, descriptor);
  }
}

interface RpcScanCache {
  leafMap: Map<number, string>;
  trades: RawTrade[]; // chronological
  lastBlock: number;
}
const rpcScanCache = new Map<string, RpcScanCache>();

async function scanEventsRpc(
  cfg: ProtocolRuntimeConfig,
  descriptor: PoolDescriptor
): Promise<MarketData> {
  const p = getProvider(cfg);
  const c = getPoolContract(descriptor, cfg);
  const latest = await p.getBlockNumber();
  const key = cfg.chainId + ':' + descriptor.address.toLowerCase();
  let cache = rpcScanCache.get(key);
  if (!cache) {
    cache = { leafMap: new Map(), trades: [], lastBlock: (descriptor.deployBlock || 0) - 1 };
    rpcScanCache.set(key, cache);
  }
  const chunk = 2000; // public testnet RPC log-range limits
  for (let start = cache.lastBlock + 1; start <= latest; start += chunk) {
    const end = Math.min(start + chunk - 1, latest);
    const [minted, deposits, tradeLogs] = await Promise.all([
      c.queryFilter(c.filters.NoteMinted(), start, end),
      c.queryFilter(c.filters.Deposit(), start, end),
      c.queryFilter(c.filters.Trade(), start, end),
    ]);
    for (const ev of minted) {
      const a = (ev as unknown as { args: unknown[] }).args;
      cache.leafMap.set(Number(a[0]), String(a[1]));
    }
    for (const ev of deposits) {
      const a = (ev as unknown as { args: unknown[] }).args;
      if (!cache.leafMap.has(Number(a[0]))) cache.leafMap.set(Number(a[0]), String(a[1]));
    }
    for (const ev of tradeLogs) {
      const a = (ev as unknown as { args: unknown[] }).args;
      cache.trades.push({
        assetIn: Number(a[0]),
        amountX: String(a[1]),
        assetOut: Number(a[2]),
        amountY: String(a[3]),
        fee: String(a[4]),
        priceAfter: Number(BigInt(String(a.length >= 8 ? a[6] : a[5]))) / 1e18,
        timestamp: Number(a.length >= 8 ? a[7] : a[6]),
        txHash: (ev as Log).transactionHash,
        blockNumber: (ev as Log).blockNumber,
      });
    }
    cache.lastBlock = end;
  }
  const maxIdx = cache.leafMap.size ? Math.max(...cache.leafMap.keys()) : -1;
  const leaves: string[] = [];
  for (let i = 0; i <= maxIdx; i++) leaves.push(cache.leafMap.get(i) ?? '0');
  return {
    trades: [...cache.trades].reverse(), // newest first
    leaves,
    source: 'rpc',
    lastBlock: cache.lastBlock,
  };
}

export const epochDayOf = (unixSeconds: number): number => Math.floor(unixSeconds / 86400);

export async function fetchOriginDailyClaimedWei(
  miningTags: bigint[],
  _epochDay: number,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<bigint | null> {
  if (!miningTags.length) return null;
  try {
    const c = getPool(cfg);
    const parts = await Promise.all(
      miningTags.map(async (tag) => BigInt(await c.originDailyClaimed(tag)))
    );
    return parts.reduce((a, b) => a + b, 0n);
  } catch {
    return null;
  }
}

/** nullifierUsed read for relay failover ambiguity checks. */
export function nullifierChecker(
  descriptor: PoolDescriptor,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): (hash: string) => Promise<boolean> {
  const c = getPoolContract(descriptor, cfg);
  return async (hash: string) => Boolean(await c.nullifierUsed(BigInt(hash)));
}

// ---- derivations from raw trades ------------------------------------------
export function toBlindTrades(raw: RawTrade[], symbol = 'UNNAMED'): BlindTrade[] {
  return raw.map((t, i) => {
    const buy = t.assetIn === 1;
    const bnbWei = buy ? t.amountX : t.amountY;
    const tokWei = buy ? t.amountY : t.amountX;
    const amountShieldedBnb = Number(formatEther(BigInt(bnbWei)));
    return {
      id: (t.txHash || 'trade') + '-' + i,
      poolSymbol: symbol,
      side: buy ? ('buy' as const) : ('sell' as const),
      amountShieldedBnb,
      tokenAmount: Number(formatEther(BigInt(tokWei))),
      priceShieldedBnb: t.priceAfter,
      noteHash: t.txHash ? t.txHash.slice(0, 6) + '…' + t.txHash.slice(-4) : '—',
      txHash: t.txHash || '',
      timestamp: t.timestamp * 1000,
      isWhale: amountShieldedBnb >= 1,
    };
  });
}

export type Timeframe = '1m' | '5m' | '15m' | '1h';
export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
};

export function buildCandles(raw: RawTrade[], timeframe: Timeframe): CandleBar[] {
  const interval = TIMEFRAME_SECONDS[timeframe];
  const buckets = new Map<number, CandleBar>();
  for (const t of [...raw].reverse()) {
    if (!t.priceAfter) continue;
    const k = Math.floor(t.timestamp / interval) * interval;
    const vol = Number(formatEther(BigInt(t.assetIn === 1 ? t.amountX : t.amountY)));
    const b = buckets.get(k);
    if (!b) {
      buckets.set(k, {
        time: k,
        open: t.priceAfter,
        high: t.priceAfter,
        low: t.priceAfter,
        close: t.priceAfter,
        volume: vol,
        trades: 1,
      });
    } else {
      b.high = Math.max(b.high, t.priceAfter);
      b.low = Math.min(b.low, t.priceAfter);
      b.close = t.priceAfter;
      b.volume += vol;
      b.trades += 1;
    }
  }
  return [...buckets.values()].sort((a, b) => a.time - b.time);
}

export function buildDispersion(raw: RawTrade[]): DispersionBucket[] {
  const buys = raw
    .filter((t) => t.assetIn === 1)
    .map((t) => Number(formatEther(BigInt(t.amountX))));
  const defs: [string, number, number][] = [
    ['<0.1 BNB', 0, 0.1],
    ['0.1–0.5', 0.1, 0.5],
    ['0.5–1', 0.5, 1],
    ['1–3', 1, 3],
    ['>3 BNB', 3, Infinity],
  ];
  return defs.map(([label, lo, hi]) => {
    const count = buys.filter((v) => v >= lo && v < hi).length;
    return {
      label,
      count,
      sharePct: buys.length ? Math.round((count / buys.length) * 1000) / 10 : 0,
    };
  });
}

export function volume24h(raw: RawTrade[]): number {
  const now = Math.floor(Date.now() / 1000);
  return raw
    .filter((t) => now - t.timestamp < 86400)
    .reduce((s, t) => s + Number(formatEther(BigInt(t.assetIn === 1 ? t.amountX : t.amountY))), 0);
}

export function change24hPct(raw: RawTrade[], spotPrice: number | null): number | null {
  if (spotPrice == null) return null;
  const now = Math.floor(Date.now() / 1000);
  const day = raw.filter((t) => now - t.timestamp < 86400 && t.priceAfter > 0);
  if (!day.length) return null;
  const first = day[day.length - 1].priceAfter;
  return (spotPrice / first - 1) * 100;
}

/**
 * Exact local curve quote (mirrors quoteBuy/quoteSell).
 * Both kinds: x = curveBnbWei (virtual + pool-owned BNB only; deposits
 * do not move the price). Fallback virtual+real only if curveBnb unreadable.
 */
export function localQuoteWei(
  side: 'buy' | 'sell',
  amountWei: bigint,
  virtualBnbReserve: bigint,
  realBnbReserve: bigint,
  tokenReserve: bigint,
  curveBnbWei?: bigint | null,
  taxBps = 0
): bigint {
  const x = curveBnbWei != null ? curveBnbWei : virtualBnbReserve + realBnbReserve;
  const y = tokenReserve;
  const tax = BigInt(Math.max(0, Math.min(1000, Math.round(taxBps))));
  if (side === 'buy') {
    const dxNet = amountWei - (amountWei * 100n) / 10_000n;
    const dyGross = (y * dxNet) / (x + dxNet);
    return dyGross - (dyGross * tax) / 10_000n;
  }
  const dyNet = amountWei - (amountWei * tax) / 10_000n;
  const dxGross = (x * dyNet) / (y + dyNet);
  return dxGross - (dxGross * 100n) / 10_000n;
}

/** Detailed quote from the pool's own view (net after fee + coin tax,
 *  with the fee/tax amounts). Null when the view is unreadable — the
 *  console then falls back to the exact local curve quote. */
export async function quoteDetailedWei(
  descriptor: PoolDescriptor,
  side: 'buy' | 'sell',
  amountWei: bigint,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<{ netWei: bigint; feeWei: bigint; taxWei: bigint } | null> {
  try {
    const c = getPoolContract(descriptor, cfg);
    if (descriptor.kind === 'standard') {
      const r = (await (side === 'buy'
        ? c.quoteBuyDetailed(amountWei)
        : c.quoteSellDetailed(amountWei))) as unknown[];
      return {
        netWei: BigInt(r[0] as bigint),
        feeWei: BigInt(r[1] as bigint),
        taxWei: BigInt(r[2] as bigint),
      };
    }
    // Platform pool has no detailed view (no coin tax): net from
    // quoteBuy/quoteSell, fee recomputed with the contract's exact
    // formula (buy: 1% of input; sell: 1% of gross curve output).
    if (side === 'buy') {
      const netWei = BigInt((await c.quoteBuy(amountWei)) as bigint);
      return { netWei, feeWei: (amountWei * 100n) / 10_000n, taxWei: 0n };
    }
    const [netRaw, curveRaw, reserveRaw] = await Promise.all([
      c.quoteSell(amountWei),
      c.curveBnb(),
      c.tokenReserve(),
    ]);
    const dxGross = (BigInt(curveRaw as bigint) * amountWei) / (BigInt(reserveRaw as bigint) + amountWei);
    return {
      netWei: BigInt(netRaw as bigint),
      feeWei: (dxGross * 100n) / 10_000n,
      taxWei: 0n,
    };
  } catch {
    return null;
  }
}

/** Map phase3 custom-error names to plain-language explanations. */
const FRIENDLY_ERRORS: Record<string, string> = {
  BucketBelowThreshold: 'That bucket has not reached its execution threshold yet.',
  VolumeBelowThreshold: 'This pool has not traded enough volume yet for an airdrop buyback.',
  DividendAlreadyClaimed: 'This deposit account already claimed its dividend today — try again tomorrow (UTC).',
  DividendClaimZero: 'The dividend for this note rounds to zero right now.',
  DividendEpochMismatch: 'The day rolled over while proving — retry the claim.',
  HoldingTooSmall: 'Dividend claims need a single note of at least 1,000 coins.',
  NoDividendReserve: 'The dividend reserve is empty right now.',
  DepositExceedsPerTxCap: 'Deposit exceeds the per-transaction cap set by the protocol owner.',
  DepositExceedsPoolCap: 'This pool reached the total deposit cap set by the protocol owner.',
  DepositsArePaused: 'Deposits into this pool are paused right now.',
  SlippageExceeded: 'Price moved past your slippage limit — the trade was cancelled and you keep your money.',
  InvalidTaxConfig: 'Invalid tax configuration — tax must be 0-10% and the four allocations must sum to 100%.',
  InvalidMetadata: 'Coin metadata too long (name/symbol/description/avatar/socials limits).',
  NullifierUsed: 'That note was already spent.',
  UnknownRoot: 'The pool state moved while proving — retry.',
  InvalidProof: 'The proof did not verify on-chain — retry.',
};

/** Extract a friendly message from a contract revert, when decodable. */
export function friendlyChainError(err: unknown): string {
  const e = err as { message?: string; revert?: { name?: string }; errorName?: string } | null;
  const name = e?.revert?.name || e?.errorName;
  if (name && FRIENDLY_ERRORS[name]) return FRIENDLY_ERRORS[name];
  const msg = e?.message || String(err);
  for (const [k, v] of Object.entries(FRIENDLY_ERRORS)) {
    if (msg.includes(k)) return v;
  }
  return msg;
}
