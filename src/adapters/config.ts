/**
 * Runtime configuration — ONE place defines the network and app links.
 *
 * Product: UNNAMED is a BSC privacy trading app. Users deposit BNB into
 * the privacy pool, trade BSC tokens with unnamed positions (main
 * channel: PancakeSwap; flap is one of the supported channels), sell,
 * and withdraw to any address. The Telegram bot + TG Bot
 * is the primary trading entry; this site is the product page plus the
 * deposit entry.
 *
 * Testnet/mainnet isolation rule: chainId, RPC, contract addresses,
 * native symbol and explorer are defined ONLY in NETWORKS below.
 * Switching to mainnet = fill in the mainnet entry (real deployed
 * addresses) and build with VITE_NETWORK=mainnet. No code changes,
 * and testnet addresses/symbols can never leak into a mainnet build:
 * a mainnet build without mainnet addresses refuses to start.
 * Current deployment: BSC mainnet (ShieldRouter deployed 2026-12-20).
 *
 * Pool wiring: there is exactly ONE pool — the ShieldRouter
 * (NETWORKS.testnet.shieldRouterAddress). poolAddress is kept as an
 * alias of that same address so every deposit/withdraw entry point
 * (deposit page, Trade page, TG Bot) lands in the same pool.
 * The retired launchpad pool is not referenced anywhere; do not
 * reintroduce it via env overrides.
 *
 * Protocol revenue: deposits/withdrawals free; the 1% trade service
 * fee splits 50% token buyback / 10% relayer wallet / 20% operations / 20% referral rewards (referral paid from the operations share; on-chain buckets remain 50/10/40)
 * income. Buyback target is owner-configured; buckets are
 * owner-withdrawable.
 */
export type NetworkId = 'testnet' | 'mainnet';

export interface NetworkConfig {
  id: NetworkId;
  chainId: number;
  chainName: string;
  isTestnet: boolean;
  /** Native coin symbol shown in UI: tBNB on testnet, BNB on mainnet. */
  nativeSymbol: string;
  rpcUrl: string;
  /** Extra read-only RPC endpoints for THIS network only, tried when the
   *  primary stalls/errors (see adapters/chain.ts getProvider). Empty =
   *  single endpoint. Never mix networks here. */
  rpcFallbackUrls: string[];
  explorerUrl: string;
  /** Alias of shieldRouterAddress (the one and only pool). */
  poolAddress: string;
  deployBlock: number;
  /** Retired launchpad factory: intentionally empty, never read. */
  factoryAddress: string;
  factoryDeployBlock: number;
  /** ShieldRouter multi-asset privacy trading pool (website + TG). */
  shieldRouterAddress: string;
  shieldRouterDeployBlock: number;
}

export interface ProtocolRuntimeConfig {
  network: NetworkConfig;
  chainId: number;
  isTestnet: boolean;
  nativeSymbol: string;
  /** Primary read RPC (rpcUrls[0]); wallet add-chain uses this one. */
  rpcUrl: string;
  /** Ordered read RPCs: primary first, then same-network fallbacks.
   *  A VITE_RPC_URL override replaces the whole list (explicit config
   *  wins, no silent fallback to defaults). */
  rpcUrls: string[];
  /** The ShieldRouter pool every deposit/withdraw flow uses. */
  poolAddress: string;
  deployBlock: number;
  /** Retired launchpad registry: empty; kept only for type compat. */
  factoryAddress: string;
  factoryDeployBlock: number;
  indexerUrl: string;
  /** Ordered relayer list: first entry is preferred, the rest are
   *  automatic failover targets (see adapters/relay.ts). */
  relayerUrls: string[];
  /** Back-compat: relayerUrls[0]. */
  relayerUrl: string;
  circuits: {
    spendWasmUrl: string;
    spendZkeyUrl: string;
    standardSpendWasmUrl: string;
    standardSpendZkeyUrl: string;
    withdrawWasmUrl: string;
    withdrawZkeyUrl: string;
    dividendWasmUrl: string;
    dividendZkeyUrl: string;
    spendMultiWasmUrl: string;
    spendMultiZkeyUrl: string;
    withdrawMultiWasmUrl: string;
    withdrawMultiZkeyUrl: string;
  };
  explorerUrl: string;
}

/** Platform pool + CoinFactory addresses: see NETWORKS / defaults below. */
/** ShieldRouter any-recipient (deposit/withdraw free and uncapped,
 *  withdraw to any address, 1% trade 50/10/20/20).
 *  Source: flap-app/deployments.testnet.json anyRecipient; deploy
 *  block verified on-chain (first block with code). This is the ONLY
 *  pool address in the app. */
const TESTNET_SHIELD_ROUTER_ADDRESS =
  '0xd7931429Ad66c04B792a3242Def78f410558FB44';
const TESTNET_SHIELD_ROUTER_DEPLOY_BLOCK = 149434765;

/**
 * THE network table. Testnet values are live; mainnet addresses are
 * intentionally EMPTY until a real mainnet deployment exists — never
 * copy testnet addresses here.
 */
const TESTNET: NetworkConfig = {
    id: 'testnet',
    chainId: 97,
    chainName: 'BNB Smart Chain Testnet',
    isTestnet: true,
    nativeSymbol: 'tBNB',
    rpcUrl: 'https://bsc-testnet-rpc.publicnode.com',
    // Official BNB Chain testnet endpoints (docs.bnbchain.org RPC list),
    // same chainId 97 — read fallback only, so one dead public RPC does
    // not blank the whole terminal.
    rpcFallbackUrls: [
      'https://bsc-testnet-dataseed.bnbchain.org',
      'https://bsc-testnet.bnbchain.org',
      'https://bsc-prebsc-dataseed.bnbchain.org',
    ],
    explorerUrl: 'https://testnet.bscscan.com',
    poolAddress: TESTNET_SHIELD_ROUTER_ADDRESS,
    deployBlock: TESTNET_SHIELD_ROUTER_DEPLOY_BLOCK,
    factoryAddress: '',
    factoryDeployBlock: 0,
    shieldRouterAddress: TESTNET_SHIELD_ROUTER_ADDRESS,
    shieldRouterDeployBlock: TESTNET_SHIELD_ROUTER_DEPLOY_BLOCK,
};
const MAINNET: NetworkConfig = {
    id: 'mainnet',
    chainId: 56,
    chainName: 'BNB Smart Chain',
    isTestnet: false,
    nativeSymbol: 'BNB',
    rpcUrl: 'https://bsc-dataseed.bnbchain.org',
    rpcFallbackUrls: [
      'https://bsc-dataseed1.bnbchain.org',
      'https://bsc-dataseed2.bnbchain.org',
    ],
    explorerUrl: 'https://bscscan.com',
    // ShieldRouter mainnet, deployed 2026-12-20 (deployments.mainnet.json).
    poolAddress: '0x26C032BDa064b5a96b21bd3dB29266119adFB253',
    deployBlock: 140385000,
    factoryAddress: '',
    factoryDeployBlock: 0,
    shieldRouterAddress: '0x26C032BDa064b5a96b21bd3dB29266119adFB253',
    shieldRouterDeployBlock: 140385000,
};
// Only the build-time selected network ships: a mainnet bundle contains
// no testnet addresses/symbols at all (and vice versa).
export const NETWORKS: Record<NetworkId, NetworkConfig> =
  import.meta.env.VITE_NETWORK === 'mainnet'
    ? { mainnet: MAINNET, testnet: MAINNET }
    : { testnet: TESTNET, mainnet: MAINNET };
/** Active pool (follows build network; never a cross-network fallback). */
export const DEFAULT_SHIELD_ROUTER_ADDRESS = activeNetwork().shieldRouterAddress;
export const DEFAULT_SHIELD_ROUTER_DEPLOY_BLOCK =
  activeNetwork().shieldRouterDeployBlock;

export function activeNetwork(): NetworkConfig {
  const id = (import.meta.env.VITE_NETWORK as string) === 'mainnet' ? 'mainnet' : 'testnet';
  return NETWORKS[id];
}

export type PoolKind = 'platform' | 'standard';

/** Identity of one tradable pool. Standard coins come from the on-chain
 *  factory registry; symbol alone is NOT identity (symbols are not
 *  unique) — always show creator + pool address alongside it. */
export interface PoolDescriptor {
  kind: PoolKind;
  address: string;
  symbol: string;
  name: string;
  creator: string | null;
  metadataURI: string;
  /** Parsed from metadataURI / pool reads; absent = not read yet. */
  avatar?: string;
  socials?: import('@/types/protocol').SocialLinks;
  description?: string;
  /** Coin tax rate bps (0 = no tax); null/absent = unreadable. */
  taxBps?: number | null;
  taxAllocBps?: import('@/types/protocol').TaxAllocation | null;
  creatorWallet?: string | null;
  /** Factory registry index; null for the platform pool. */
  index: number | null;
  createdAt: number | null; // unix seconds
  /** First block to scan for this pool's events (RPC fallback). */
  deployBlock: number;
}

export function platformDescriptor(cfg: ProtocolRuntimeConfig): PoolDescriptor {
  return {
    kind: 'platform',
    address: cfg.poolAddress,
    symbol: 'UNNAMED',
    name: 'Privacy Pool',
    creator: null,
    metadataURI: '',
    index: null,
    createdAt: null,
    deployBlock: cfg.deployBlock,
  };
}

const splitUrls = (raw: string | undefined): string[] =>
  (raw || '')
    .split(',')
    .map((u) => u.trim().replace(/\/$/, ''))
    .filter(Boolean);

export function getRuntimeConfig(): ProtocolRuntimeConfig {
  const env = import.meta.env;
  const network = activeNetwork();
  const poolAddress = env.VITE_POOL_ADDRESS || network.poolAddress;
  const factoryAddress = network.factoryAddress;
  if (!poolAddress || !network.shieldRouterAddress) {
    throw new Error(
      `UNNAMED ${network.id} is not deployed: contract addresses are not configured. ` +
        'Refusing to fall back to another network\'s addresses.'
    );
  }
  const rpcUrls = env.VITE_RPC_URL
    ? [env.VITE_RPC_URL]
    : [network.rpcUrl, ...network.rpcFallbackUrls];
  const relayerUrls = splitUrls(env.VITE_RELAYER_URLS);
  if (!relayerUrls.length) relayerUrls.push(...splitUrls(env.VITE_RELAYER_URL));
  if (!relayerUrls.length) {
    // Relay subdomain only (Cloudflare-proxied, CORS open, verified
    // live). The old same-origin /relay-api Pages proxy is removed:
    // its Worker fetch to the bare-IP upstream returns Cloudflare
    // 403/1003, and as a fallback it masked the main relayer's real
    // error (2026-12-21 cross-chain withdraw). Stored /relay-api
    // nodes from older versions are filtered in AppContext.
    relayerUrls.push('https://relay.unnamed.meme');
  }
  return {
    network,
    chainId: network.chainId,
    isTestnet: network.isTestnet,
    nativeSymbol: network.nativeSymbol,
    rpcUrl: rpcUrls[0],
    rpcUrls,
    poolAddress,
    deployBlock: Number(env.VITE_DEPLOY_BLOCK || network.deployBlock),
    factoryAddress,
    factoryDeployBlock: Number(env.VITE_FACTORY_DEPLOY_BLOCK || network.factoryDeployBlock),
    indexerUrl: (env.VITE_INDEXER_URL || 'http://127.0.0.1:8788').replace(/\/$/, ''),
    relayerUrls,
    relayerUrl: relayerUrls[0],
    circuits: {
      spendWasmUrl: env.VITE_SPEND_WASM_URL || 'circuits/spend_split.wasm',
      spendZkeyUrl: env.VITE_SPEND_ZKEY_URL || 'circuits/spend_groth16_final.zkey',
      standardSpendWasmUrl:
        env.VITE_STANDARD_SPEND_WASM_URL || 'circuits/standard_spend_split.wasm',
      standardSpendZkeyUrl:
        env.VITE_STANDARD_SPEND_ZKEY_URL || 'circuits/standard_spend_groth16_final.zkey',
      withdrawWasmUrl: env.VITE_WITHDRAW_WASM_URL || 'circuits/withdraw.wasm',
      withdrawZkeyUrl: env.VITE_WITHDRAW_ZKEY_URL || 'circuits/withdraw_groth16_final.zkey',
      dividendWasmUrl: env.VITE_DIVIDEND_WASM_URL || 'circuits/dividend_claim.wasm',
      dividendZkeyUrl: env.VITE_DIVIDEND_ZKEY_URL || 'circuits/dividend_groth16_final.zkey',
      spendMultiWasmUrl: env.VITE_SPEND_MULTI_WASM_URL || 'circuits/spend_split_multi.wasm',
      spendMultiZkeyUrl:
        env.VITE_SPEND_MULTI_ZKEY_URL || 'circuits/spend_multi_groth16_final.zkey',
      withdrawMultiWasmUrl: env.VITE_WITHDRAW_MULTI_WASM_URL || 'circuits/withdraw_multi.wasm',
      withdrawMultiZkeyUrl:
        env.VITE_WITHDRAW_MULTI_ZKEY_URL || 'circuits/withdraw_multi_groth16_final.zkey',
    },
    explorerUrl: network.explorerUrl,
  };
}

export const TOTAL_SUPPLY = 1_000_000_000;
/** Retired launchpad curve reserve (unused by the trading app). */
export const CURVE_RESERVE = 800_000_000;
/** Retired launchpad template reserve (unused by the trading app). */
export const USER_TOKEN_CURVE_RESERVE = 1_000_000_000;
/** Trade fee: 1% of every trade, split 50/10/20/20 (shares of the fee;
 * referral rewards are paid from the operations share). */
export const TRADE_FEE_PCT = 1;
export const PROTOCOL_FEE_SPLIT = [
  { key: 'buyback', pct: 50 },
  { key: 'relayer', pct: 10 },
  { key: 'ops', pct: 20 },
  { key: 'referral', pct: 20 },
] as const;
export type ProtocolFeeBucketKey = (typeof PROTOCOL_FEE_SPLIT)[number]['key'];
/** Retired coin-tax bounds (no creation UI in the trading app). */
export const MAX_TAX_BPS = 1000;
export const ASSET_SHIELDED_BNB = 1;
/** Asset id 2 = token-side notes inside a pool. Notes are scoped by
 *  pool address. (Legacy export name kept for adapter compatibility.) */
export const ASSET_GENESIS = 2;
export const ASSET_COIN = 2;

/**
 * App-level links and pending addresses — configure here (or via env at
 * build time). Empty string = placeholder: the UI must say so plainly
 * and must not link anywhere fake.
 */
export interface AppConfig {
  /** Telegram bot entry, e.g. https://t.me/<bot>. Empty = not configured yet. */
  tgBotUrl: string;
  /** Official X account. */
  xUrl: string;
  /** Official UNNAMED token contract on BSC (display + copy only). */
  tokenAddress: string;
  /** ShieldRouter pool address (same pool as NETWORKS; display only). */
  flapPoolAddress: string;
  flapPoolDeployBlock: number;
  /** Supported trading channels, main channel first. */
  channels: readonly string[];
}

export const APP_CONFIG: AppConfig = {
  tgBotUrl: (import.meta.env.VITE_TG_BOT_URL as string) || 'https://t.me/unnamedbsc_bot',
  xUrl: (import.meta.env.VITE_X_URL as string) || 'https://x.com/UNNAMED__BSC',
  tokenAddress:
    (import.meta.env.VITE_TOKEN_ADDRESS as string) ||
    '0x3bd96570693f73d3e19a14a42f1a0763d6787777',
  flapPoolAddress: activeNetwork().shieldRouterAddress,
  flapPoolDeployBlock: activeNetwork().shieldRouterDeployBlock,
  channels: ['PancakeSwap', 'flap'],
};
