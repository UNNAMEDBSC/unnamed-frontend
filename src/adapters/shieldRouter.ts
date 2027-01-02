/**
 * ShieldRouter flows for the website privacy-trading page (and the same
 * note core powers the TG Bot): connect wallet -> deposit BNB
 * (free) -> paste any BSC token address, quote/route -> private buy
 * (local proof) -> unnamed position notes -> sell -> withdraw to any
 * recipient address (free). Trade fee 1% on the BNB side,
 * split 50% token buyback / 10% relayer wallet / 20% operations / 20% referral rewards.
 *
 * Submission: relayer first (your wallet never appears next to the
 * trade). Wallet self-submit is an explicit fallback with a privacy
 * warning in the UI — the sender address becomes public next to the
 * trade. Note secrets never leave this device either way.
 */
import { AbiCoder, BrowserProvider, Contract, Interface, ZeroAddress, getAddress, isAddress, keccak256 } from 'ethers';
import { IS_MAINNET_BUILD, getRuntimeConfig, type ProtocolRuntimeConfig } from './config';
import { getProvider } from './chain';
import { loadArtifacts, releaseArtifactMemory } from './artifacts';
import {
  flushVaultPersist,
  getOrCreateSalt,
  shieldNoteChainId,
  loadShieldNotes,
  loadShieldPending,
  saveShieldNotes,
  saveShieldPending,
} from './notes';
import {
  FIELD_R,
  ShieldMerkleTree,
  buildTradeInput,
  buildWithdrawInput,
  finalizeOutNote,
  makeDepositNote,
  type ShieldNote,
  type ShieldPendingOp,
} from '@/lib/shield-notes';
import { ownerId } from '@/lib/poseidon2';
import { PlainError, isEstimateFailure } from '@/lib/plainError';
import type { Eip1193Provider } from '@/types/protocol';

export const SHIELD_ROUTER_ABI = [
  'function deposit(uint256 ownerId, uint256 blinding) payable returns (uint256)',
  'function trade(uint256[16] proof, uint256[10] publicSignals, address token, uint256 minAmountOut, uint256 outOwnerId, uint256 outBlinding, bytes extraData) returns (uint256)',
  'function withdraw(uint256[16] proof, uint256[6] publicSignals, address token, address recipient, uint256 amountW)',
  'function channels(uint256) view returns (address adapter, uint8 kind, bool enabled)',
  'function nextIndex() view returns (uint256)',
  'function currentRoot() view returns (uint256)',
  'function depositsPaused() view returns (bool)',
  'function maxDepositPerTx() view returns (uint256)',
  'function bnbNoteOutstanding() view returns (uint256)',
  'function tokenBlocked(address) view returns (bool)',
  'event Deposit(uint256 indexed index, uint256 commitment, uint256 amount, address indexed depositor)',
  'event NoteMinted(uint256 indexed index, uint256 commitment)',
  'event Trade(uint256 indexed channelId, address indexed token, bool isBuy, uint256 amountX, uint256 amountY, uint256 fee)',
  'event Withdraw(address indexed recipient, uint256 amountW, uint256 fee)',
  'event Unwrap(address indexed token, address indexed recipient, uint256 amountW, uint256 received)',
] as const;

const ERC20_ABI = [
  'function symbol() view returns (string)',
  'function name() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
] as const;

const V2_ROUTER_ABI = [
  'function getAmountsOut(uint256 amountIn, address[] path) view returns (uint256[] amounts)',
  'function WETH() view returns (address)',
] as const;

/** Venue addresses per pool chain. BSC: PancakeSwap V2 fallback quote
 *  (main routing is server-side via /v1/quote). X Layer: Uniswap V3
 *  QuoterV2 + WOKB, quoted on-chain in the browser (no X Layer quote
 *  API / relayer yet). */
type Venue = {
  pancakeV2Router: string;
  wbnb: string;
  mockRouter: string;
  uniswapV3Quoter: string;
};
const VENUE_BSC_TESTNET: Venue = {
    pancakeV2Router: '0xD99D1c33F9fC3444f8101754aBC46c52416550D1',
    wbnb: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd',
    mockRouter: '0xf5E8d5b01c747a4029e9937E7aE4Bb79aC7d1fe2',
    uniswapV3Quoter: '',
};
const VENUE_BSC: Venue = {
    pancakeV2Router: '0x10ED43C718714eb63d5aA57B78B54704E256024E',
    wbnb: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
    mockRouter: '',
    uniswapV3Quoter: '',
};
const VENUE_XLAYER: Venue = {
    pancakeV2Router: '',
    wbnb: '0xe538905cf8410324e03A5A23C1c177a474D59b2b', // WOKB
    mockRouter: '',
    uniswapV3Quoter: '0xd1b797d92d87b688193a2b976efc8d577d204343',
};
// Mainnet bundle must not carry testnet venue addresses (build-time gate).
const VENUES: Record<number, Venue> = IS_MAINNET_BUILD
  ? { 56: VENUE_BSC, 196: VENUE_XLAYER }
  : { 97: VENUE_BSC_TESTNET, 56: VENUE_BSC, 196: VENUE_XLAYER };

export interface ShieldConfig {
  chainId: number;
  nativeSymbol: string;
  routerAddress: string;
  deployBlock: number;
  pancakeV2Router: string;
  wbnb: string;
  mockRouter: string;
  uniswapV3Quoter: string;
  relayerLive: boolean;
}

export function shieldConfig(cfg: ProtocolRuntimeConfig = getRuntimeConfig()): ShieldConfig {
  const net = cfg.network;
  if (!net.shieldRouterAddress)
    throw new Error(`ShieldRouter is not deployed on ${net.id} yet`);
  const v = VENUES[net.chainId];
  if (!v) throw new Error(`No trading venue configured for chain ${net.chainId}`);
  return {
    chainId: net.chainId,
    nativeSymbol: net.nativeSymbol,
    routerAddress: net.shieldRouterAddress,
    deployBlock: net.shieldRouterDeployBlock,
    relayerLive: net.relayerLive,
    ...v,
  };
}

export type ShieldProgress = (label: string) => void;

// ---- chain reads ------------------------------------------------------------

export interface ShieldPoolState {
  nextIndex: number;
  currentRoot: bigint;
  depositsPaused: boolean;
  maxDepositPerTx: bigint;
  channels: Record<number, { adapter: string; kind: number; enabled: boolean }>;
}

export async function fetchShieldState(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<ShieldPoolState> {
  const sc = shieldConfig(cfg);
  const c = new Contract(sc.routerAddress, SHIELD_ROUTER_ABI as unknown as string[], getProvider(cfg));
  const [nextIndex, currentRoot, depositsPaused, maxDepositPerTx] = await Promise.all([
    c.nextIndex(),
    c.currentRoot(),
    c.depositsPaused(),
    c.maxDepositPerTx(),
  ]);
  const channels: ShieldPoolState['channels'] = {};
  for (const id of cfg.chainId === 196 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 101]) {
    try {
      const [adapter, kind, enabled] = await c.channels(id);
      channels[id] = { adapter, kind: Number(kind), enabled: Boolean(enabled) };
    } catch {
      channels[id] = { adapter: ZeroAddress, kind: 0, enabled: false };
    }
  }
  return {
    nextIndex: Number(nextIndex),
    currentRoot: BigInt(currentRoot),
    depositsPaused: Boolean(depositsPaused),
    maxDepositPerTx: BigInt(maxDepositPerTx),
    channels,
  };
}

interface LeafCache { leaves: string[]; lastBlock: number }
const leafCacheMem = new Map<string, LeafCache>();
const leafCacheKey = (cfg: ProtocolRuntimeConfig, router: string) =>
  `unnamed.leaves.v1.${cfg.chainId}.${router.toLowerCase()}`;
function loadLeafCache(cfg: ProtocolRuntimeConfig, router: string): LeafCache | null {
  const key = leafCacheKey(cfg, router);
  const memHit = leafCacheMem.get(key);
  if (memHit) return memHit;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as LeafCache;
      if (Array.isArray(parsed.leaves) && Number.isFinite(parsed.lastBlock)) {
        leafCacheMem.set(key, parsed);
        return parsed;
      }
    }
  } catch { /* storage unavailable / corrupt: rescan */ }
  const seed = cfg.network.leafSeed;
  return seed ? { leaves: [...seed.leaves], lastBlock: seed.lastBlock } : null;
}
function saveLeafCache(cfg: ProtocolRuntimeConfig, router: string, cache: LeafCache): void {
  leafCacheMem.set(leafCacheKey(cfg, router), cache);
  try {
    localStorage.setItem(leafCacheKey(cfg, router), JSON.stringify(cache));
  } catch { /* quota/unavailable: memory cache still serves this session */ }
}

/** All note leaves in index order, scanned from Deposit + NoteMinted. */
export async function fetchShieldLeaves(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<bigint[]> {
  const sc = shieldConfig(cfg);
  // Public RPCs cap eth_getLogs hard (X Layer: ~100 blocks); the BSC
  // relayer maintains the leaf list (GET /relay/leaves). Root is
  // still verified vs chain in freshTree, so a lying relayer cannot
  // pass a wrong tree. The router address is identical on BSC and
  // X Layer, so a relayer answer is only trusted for its own chain:
  // chainId must match when present, and a chainId-less answer is
  // only accepted on BSC (the legacy relayer).
  for (const base of cfg.relayerUrls) {
    try {
      const r = await fetch(base + '/relay/leaves');
      if (!r.ok) continue;
      const j = await r.json();
      const chainOk =
        j.chainId != null ? Number(j.chainId) === cfg.chainId : cfg.chainId === 56 || cfg.chainId === 97;
      if (chainOk && String(j.router).toLowerCase() === sc.routerAddress.toLowerCase() && Array.isArray(j.leaves))
        return j.leaves.map((x: string) => BigInt(x));
    } catch { /* fall through to RPC scan */ }
  }
  // RPC scan, incremental from the cached/seeded leaf list so repeat
  // syncs only cover new blocks (X Layer mints ~1 block/sec).
  const provider = getProvider(cfg);
  const iface = new Interface(SHIELD_ROUTER_ABI as unknown as string[]);
  const head = await provider.getBlockNumber();
  const cached = loadLeafCache(cfg, sc.routerAddress);
  const byIndex = new Map<number, bigint>();
  let from = sc.deployBlock;
  if (cached && cached.lastBlock >= sc.deployBlock && cached.lastBlock <= head) {
    cached.leaves.forEach((leaf, i) => byIndex.set(i, BigInt(leaf)));
    from = cached.lastBlock + 1;
  }
  const topics = [
    iface.getEvent('Deposit')!.topicHash,
    iface.getEvent('NoteMinted')!.topicHash,
  ];
  const CHUNK = cfg.chainId === 196 ? 100 : 200;
  const ranges: [number, number][] = [];
  for (let f = from; f <= head; f += CHUNK) ranges.push([f, Math.min(head, f + CHUNK - 1)]);
  const CONCURRENCY = 8;
  for (let i = 0; i < ranges.length; i += CONCURRENCY) {
    const batch = ranges.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(([f, t]) =>
        provider.getLogs({ address: sc.routerAddress, topics: [topics], fromBlock: f, toBlock: t })
      )
    );
    for (const logs of results) {
      for (const log of logs) {
        const parsed = iface.parseLog(log);
        if (!parsed) continue;
        byIndex.set(Number(parsed.args.index), BigInt(parsed.args.commitment));
      }
    }
  }
  const leaves: bigint[] = [];
  for (let i = 0; i < byIndex.size; i++) {
    const leaf = byIndex.get(i);
    if (leaf == null) throw new Error(`leaf scan gap at index ${i} — RPC syncing, retry`);
    leaves.push(leaf);
  }
  saveLeafCache(cfg, sc.routerAddress, { leaves: leaves.map(String), lastBlock: head });
  return leaves;
}

async function freshTree(cfg: ProtocolRuntimeConfig): Promise<ShieldMerkleTree> {
  const [leaves, state] = await Promise.all([fetchShieldLeaves(cfg), fetchShieldState(cfg)]);
  if (leaves.length !== state.nextIndex)
    throw new Error(
      `Leaf list incomplete (${leaves.length}/${state.nextIndex}) — RPC still syncing, retry in a few seconds`
    );
  const tree = new ShieldMerkleTree(leaves);
  if (tree.root() !== state.currentRoot)
    throw new Error('Local Merkle root does not match chain — data source out of sync, retry');
  reconcileShieldIndices(leaves, cfg.chainId, shieldConfig(cfg).routerAddress);
  return tree;
}

/** Fill in tree indices for local notes by commitment match.
 *  Scoped to one chain+pool: a BSC leaf list must never stamp
 *  indices onto X Layer notes (same router address, different tree). */
export function reconcileShieldIndices(leaves: bigint[], chainId = 56, routerAddress?: string): void {
  const idx = new Map(leaves.map((l, i) => [l.toString(), i]));
  const notes = loadShieldNotes();
  let changed = false;
  for (const n of notes) {
    if (shieldNoteChainId(n) !== chainId) continue;
    if (routerAddress && n.routerAddress !== routerAddress.toLowerCase()) continue;
    const i = idx.get(n.commitment);
    if (i != null && n.index !== i) {
      n.index = i;
      changed = true;
    }
    if (i != null && n.status === 'pending') {
      n.status = 'unspent';
      changed = true;
    }
  }
  if (changed) saveShieldNotes(notes);
}

export interface TokenInfo {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  blocked: boolean;
}

export async function fetchTokenInfo(
  token: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<TokenInfo> {
  if (!isAddress(token)) throw new Error('Not a valid contract address');
  const address = getAddress(token);
  const provider = getProvider(cfg);
  const erc = new Contract(address, ERC20_ABI as unknown as string[], provider);
  const sc = shieldConfig(cfg);
  const router = new Contract(sc.routerAddress, SHIELD_ROUTER_ABI as unknown as string[], provider);
  const [symbol, name, decimals, blocked] = await Promise.all([
    erc.symbol().catch(() => '???'),
    erc.name().catch(() => ''),
    erc.decimals().catch(() => 18),
    router.tokenBlocked(address).catch(() => false),
  ]);
  return { address, symbol: String(symbol), name: String(name), decimals: Number(decimals), blocked: Boolean(blocked) };
}

export interface ShieldQuote {
  channelId: number;
  channelLabel: string;
  /** Gross output before our 1% fee (buy: tokens; sell: BNB wei). */
  grossOut: bigint;
  /** Net credited to the output note after the 1% fee (sell side). */
  netOut: bigint;
  feeWei: bigint;
  /** Route payload bound into the proof (routeHash). Channel 4
   *  (multi-hop, non-BNB-paired / coin-stock memes) encodes the hop
   *  path here; channels 1/3/101 use '0x'. Must pass through proof
   *  generation and submission unchanged. */
  extraData: string;
  /** Estimated price impact % vs a 1%-size reference quote on the
   *  same route; null/absent when it cannot be measured honestly. */
  priceImpactPct?: number | null;
}

async function quoteViaApi(
  args: { token: string; isBuy: boolean; amountIn: bigint; slippageBps?: number },
  cfg: ProtocolRuntimeConfig
): Promise<ShieldQuote | null> {
  const sc = shieldConfig(cfg);
  const token = getAddress(args.token);
  const qs =
    `token=${token}&side=${args.isBuy ? 'buy' : 'sell'}` +
    `&amountInWei=${args.amountIn.toString()}` +
    `&slippageBps=${Math.max(0, Math.min(5000, Math.round(args.slippageBps ?? 500)))}` +
    `&chainId=${cfg.chainId}`;
  for (const base of cfg.relayerUrls) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20000);
      const r = await fetch(`${base.replace(/\/+$/, '')}/v1/quote?${qs}`, {
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) continue;
      // Never trust a quote for another pool/token than asked. Router
      // address is identical on BSC/X Layer, so chainId must match
      // too (a chainId-less answer is only trusted on BSC).
      if (String(j.router).toLowerCase() !== sc.routerAddress.toLowerCase()) continue;
      if (j.chainId != null ? Number(j.chainId) !== cfg.chainId : cfg.chainId === 196) continue;
      if (String(j.token).toLowerCase() !== token.toLowerCase()) continue;
      const netOut = BigInt(j.estimatedOutWei);
      const feeWei = BigInt(j.serviceFeeWei);
      const channelId = Number(j.channelId);
      const extraData = String(j.extraData ?? '0x');
      if (netOut <= 0n || !Number.isInteger(channelId) || !/^0x([0-9a-fA-F]{2})*$/.test(extraData))
        continue;
      return {
        channelId,
        channelLabel: String(j.route || `Channel ${channelId}`),
        grossOut: args.isBuy ? netOut : netOut + feeWei,
        netOut,
        feeWei,
        extraData,
      };
    } catch {
      /* try next relayer, then on-chain fallback */
    }
  }
  return null;
}

/**
 * Quote + route via the public API (GET /v1/quote on the relayer):
 * PancakeSwap V2 (ch1), flap Portal (ch3) and multi-hop (ch4, for
 * non-BNB-paired coin-stock memes) are quoted server-side and the
 * best net route wins, with its extraData hop path returned for the
 * proof. Falls back to direct on-chain V2/mock quoting if the API
 * is unreachable, so plain BNB-paired tokens still trade offline.
 */
const UNISWAP_V3_QUOTER_ABI = [
  'function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)',
] as const;
const UNISWAP_V3_FEE_TIERS = [100, 500, 3000, 10000] as const;

/** X Layer quote: Uniswap V3 QuoterV2 across the four fee tiers,
 *  WOKB-paired only (multi-hop is phase 2 — a token with no WOKB
 *  pool honestly quotes as no-route). extraData binds the fee tier
 *  into the proof routeHash, exactly as UniswapV3Adapter decodes. */
async function quoteUniswapV3(
  args: { token: string; isBuy: boolean; amountIn: bigint },
  cfg: ProtocolRuntimeConfig
): Promise<ShieldQuote> {
  const sc = shieldConfig(cfg);
  const provider = getProvider(cfg);
  const state = await fetchShieldState(cfg);
  if (!state.channels[1]?.enabled)
    throw new Error('Uniswap V3 channel is not enabled on-chain yet');
  const token = getAddress(args.token);
  if (token.toLowerCase() === sc.wbnb.toLowerCase())
    throw new Error('That is WOKB itself — deposit OKB instead of buying it');
  const feeWei = args.isBuy ? (args.amountIn * 100n) / 10000n : 0n;
  const swapIn = args.isBuy ? args.amountIn - feeWei : args.amountIn;
  const quoter = new Contract(sc.uniswapV3Quoter, UNISWAP_V3_QUOTER_ABI as unknown as string[], provider);
  const tokenIn = args.isBuy ? sc.wbnb : token;
  const tokenOut = args.isBuy ? token : sc.wbnb;
  let best: { feeTier: number; grossOut: bigint } | null = null;
  const errors: string[] = [];
  await Promise.all(
    UNISWAP_V3_FEE_TIERS.map(async (feeTier) => {
      try {
        const r = await quoter.quoteExactInputSingle.staticCall({
          tokenIn,
          tokenOut,
          amountIn: swapIn,
          fee: feeTier,
          sqrtPriceLimitX96: 0n,
        });
        const grossOut = BigInt(r[0]);
        if (grossOut > 0n && (!best || grossOut > best.grossOut)) best = { feeTier, grossOut };
      } catch (e) {
        errors.push(`${feeTier}: ${(e as Error).message.slice(0, 60)}`);
      }
    })
  );
  if (!best)
    throw new Error(
      'No Uniswap V3 route for this token on X Layer (needs a WOKB pool with liquidity). ' +
        'Multi-hop routing is not live yet.'
    );
  const { feeTier, grossOut } = best as { feeTier: number; grossOut: bigint };
  const sellFee = args.isBuy ? 0n : (grossOut * 100n) / 10000n;
  return {
    channelId: 1,
    channelLabel: `Uniswap V3 · ${(feeTier / 10000).toFixed(2)}% pool`,
    grossOut,
    netOut: args.isBuy ? grossOut : grossOut - sellFee,
    feeWei: args.isBuy ? feeWei : sellFee,
    extraData: AbiCoder.defaultAbiCoder().encode(['uint24'], [feeTier]),
  };
}

async function quoteShieldTradeInner(args: {
  token: string;
  isBuy: boolean;
  amountIn: bigint; // buy: BNB wei spent from note; sell: token base units
  slippageBps?: number;
  cfg?: ProtocolRuntimeConfig;
}): Promise<ShieldQuote> {
  const cfg = args.cfg ?? getRuntimeConfig();
  if (cfg.chainId === 196) { const api = await quoteViaApi(args, cfg).catch(() => null); if (api) return api; return quoteUniswapV3(args, cfg); }
  const apiQuote = await quoteViaApi(args, cfg).catch(() => null);
  if (apiQuote) return apiQuote;
  const sc = shieldConfig(cfg);
  const provider = getProvider(cfg);
  const state = await fetchShieldState(cfg);
  const token = getAddress(args.token);
  // Buy: fee comes off the BNB input before the swap. Sell: fee off gross.
  const feeWei = args.isBuy ? (args.amountIn * 100n) / 10000n : 0n;
  const swapIn = args.isBuy ? args.amountIn - feeWei : args.amountIn;
  const candidates: { id: number; label: string; router: string }[] = [];
  if (state.channels[1]?.enabled && sc.pancakeV2Router)
    candidates.push({ id: 1, label: 'PancakeSwap V2', router: sc.pancakeV2Router });
  if (state.channels[101]?.enabled && sc.mockRouter)
    candidates.push({ id: 101, label: 'Mock pool', router: sc.mockRouter });
  if (!candidates.length) throw new Error('No trading channel is enabled on-chain yet');
  let best: ShieldQuote | null = null;
  let lastErr: Error | null = null;
  for (const cand of candidates) {
    try {
      const r = new Contract(cand.router, V2_ROUTER_ABI as unknown as string[], provider);
      const path = args.isBuy ? [sc.wbnb, token] : [token, sc.wbnb];
      const amounts: bigint[] = await r.getAmountsOut(swapIn, path);
      const grossOut = BigInt(amounts[amounts.length - 1]);
      if (grossOut <= 0n) continue;
      const sellFee = args.isBuy ? 0n : (grossOut * 100n) / 10000n;
      const quote: ShieldQuote = {
        channelId: cand.id,
        channelLabel: cand.label,
        grossOut,
        netOut: args.isBuy ? grossOut : grossOut - sellFee,
        feeWei: args.isBuy ? feeWei : sellFee,
        extraData: '0x',
      };
      if (!best || quote.netOut > best.netOut) best = quote;
    } catch (e) {
      lastErr = e as Error;
    }
  }
  if (!best)
    throw new Error(
      'No route for this token on the enabled channels (no PancakeSwap pair found). ' +
        (lastErr ? `Router said: ${lastErr.message.slice(0, 120)}` : '')
    );
  return best;
}


/** Quote with optional price-impact estimate. Impact is measured, not
 *  invented: unit output at the requested size vs unit output of a
 *  1%-size reference quote on the same channel. If the reference
 *  quote fails or routes elsewhere, impact is null (UI says so). */
export async function quoteShieldTrade(args: {
  token: string;
  isBuy: boolean;
  amountIn: bigint;
  slippageBps?: number;
  cfg?: ProtocolRuntimeConfig;
  withImpact?: boolean;
}): Promise<ShieldQuote> {
  const quote = await quoteShieldTradeInner(args);
  if (!args.withImpact || args.amountIn <= 0n) return quote;
  const refAmt = args.amountIn / 100n;
  if (refAmt <= 0n) return { ...quote, priceImpactPct: null };
  try {
    const ref = await quoteShieldTradeInner({ ...args, amountIn: refAmt });
    if (ref.channelId !== quote.channelId || ref.netOut <= 0n)
      return { ...quote, priceImpactPct: null };
    const unit = Number(quote.netOut) / Number(args.amountIn);
    const refUnit = Number(ref.netOut) / Number(refAmt);
    if (!Number.isFinite(unit) || !Number.isFinite(refUnit) || refUnit <= 0)
      return { ...quote, priceImpactPct: null };
    const impact = Math.max(0, (1 - unit / refUnit) * 100);
    return { ...quote, priceImpactPct: impact };
  } catch {
    return { ...quote, priceImpactPct: null };
  }
}

// ---- local proving ----------------------------------------------------------

async function proveMulti(
  kind: 'spendMulti' | 'withdrawMulti',
  input: Record<string, string | string[]>,
  cfg: ProtocolRuntimeConfig,
  onProgress?: ShieldProgress
): Promise<{ proof16: string[]; publicSignals: string[] }> {
  const requests =
    kind === 'spendMulti'
      ? [
          { url: cfg.circuits.spendMultiWasmUrl, label: 'trade wasm' },
          { url: cfg.circuits.spendMultiZkeyUrl, label: 'trade zkey' },
        ]
      : [
          { url: cfg.circuits.withdrawMultiWasmUrl, label: 'withdraw wasm' },
          { url: cfg.circuits.withdrawMultiZkeyUrl, label: 'withdraw zkey' },
        ];
  const [wasm, zkey] = await loadArtifacts(requests, (label) => onProgress?.(label));
  onProgress?.('Generating ZK proof locally…');
  const snarkjs = (await import('snarkjs')) as unknown as {
    groth16: {
      fullProve: (
        input: Record<string, string | string[]>,
        wasm: Uint8Array,
        zkey: Uint8Array
      ) => Promise<{ proof: unknown; publicSignals: string[] }>;
      exportSolidityCallData: (proof: unknown, publicSignals: string[]) => Promise<string>;
    };
  };
  let proof: unknown;
  let publicSignals: string[];
  try {
    ({ proof, publicSignals } = await snarkjs.groth16.fullProve(input, wasm, zkey));
  } finally {
    releaseArtifactMemory(requests.map((r) => r.url));
  }
  const calldata = await snarkjs.groth16.exportSolidityCallData(proof, publicSignals);
  const parsed = JSON.parse('[' + calldata + ']') as [string[], string[], string[], string[]];
  return { proof16: [...parsed[0], ...parsed[1], ...parsed[2]], publicSignals: parsed[3] };
}

// ---- submission (relayer first, wallet self-submit fallback) ----------------

export interface SubmitResult {
  txHash: string;
  via: 'relayer' | 'wallet';
}

async function submitShield(args: {
  cfg: ProtocolRuntimeConfig;
  kind: 'trade' | 'withdraw';
  payload: Record<string, unknown>;
  selfSubmitProvider: Eip1193Provider | null;
  callWallet: (
    contract: Contract,
    overrides?: { gasLimit: bigint }
  ) => Promise<{ hash: string; wait: () => Promise<unknown> }>;
  onProgress?: ShieldProgress;
}): Promise<SubmitResult> {
  const sc = shieldConfig(args.cfg);
  const relayerErrs: string[] = [];
  // relayerLive is per-chain truth from config (X Layer: not live yet),
  // not "a URL is configured" — quote URLs exist there for read-only
  // pricing. A non-null selfSubmitProvider means the user explicitly
  // chose wallet self-submit (or it is forced): never route that
  // through the relayer behind their back.
  const useRelayer = sc.relayerLive && !args.selfSubmitProvider;
  if (!useRelayer && !args.selfSubmitProvider)
    throw new PlainError(
      'relayer',
      'relayer unavailable',
      args.cfg.chainId === 196
        ? 'X Layer relayer is not live yet — enable wallet self-submit (your wallet address will be public next to the trade)'
        : 'no relayer configured'
    );
  for (const base of useRelayer ? args.cfg.relayerUrls : []) {
    let res: Response;
    try {
      args.onProgress?.('Submitting via relayer…');
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 90_000);
      try {
        res = await fetch(`${base}/relay/${args.kind}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ routerAddress: sc.routerAddress, chainId: args.cfg.chainId, ...args.payload }),
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (e) {
      // Network drop / timeout AFTER the request left: the relayer may
      // already have broadcast. Outcome unknown — do NOT try another
      // relayer or wallet self-submit with the same proof.
      console.error('[unnamed] relayer submit ambiguous', base, e);
      throw new PlainError('unknown', 'relayer submit timeout — outcome unknown');
    }
    const body = (await res.json().catch(() => ({}))) as {
      txHash?: string;
      error?: string;
      code?: string;
    };
    if (res.ok && body.txHash) return { txHash: body.txHash, via: 'relayer' };
    // 502/504 from a proxy can also mean "broadcast, response lost".
    if (res.status === 502 || res.status === 504)
      throw new PlainError('unknown', 'relayer submit ambiguous — outcome unknown');
    // Deterministic rejection (bad proof / slippage / not ready):
    // nothing broadcast, safe to try the next relayer. Keep every
    // reason; the FIRST (main relayer) is the one shown.
    relayerErrs.push(`${base}: ${body.error || `relayer HTTP ${res.status}`}`);
    console.error('[unnamed] relayer submit rejected', base, res.status, body);
  }
  if (!args.selfSubmitProvider)
    throw new PlainError(
      'relayer',
      'relayer unavailable',
      (relayerErrs[0] ?? 'no relayer configured').slice(0, 160)
    );
  args.onProgress?.('Submitting from your wallet…');
  const provider = new BrowserProvider(args.selfSubmitProvider as never);
  const walletChainId = Number((await provider.getNetwork()).chainId);
  if (walletChainId !== args.cfg.chainId)
    throw new Error(
      `Wallet is on chain ${walletChainId}; switch it to ${args.cfg.network.chainName} (${args.cfg.chainId}) first`
    );
  const signer = await provider.getSigner();
  const contract = new Contract(sc.routerAddress, SHIELD_ROUTER_ABI as unknown as string[], signer);
  let tx: { hash: string; wait: () => Promise<unknown> };
  try {
    tx = await args.callWallet(contract);
  } catch (e) {
    // Wallet/RPC gas estimation can fail before broadcast even when the
    // call itself is valid (seen on deposit 2026-12-21). Nothing was
    // sent, so retry once with a fixed ceiling: proof verify + tree
    // insert measured ~2.4M gas for trade, less for withdraw; the
    // sender only pays gas actually used.
    if (!isEstimateFailure(e)) throw e;
    console.error('[unnamed] wallet estimate failed, retrying with fixed gasLimit', e);
    args.onProgress?.('钱包估算手续费失败，改用固定手续费上限重试，请在钱包确认…');
    tx = await args.callWallet(contract, { gasLimit: 3_000_000n });
  }
  const receipt = (await tx.wait().catch(() => null)) as { status?: number } | null;
  if (!receipt) {
    const err = new PlainError('unknown', 'broadcast, receipt not confirmed in time');
    (err as { txHash?: string }).txHash = tx.hash;
    throw err;
  }
  if (receipt.status === 0) {
    const err = new PlainError('mined-reverted', 'Transaction reverted on-chain');
    (err as { txHash?: string }).txHash = tx.hash;
    throw err;
  }
  return { txHash: tx.hash, via: 'wallet' };
}

async function receiptEvents(
  cfg: ProtocolRuntimeConfig,
  txHash: string
): Promise<{ name: string; args: Record<string, unknown> }[]> {
  const provider = getProvider(cfg);
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt) throw new Error('Transaction receipt not found yet — check the explorer, then resync');
  if (receipt.status !== 1) throw new Error('Transaction reverted on-chain');
  const iface = new Interface(SHIELD_ROUTER_ABI as unknown as string[]);
  const out: { name: string; args: Record<string, unknown> }[] = [];
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed) out.push({ name: parsed.name, args: parsed.args as unknown as Record<string, unknown> });
    } catch {
      /* other contracts' logs */
    }
  }
  return out;
}

// ---- note selection / balances ----------------------------------------------

export function shieldBalances(routerAddress: string, chainId = 56): {
  bnbWei: bigint;
  tokens: { token: string; symbol: string; decimals: number; amount: bigint }[];
  notes: ShieldNote[];
} {
  const notes = loadShieldNotes().filter(
    (n) =>
      shieldNoteChainId(n) === chainId &&
      n.routerAddress === routerAddress.toLowerCase() &&
      n.status === 'unspent'
  );
  let bnbWei = 0n;
  const byToken = new Map<string, { token: string; symbol: string; decimals: number; amount: bigint }>();
  for (const n of notes) {
    if (!n.token) bnbWei += BigInt(n.amount);
    else {
      const cur = byToken.get(n.token) ?? {
        token: n.token,
        symbol: n.symbol ?? '???',
        decimals: n.decimals ?? 18,
        amount: 0n,
      };
      cur.amount += BigInt(n.amount);
      byToken.set(n.token, cur);
    }
  }
  return { bnbWei, tokens: [...byToken.values()], notes };
}

/** Smallest single note covering the amount (notes cannot merge in V1). */
export function pickShieldNote(
  routerAddress: string,
  token: string | null,
  amount: bigint,
  chainId = 56
): ShieldNote | null {
  const want = token ? token.toLowerCase() : null;
  return (
    loadShieldNotes()
      .filter(
        (n) =>
          shieldNoteChainId(n) === chainId &&
          n.routerAddress === routerAddress.toLowerCase() &&
          n.status === 'unspent' &&
          n.index != null &&
          (n.token ?? null) === want &&
          BigInt(n.amount) >= amount
      )
      .sort((a, b) => (BigInt(a.amount) < BigInt(b.amount) ? -1 : 1))[0] ?? null
  );
}

// ---- flows ------------------------------------------------------------------

export async function shieldDeposit(args: {
  walletProvider: Eip1193Provider;
  account: string;
  amountWei: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: ShieldProgress;
}): Promise<{ txHash: string; note: ShieldNote }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  const sc = shieldConfig(cfg);
  const state = await fetchShieldState(cfg);
  if (state.depositsPaused) throw new Error('Deposits are paused by the protocol owner');
  // maxDepositPerTx == 0 means deposits are uncapped (any amount).
  if (state.maxDepositPerTx > 0n && args.amountWei > state.maxDepositPerTx)
    throw new Error('Amount exceeds the per-deposit cap');
  const salt = getOrCreateSalt(args.account, cfg.chainId);
  const note = makeDepositNote({
    chainId: cfg.chainId,
    routerAddress: sc.routerAddress,
    depositor: args.account,
    amountWei: args.amountWei,
    originSalt: salt,
  });
  // Persist the secret BEFORE sending funds; abort if storage fails.
  saveShieldNotes([...loadShieldNotes(), note]);
  await flushVaultPersist();
  const oid = ownerId(BigInt(note.ownerSecret));
  const blinding = BigInt(note.blinding);
  // Preflight on the public read RPC (not the wallet's node): simulate
  // the exact call and estimate gas. 2026-12-21 a valid 0.05 BNB
  // deposit died in the wallet's estimateGas ("missing revert data")
  // while the same calldata simulated fine on a public RPC — so a
  // wallet-side estimate failure must not block a valid deposit.
  // Measured deposit gas on mainnet: 1,026,590 (tree insert dominates).
  const DEPOSIT_GAS_FALLBACK = 1_300_000n; // ~27% headroom over measured
  let preflightGas: bigint | null = null;
  try {
    const read = getProvider(cfg);
    const iface = new Interface(SHIELD_ROUTER_ABI as unknown as string[]);
    const data = iface.encodeFunctionData('deposit', [oid, blinding]);
    const callReq = {
      from: args.account,
      to: sc.routerAddress,
      data,
      value: args.amountWei,
    };
    await read.call(callReq); // throws if the contract would revert
    preflightGas = await read.estimateGas(callReq).catch(() => null);
    // Balance must cover amount + gas, not just the amount.
    const [balance, feeData] = await Promise.all([
      read.getBalance(args.account),
      read.getFeeData().catch(() => null),
    ]);
    const gasPrice = feeData?.gasPrice ?? feeData?.maxFeePerGas ?? 0n;
    const gasNeeded = (preflightGas ?? DEPOSIT_GAS_FALLBACK) * gasPrice;
    if (balance < args.amountWei + gasNeeded)
      throw new PlainError('insufficient', 'balance below amount + gas');
  } catch (e) {
    if (e instanceof PlainError) throw e;
    console.error('[unnamed] deposit preflight failed', e);
    // A revert in simulation means the real tx would revert too;
    // network trouble during preflight is not proof of that — only
    // block on an actual revert, otherwise let the wallet try.
    const msg = String((e as Error)?.message ?? e).toLowerCase();
    if (msg.includes('insufficient')) throw new PlainError('insufficient', 'preflight insufficient');
    if (msg.includes('revert') || msg.includes('call_exception'))
      throw new PlainError('reverted', 'deposit preflight reverted');
  }
  args.onProgress?.('Confirm the deposit in your wallet…');
  const provider = new BrowserProvider(args.walletProvider as never);
  const walletChainId = Number((await provider.getNetwork()).chainId);
  if (walletChainId !== cfg.chainId)
    throw new Error(
      `Wallet is on chain ${walletChainId}; switch it to ${cfg.network.chainName} (${cfg.chainId}) first`
    );
  const signer = await provider.getSigner();
  const contract = new Contract(sc.routerAddress, SHIELD_ROUTER_ABI as unknown as string[], signer);
  let tx: { hash: string; wait: () => Promise<unknown> };
  try {
    tx = await contract.deposit(oid, blinding, { value: args.amountWei });
  } catch (e) {
    if (!isEstimateFailure(e)) throw e;
    // Nothing was broadcast; retry once with a fixed gasLimit so the
    // wallet skips its broken estimation. Sender pays gas used only.
    console.error('[unnamed] wallet estimate failed, retrying deposit with fixed gasLimit', e);
    const gasLimit =
      preflightGas != null
        ? (preflightGas * 120n) / 100n > DEPOSIT_GAS_FALLBACK
          ? (preflightGas * 120n) / 100n
          : DEPOSIT_GAS_FALLBACK
        : DEPOSIT_GAS_FALLBACK;
    args.onProgress?.('钱包估算手续费失败，改用固定手续费上限重试，请在钱包确认…');
    tx = await contract.deposit(oid, blinding, { value: args.amountWei, gasLimit });
  }
  const receipt = await tx.wait();
  const events = await receiptEvents(cfg, tx.hash).catch(() => []);
  const dep = events.find((e) => e.name === 'Deposit');
  const notes = loadShieldNotes().map((n) =>
    n.id === note.id
      ? { ...n, index: dep ? Number(dep.args.index) : n.index, status: 'unspent' as const }
      : n
  );
  saveShieldNotes(notes);
  await flushVaultPersist();
  void receipt;
  return { txHash: tx.hash, note: notes.find((n) => n.id === note.id) ?? note };
}

export async function shieldTrade(args: {
  token: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
  isBuy: boolean;
  amountIn: bigint;
  quote: ShieldQuote;
  slippageBps: number;
  selfSubmitProvider: Eip1193Provider | null;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: ShieldProgress;
  /** Forced-route requote for split chunks (e.g. launchpad curve
   *  channel). Default: public quote API routing. */
  requote?: (amountIn: bigint) => Promise<ShieldQuote>;
}): Promise<{ txHash: string; txHashes: string[]; via: 'relayer' | 'wallet'; amountY: bigint; fee: bigint }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  const sc = shieldConfig(cfg);
  const token = getAddress(args.token);
  // Note-merge buy/sell: one proof spends one note, so an amount
  // bigger than every single note (balance split across small notes)
  // is split into chunk trades spending exactly amountIn in total.
  // Prefer one covering note; otherwise largest notes first.
  const want = args.isBuy ? null : token.toLowerCase();
  const available = loadShieldNotes().filter(
    (n) => shieldNoteChainId(n) === cfg.chainId &&
      n.routerAddress === sc.routerAddress.toLowerCase() && n.status === 'unspent' &&
      n.index != null && (n.token ?? null) === want && BigInt(n.amount) > 0n
  );
  const total = available.reduce((a, n) => a + BigInt(n.amount), 0n);
  if (total < args.amountIn)
    throw new Error(args.isBuy ? `隐私 ${cfg.nativeSymbol} 不足，先充值` : '该代币持仓不足');
  const covering = available.filter((n) => BigInt(n.amount) >= args.amountIn)
    .sort((a, b) => (BigInt(a.amount) < BigInt(b.amount) ? -1 : 1))[0];
  const plan: { note: ShieldNote; amount: bigint }[] = [];
  if (covering) plan.push({ note: covering, amount: args.amountIn });
  else {
    let remaining = args.amountIn;
    for (const note of [...available].sort((a, b) => (BigInt(a.amount) > BigInt(b.amount) ? -1 : 1))) {
      if (remaining <= 0n || plan.length >= 8) break;
      const amount = BigInt(note.amount) < remaining ? BigInt(note.amount) : remaining;
      plan.push({ note, amount });
      remaining -= amount;
    }
    if (remaining > 0n)
      throw new Error('票据太碎了（拆在太多小票据里），先提现再重新充值合并，或减小金额');
  }

  const txHashes: string[] = [];
  let via: 'relayer' | 'wallet' = 'relayer';
  let amountYTotal = 0n;
  let feeTotal = 0n;
  for (let i = 0; i < plan.length; i++) {
    const { note, amount } = plan[i];
    try {
      // Single chunk reuses the caller's fresh quote; split chunks
      // re-quote each chunk amount right before proving.
      const quote = plan.length === 1
        ? args.quote
        : args.requote
          ? await args.requote(amount)
          : await quoteShieldTrade({
              token, isBuy: args.isBuy, amountIn: amount,
              slippageBps: args.slippageBps, cfg,
            });
      const label = plan.length > 1 ? `${args.isBuy ? '买入' : '卖出'} ${i + 1}/${plan.length}：` : '';
      const r = await shieldTradeChunk({
        ...args, cfg, token, note, amountIn: amount, quote,
        onProgress: (m) => args.onProgress?.(label + m),
      });
      txHashes.push(r.txHash); via = r.via;
      amountYTotal += r.amountY; feeTotal += r.fee;
    } catch (e) {
      if (txHashes.length)
        throw new Error(
          `已成交 ${txHashes.length}/${plan.length} 笔，剩余失败（那部分钱没扣）：${(e as Error).message}`
        );
      throw e;
    }
  }
  return { txHash: txHashes[txHashes.length - 1], txHashes, via, amountY: amountYTotal, fee: feeTotal };
}

async function shieldTradeChunk(args: {
  token: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
  isBuy: boolean;
  amountIn: bigint;
  quote: ShieldQuote;
  slippageBps: number;
  selfSubmitProvider: Eip1193Provider | null;
  cfg: ProtocolRuntimeConfig;
  note: ShieldNote;
  onProgress?: ShieldProgress;
}): Promise<{ txHash: string; via: 'relayer' | 'wallet'; amountY: bigint; fee: bigint }> {
  const cfg = args.cfg;
  const token = args.token;
  const note = args.note;
  const minAmountOut =
    (args.quote.netOut * BigInt(10000 - args.slippageBps)) / 10000n;
  if (minAmountOut <= 0n) throw new Error('Quote too small');
  args.onProgress?.('Syncing note tree…');
  const tree = await freshTree(cfg);
  // Multi-hop (ch4) hop path from the quote; '0x' for direct routes.
  const extraData = args.quote.extraData ?? '0x';
  const routeHash = BigInt(keccak256(extraData)) % FIELD_R;
  const built = buildTradeInput({
    note,
    tree,
    amountX: args.amountIn,
    tokenOut: args.isBuy ? token : null,
    tokenOutSymbol: args.isBuy ? args.tokenSymbol : undefined,
    tokenOutDecimals: args.isBuy ? args.tokenDecimals : undefined,
    channelId: BigInt(args.quote.channelId),
    routeHash,
    minAmountOut,
  });
  const pending: ShieldPendingOp = {
    id: built.changeNote.id + '-op',
    kind: 'trade',
    chainId: cfg.chainId,
    routerAddress: shieldConfig(cfg).routerAddress.toLowerCase(),
    createdAt: Date.now(),
    spentNoteId: note.id,
    changeNote: built.changeNote,
    outTemplate: built.outTemplate,
    txHash: null,
  };
  saveShieldPending([...loadShieldPending(), pending]);
  await flushVaultPersist();
  const { proof16, publicSignals } = await proveMulti('spendMulti', built.input, cfg, args.onProgress);
  const payload = {
    proof: proof16,
    publicSignals,
    token,
    minAmountOut: minAmountOut.toString(),
    outOwnerId: built.outOwnerId.toString(),
    outBlinding: built.outBlinding.toString(),
    extraData,
  };
  const submitted = await submitShield({
    cfg,
    kind: 'trade',
    payload,
    selfSubmitProvider: args.selfSubmitProvider,
    onProgress: args.onProgress,
    callWallet: (contract, overrides) =>
      contract.trade(
        proof16.map(BigInt),
        publicSignals.map(BigInt),
        token,
        minAmountOut,
        built.outOwnerId,
        built.outBlinding,
        extraData,
        overrides ?? {}
      ),
  });
  const events = await receiptEvents(cfg, submitted.txHash);
  const tradeEv = events.find((e) => e.name === 'Trade');
  const minted = events.filter((e) => e.name === 'NoteMinted');
  if (!tradeEv || minted.length < 2) throw new Error('Trade event missing — resync notes');
  const amountY = BigInt(tradeEv.args.amountY as bigint);
  const fee = BigInt(tradeEv.args.fee as bigint);
  const changeNote: ShieldNote = {
    ...built.changeNote,
    index: Number(minted[0].args.index),
    status: 'unspent',
  };
  const outNote = finalizeOutNote(built.outTemplate, amountY, Number(minted[1].args.index));
  const notes = loadShieldNotes()
    .map((n) => (n.id === note.id ? { ...n, status: 'spent' as const } : n))
    .concat([changeNote, outNote]);
  saveShieldNotes(notes);
  saveShieldPending(loadShieldPending().filter((o) => o.id !== pending.id));
  await flushVaultPersist();
  return { txHash: submitted.txHash, via: submitted.via, amountY, fee };
}

export async function shieldWithdraw(args: {
  account: string;
  recipient?: string;
  token?: string | null;
  amount: bigint;
  selfSubmitProvider: Eip1193Provider | null;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: ShieldProgress;
}): Promise<{ txHash: string; txHashes: string[]; via: 'relayer' | 'wallet' }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  const sc = shieldConfig(cfg);
  const token = args.token ? getAddress(args.token) : null;
  if (args.amount <= 0n) throw new Error('提现金额必须大于 0');
  let recipient: string;
  try { recipient = getAddress((args.recipient ?? args.account).trim()); }
  catch { throw new Error('收款地址不是有效的 0x 地址'); }
  if (recipient === ZeroAddress) throw new Error('收款地址不是有效的 0x 地址');

  // Notes cannot merge in one proof, so split across notes sequentially.
  // Prefer one covering note; otherwise consume largest notes first.
  const want = token ? token.toLowerCase() : null;
  const available = loadShieldNotes().filter(n =>
    shieldNoteChainId(n) === cfg.chainId &&
    n.routerAddress === sc.routerAddress.toLowerCase() && n.status === 'unspent' &&
    n.index != null && (n.token ?? null) === want && BigInt(n.amount) > 0n);
  const total = available.reduce((a,n)=>a+BigInt(n.amount),0n);
  if (total < args.amount) throw new Error('隐私余额不足，无法提现这个金额');
  const covering = available.filter(n=>BigInt(n.amount)>=args.amount)
    .sort((a,b)=>BigInt(a.amount)<BigInt(b.amount)?-1:1)[0];
  const plan: {note: ShieldNote; amount: bigint}[] = [];
  if (covering) plan.push({note: covering, amount: args.amount});
  else {
    let remaining = args.amount;
    for (const note of [...available].sort((a,b)=>BigInt(a.amount)>BigInt(b.amount)?-1:1)) {
      if (remaining<=0n) break;
      const amount = BigInt(note.amount) < remaining ? BigInt(note.amount) : remaining;
      plan.push({note, amount}); remaining -= amount;
    }
  }

  const txHashes: string[] = [];
  let via: 'relayer'|'wallet' = 'relayer';
  let completed = 0n;
  for (let i=0;i<plan.length;i++) {
    const {note, amount} = plan[i];
    try {
      args.onProgress?.(plan.length>1 ? `提现 ${i+1}/${plan.length}：同步票据…` : 'Syncing note tree…');
      const tree = await freshTree(cfg);
      const built = buildWithdrawInput({ note, tree, recipient, amountW: amount });
      const pending: ShieldPendingOp = {
        id: note.id + '-wd-' + Date.now().toString(36) + '-' + i,
        kind: 'withdraw', chainId: cfg.chainId, routerAddress: sc.routerAddress.toLowerCase(),
        createdAt: Date.now(), spentNoteId: note.id,
        changeNote: built.changeNote ?? note, outTemplate: null, txHash: null,
      };
      saveShieldPending([...loadShieldPending(), pending]);
      await flushVaultPersist();
      const { proof16, publicSignals } = await proveMulti('withdrawMulti', built.input, cfg, args.onProgress);
      // BNB withdraw: token must be the zero address, never null —
      // the relayer ABI-encodes it and ethers rejects null with
      // "invalid address" (2026-12-21 cross-chain step-1 failure).
      const payload = { proof: proof16, publicSignals, token: token ?? ZeroAddress, recipient, amountW: amount.toString() };
      const submitted = await submitShield({
        cfg, kind: 'withdraw', payload, selfSubmitProvider: args.selfSubmitProvider,
        onProgress: args.onProgress,
        callWallet: (contract, overrides) => contract.withdraw(proof16.map(BigInt), publicSignals.map(BigInt), token ?? ZeroAddress, recipient, amount, overrides ?? {}),
      });
      const events = await receiptEvents(cfg, submitted.txHash);
      const minted = events.filter((e) => e.name === 'NoteMinted');
      const notes = loadShieldNotes().map((n) => n.id === note.id ? { ...n, status: 'spent' as const } : n);
      if (built.changeNote) notes.push({ ...built.changeNote, index: minted.length ? Number(minted[0].args.index) : null, status: minted.length ? 'unspent' : 'pending' });
      saveShieldNotes(notes);
      saveShieldPending(loadShieldPending().filter((o) => o.id !== pending.id));
      await flushVaultPersist();
      txHashes.push(submitted.txHash); via = submitted.via; completed += amount;
    } catch (e) {
      if (completed > 0n) throw new Error(`已提现 ${completed.toString()}（${txHashes.length} 笔成功），剩余失败：${(e as Error).message}`);
      throw e;
    }
  }
  return { txHash: txHashes[txHashes.length-1], txHashes, via };
}
