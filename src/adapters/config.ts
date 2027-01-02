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
 * Pool wiring: one ShieldRouter pool per chain (BSC / X Layer,
 * same contract address, different chains). Website (self-custodial)
 * and TG Bot (custodial) share the BSC pool CONTRACT but have
 * separate accounts/notes/balances by default — depositing on the
 * website does not fund a TG account.
 * The retired launchpad pool is not referenced anywhere; do not
 * reintroduce it via env overrides.
 *
 * Protocol revenue: deposits/withdrawals free; the 1% trade service
 * fee splits 50% token buyback / 10% relayer wallet / 20% operations / 20% referral rewards (referral paid from the operations share; on-chain buckets remain 50/10/40)
 * income. Buyback target is owner-configured; buckets are
 * owner-withdrawable.
 */
export type NetworkId = 'devnet' | 'mainnet' | 'xlayer';
/** Chains with a live privacy pool in this build. Mainnet build ships
 *  BSC (56) + X Layer (196) — two separate pools, notes never mix.
 *  Testnet build ships BSC testnet (97) only, so a testnet bundle can
 *  never point at the X Layer mainnet pool. */
export type PoolChainId = 56 | 97 | 196;
// Mainnet is the default build (live since 2026-12-20): a plain
// `npm run build` must NEVER silently ship the testnet pool again
// (2026-12-28 incident). Testnet requires explicit VITE_NETWORK=testnet.
export const IS_MAINNET_BUILD = import.meta.env.VITE_NETWORK !== 'testnet';
export const POOL_CHAINS: readonly PoolChainId[] = IS_MAINNET_BUILD ? [56, 196] : [97];
export const DEFAULT_POOL_CHAIN_ID: PoolChainId = IS_MAINNET_BUILD ? 56 : 97;

const CHAIN_STORAGE_KEY = 'unnamed.chainId.v1';
let selectedChainId: PoolChainId = (() => {
  try {
    const saved = Number(localStorage.getItem(CHAIN_STORAGE_KEY));
    if ((POOL_CHAINS as readonly number[]).includes(saved)) return saved as PoolChainId;
  } catch { /* storage unavailable */ }
  return DEFAULT_POOL_CHAIN_ID;
})();
/** Currently selected pool chain (AppContext owns the React state and
 *  mirrors it here so adapter defaults follow the UI selection). */
export function getSelectedChainId(): PoolChainId { return selectedChainId; }
export function setSelectedChainId(chainId: PoolChainId): void {
  if (!(POOL_CHAINS as readonly number[]).includes(chainId)) return;
  selectedChainId = chainId;
  try { localStorage.setItem(CHAIN_STORAGE_KEY, String(chainId)); } catch { /* ignore */ }
}

export interface NetworkConfig {
  id: NetworkId;
  chainId: number;
  chainName: string;
  isDevChain: boolean;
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
  /** Short UI label, e.g. 'BSC' / 'X Layer'. */
  shortName: string;
  /** 1% trade-fee split on THIS chain (shares of the fee). BSC:
   *  50 buyback / 10 relayer / 20 ops / 20 referral. X Layer:
   *  90 deploy wallet / 10 relayer / 0 burn (ShieldRouterXLayer). */
  feeSplit: readonly { key: string; pct: number }[];
  /** Whether a relayer instance serves this chain yet. X Layer: not
   *  yet (2026-12-26) — trades/withdrawals self-submit from the
   *  wallet until the X Layer relayer is live. Never route X Layer
   *  submissions to the BSC relayer: the router address is the same
   *  on both chains, so chainId is the only thing telling them apart. */
  relayerLive: boolean;
  /** Bootstrap leaf list (public commitments) + the block it covers,
   *  so first load does not scan from the deploy block over a public
   *  RPC with a 100-block getLogs cap. Root is verified vs chain
   *  before use; a stale seed only costs extra scanning. */
  leafSeed?: { leaves: string[]; lastBlock: number };
}

export interface ProtocolRuntimeConfig {
  network: NetworkConfig;
  chainId: number;
  isDevChain: boolean;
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
    transferWasmUrl: string;
    transferZkeyUrl: string;
    fixedWithdrawWasmUrl: string;
    fixedWithdrawZkeyUrl: string;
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
    id: 'devnet',
    chainId: 97,
    chainName: 'BNB Smart Chain Testnet',
    isDevChain: true,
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
    shortName: 'BSC Testnet',
    feeSplit: [
      { key: 'buyback', pct: 50 },
      { key: 'relayer', pct: 10 },
      { key: 'ops', pct: 20 },
      { key: 'referral', pct: 20 },
    ],
    relayerLive: true,
};
const MAINNET: NetworkConfig = {
    id: 'mainnet',
    chainId: 56,
    chainName: 'BNB Smart Chain',
    isDevChain: false,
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
    shortName: 'BSC',
    feeSplit: [
      { key: 'buyback', pct: 50 },
      { key: 'relayer', pct: 10 },
      { key: 'ops', pct: 20 },
      { key: 'referral', pct: 20 },
    ],
    relayerLive: true,
};
/** X Layer mainnet privacy pool, deployed 2026-12-26 (ShieldRouterXLayer
 *  + UniswapV3Adapter channel 1). NOTE: the router address is identical
 *  to BSC (same deployer nonce sequence) — chainId is part of a note's
 *  identity everywhere. Native coin OKB; fee 1% = 90% deploy wallet /
 *  10% relayer / 0% burn. Cold start: anonymity set begins at zero. */
const XLAYER: NetworkConfig = {
    id: 'xlayer',
    chainId: 196,
    chainName: 'X Layer',
    isDevChain: false,
    nativeSymbol: 'OKB',
    rpcUrl: 'https://rpc.xlayer.tech',
    rpcFallbackUrls: ['https://xlayerrpc.okx.com'],
    explorerUrl: 'https://www.oklink.com/xlayer',
    poolAddress: '0x26C032BDa064b5a96b21bd3dB29266119adFB253',
    deployBlock: 79530139,
    factoryAddress: '',
    factoryDeployBlock: 0,
    shieldRouterAddress: '0x26C032BDa064b5a96b21bd3dB29266119adFB253',
    shieldRouterDeployBlock: 79530139,
    shortName: 'X Layer',
    feeSplit: [
      { key: 'deploy', pct: 90 },
      { key: 'relayer', pct: 10 },
      { key: 'burn', pct: 0 },
    ],
    relayerLive: false,
    leafSeed: {
      lastBlock: 79530569,
      leaves: [
        '51871966962455587829471576462579159172580775980882689967124812891453800648152',
        '6848363547738896504846735210511057465450423972974548930160740833948788408581',
        '30867672243503526375171636401635863759005423778277869921062103475774898181898',
        '10657561274371718978910391930234231519404340937180583853113706302690665205337',
        '7733207122255813961437544897248988240776342558984793012993256698637534712505',
      ],
    },
};
export const NETWORK_BY_CHAIN_ID: Record<number, NetworkConfig> = IS_MAINNET_BUILD
  ? { 56: MAINNET, 196: XLAYER }
  : { 97: TESTNET };
export function networkForChain(chainId: number): NetworkConfig {
  const net = NETWORK_BY_CHAIN_ID[chainId];
  if (!net) throw new Error(`No UNNAMED privacy pool on chain ${chainId} in this build`);
  return net;
}
// Only the build-time selected network ships: a mainnet bundle contains
// no testnet addresses/symbols at all (and vice versa).
export const NETWORKS: Record<NetworkId, NetworkConfig> = IS_MAINNET_BUILD
  ? { mainnet: MAINNET, devnet: MAINNET, xlayer: XLAYER }
  : { devnet: TESTNET, mainnet: MAINNET, xlayer: XLAYER };
/** Active pool (follows build network; never a cross-network fallback). */
export const DEFAULT_SHIELD_ROUTER_ADDRESS = activeNetwork().shieldRouterAddress;
export const DEFAULT_SHIELD_ROUTER_DEPLOY_BLOCK =
  activeNetwork().shieldRouterDeployBlock;

export function activeNetwork(chainId?: number): NetworkConfig {
  // Explicit branch (not ??): keeps the chainId argument obviously
  // live for bundler treeshaking in every entry configuration.
  if (chainId === undefined) return networkForChain(selectedChainId);
  return networkForChain(chainId);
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

export function getRuntimeConfig(chainId?: number): ProtocolRuntimeConfig {
  const env = import.meta.env;
  const network =
    chainId === undefined ? activeNetwork() : networkForChain(chainId);
  const isBsc = network.chainId === 56 || network.chainId === 97;
  // Legacy env overrides describe the BSC pool only; they must never
  // leak into the X Layer config (same router address, different chain).
  const poolAddress = (isBsc && env.VITE_POOL_ADDRESS) || network.poolAddress;
  const factoryAddress = network.factoryAddress;
  if (!poolAddress || !network.shieldRouterAddress) {
    throw new Error(
      `UNNAMED ${network.id} is not deployed: contract addresses are not configured. ` +
        'Refusing to fall back to another network\'s addresses.'
    );
  }
  const rpcUrls =
    isBsc && env.VITE_RPC_URL
      ? [env.VITE_RPC_URL]
      : !isBsc && env.VITE_XLAYER_RPC_URL
        ? [env.VITE_XLAYER_RPC_URL]
        : [network.rpcUrl, ...network.rpcFallbackUrls];
  const relayerUrls = isBsc
    ? splitUrls(env.VITE_RELAYER_URLS)
    : splitUrls(env.VITE_XLAYER_RELAYER_URLS);
  if (!isBsc && !relayerUrls.length) relayerUrls.push('https://relay.unnamed.meme/xlayer');
  if (isBsc && !relayerUrls.length) relayerUrls.push(...splitUrls(env.VITE_RELAYER_URL));
  if (isBsc && !relayerUrls.length) {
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
    isDevChain: network.isDevChain,
    nativeSymbol: network.nativeSymbol,
    rpcUrl: rpcUrls[0],
    rpcUrls,
    poolAddress,
    deployBlock: Number((isBsc && env.VITE_DEPLOY_BLOCK) || network.deployBlock),
    factoryAddress,
    factoryDeployBlock: Number(env.VITE_FACTORY_DEPLOY_BLOCK || network.factoryDeployBlock),
    indexerUrl: (env.VITE_INDEXER_URL || '').replace(/\/$/, ''), // empty = no indexer; RPC scan fallback, never probe localhost
    relayerUrls,
    relayerUrl: relayerUrls[0],
    circuits: {
      spendWasmUrl: env.VITE_SPEND_WASM_URL || '/circuits/spend_split.wasm',
      spendZkeyUrl: env.VITE_SPEND_ZKEY_URL || '/circuits/spend_groth16_final.zkey',
      standardSpendWasmUrl:
        env.VITE_STANDARD_SPEND_WASM_URL || '/circuits/standard_spend_split.wasm',
      standardSpendZkeyUrl:
        env.VITE_STANDARD_SPEND_ZKEY_URL || '/circuits/standard_spend_groth16_final.zkey',
      withdrawWasmUrl: env.VITE_WITHDRAW_WASM_URL || '/circuits/withdraw.wasm',
      withdrawZkeyUrl: env.VITE_WITHDRAW_ZKEY_URL || '/circuits/withdraw_groth16_final.zkey',
      dividendWasmUrl: env.VITE_DIVIDEND_WASM_URL || '/circuits/dividend_claim.wasm',
      dividendZkeyUrl: env.VITE_DIVIDEND_ZKEY_URL || '/circuits/dividend_groth16_final.zkey',
      spendMultiWasmUrl: env.VITE_SPEND_MULTI_WASM_URL || '/circuits/spend_split_multi.wasm',
      spendMultiZkeyUrl:
        env.VITE_SPEND_MULTI_ZKEY_URL || '/circuits/spend_multi_groth16_final.zkey',
      withdrawMultiWasmUrl: env.VITE_WITHDRAW_MULTI_WASM_URL || '/circuits/withdraw_multi.wasm',
      withdrawMultiZkeyUrl:
        env.VITE_WITHDRAW_MULTI_ZKEY_URL || '/circuits/withdraw_multi_groth16_final.zkey',
      // ShieldTransferV2 circuit (0.1% protocol fee in-circuit).
      // The V1 transfer.* artifacts are retired — never point back.
      transferWasmUrl: env.VITE_TRANSFER_WASM_URL || '/circuits/transfer_v2.wasm',
      transferZkeyUrl: env.VITE_TRANSFER_ZKEY_URL || '/circuits/transfer_v2_groth16_final.zkey',
      // FixedDenomPool (Tornado-style 0.01/0.05/0.1/0.5/1 BNB) withdraw circuit.
      fixedWithdrawWasmUrl:
        env.VITE_FIXED_WITHDRAW_WASM_URL || '/circuits/fixed_withdraw.wasm',
      fixedWithdrawZkeyUrl:
        env.VITE_FIXED_WITHDRAW_ZKEY_URL || '/circuits/fixed_withdraw_groth16_final.zkey',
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

/** official50 deep link: first 100 entrants trade at half fee in the
 *  custodial TG bot (separate count from the referral first-100). */
export const TG_OFFICIAL50_URL = 'https://t.me/unnamedbsc_bot?start=official50';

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
/** Trading channels on a given pool chain (display copy). */
export function channelsForChain(chainId: number): readonly string[] {
  return chainId === 196 ? ['Uniswap V2', 'Uniswap V3', 'Uniswap V4', 'flap', 'Multi-hop'] : APP_CONFIG.channels;
}
