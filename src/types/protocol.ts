export type ThemeId = 'dossier' | 'instrument' | 'darkroom';

export type Locale = 'en' | 'zh';

/** Creator-supplied social links, stored on-chain in coin metadata. */
export interface SocialLinks {
  telegram?: string;
  twitter?: string;
  github?: string;
  youtube?: string;
  debox?: string;
  website?: string;
  ave?: string;
}

/**
 * Four-way split of a coin's own tax. In the creation form the values
 * are whole percents; on-chain / in descriptors they are basis points
 * of the tax itself. Either way they must sum to the whole (100 /
 * 10000) whenever the tax rate is above zero.
 */
export interface TaxAllocation {
  /** Creator funds wallet. */
  creator: number;
  /** Burned. */
  burn: number;
  /** Holder dividends. */
  dividend: number;
  /** Added liquidity. */
  liquidity: number;
}

export type RouteView = 'product' | 'trade' | 'launch' | 'quantum' | 'deposit' | 'tg' | 'docs' | 'burn' | 'compare' | 'notfound';

/** Network is chosen in adapters/config.ts (NETWORKS). Current: testnet; mainnet not live. */
export type RuntimeMode = 'testnet' | 'mainnet';

export type CardMaterial =
  | 'paper_redacted'
  | 'brushed_titanium'
  | 'guilloche_note'
  | 'obsidian_plate';

export interface CandleBar {
  time: number; // UNIX seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number; // Shielded BNB volume in bucket
  trades: number;
}

export interface DispersionBucket {
  label: string;
  count: number;
  sharePct: number;
}

/**
 * Pool state read from chain (deposit plumbing). Numeric fields are
 * null until read — the UI renders an em dash, never a placeholder.
 */
export interface BlindPool {
  id: string;
  /** Internal pool kind used by the adapters. */
  kind: 'platform' | 'standard';
  poolAddress: string;
  creator: string | null;
  metadataURI: string;
  /** Avatar data URI / https image from coin metadata; '' when none. */
  avatar: string;
  socials: SocialLinks;
  description: string;
  /** Coin tax rate in bps (0 = no tax); null when unreadable. */
  taxBps: number | null;
  /** Tax split in bps of the tax; null when unreadable / no tax. */
  taxAllocBps: TaxAllocation | null;
  creatorWallet: string | null;
  symbol: string;
  name: string;
  issueNumber: string;
  taglineEn: string;
  taglineZh: string;
  isGenesis: boolean;
  totalSupply: number; // 1,000,000,000 fixed
  /** Coins still in the pricing-curve reserve, null when offline. */
  tokenReserve: number | null;
  /** Coins bought out of the curve reserve; null until read from chain. */
  circulatingSupply: number | null;
  priceShieldedBnb: number | null;
  change24hPct: number | null;
  /** realBnbReserve (actual deposited BNB backing Shielded BNB notes). */
  reservesShieldedBnb: number | null;
  /** virtualBnbReserve (curve offset, 5 BNB at launch). */
  virtualReservesShieldedBnb: number | null;
  /** Share of the curve reserve already bought out, %. */
  curveSoldPct: number | null;
  /**
   * Legacy pool fee buckets (deposit page chain reads); current
   * product split is 50% buyback / 10% relayer / 20% operations / 20% referral rewards.
   */
  feeBuckets: {
    ops: number | null;
    relayer: number | null;
    airdrop: number | null;
    buybackBurn: number | null;
  };
  /** Platform main coin bought back and burned so far (coins). */
  buybackBurnedTotal: number | null;
  /** Airdrop pool balance (Shielded BNB terms). */
  airdropPool: number | null;
  /** This coin burned so far, all sources (coins). */
  totalBurned: number | null;
  /** Platform coin only: incentive pool remaining / released by
   *  trade-mining (coins); null on user coins or when unreadable. */
  incentiveRemaining: number | null;
  incentiveIssued: number | null;
  /** User coin only: dividend reserve awaiting holder claims (coins). */
  dividendReserve: number | null;
  /** Cumulative traded volume in BNB terms (airdrop-buyback gate). */
  cumulativeVolume: number | null;
  depositsPaused: boolean | null;
  /** Anonymity set size = nextIndex (notes ever minted). */
  activeNotesCount: number | null;
  volume24hShieldedBnb: number | null;
  cardMaterial: CardMaterial;
  sparkline: number[];
  dispersion: DispersionBucket[];
  createdAt: number | null;
}

export interface BlindTrade {
  id: string;
  poolSymbol: string;
  side: 'buy' | 'sell';
  amountShieldedBnb: number;
  tokenAmount: number;
  priceShieldedBnb: number;
  /** Short tx-hash fragment — public chain data, not a holder identifier. */
  noteHash: string;
  txHash: string;
  timestamp: number; // ms
  isWhale: boolean;
}

export interface ShieldedPosition {
  poolSymbol: string;
  poolAddress: string;
  kind: 'platform' | 'standard';
  avatar: string;
  tokenBalance: number;
  /** Cost basis is not tracked on-chain; null renders as an em dash. */
  avgEntryShieldedBnb: number | null;
  currentValueShieldedBnb: number | null;
  noteCount: number;
  latestCommitment: string;
}

export interface TickerEvent {
  id: string;
  type: 'whale_buy' | 'whale_sell';
  poolSymbol: string;
  amountShieldedBnb?: number;
  noteHash?: string;
  timestamp: number;
}

export interface WalletProviderInfo {
  uuid: string;
  name: string;
  rdns: string;
  icon?: string;
  provider?: Eip1193Provider;
}

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] | Record<string, unknown> }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface ShieldedAccount {
  publicAddress: string;
  chainId: number;
  walletName: string;
  /** Connected on BSC testnet (97) and ready to deposit. */
  isReady: boolean;
  /**
   * Rerandomized Origin commitment for display:
   * originCommit(originSecret(originTag(address), originSalt), freshBlinding).
   * A new blinding is drawn per session, so this value is unlinkable across
   * sessions and is NOT a plaintext hash of the address.
   */
  originCommitment: string;
  connectedAt: number;
}

export interface NetworkNodeConfig {
  id: string;
  label: string;
  url: string;
  /** Measured /health round-trip; null until probed or when unreachable. */
  latencyMs: number | null;
  healthy: boolean | null;
  operator: 'local' | 'custom';
  /** Relayer /health details when probed (null fields when unknown). */
  instanceId?: string | null;
  sender?: string | null;
  balanceBnb?: string | null;
  queueDepth?: number | null;
  /** Pool the relayer/indexer reports serving (default pool). */
  servingPool?: string | null;
}

export interface IndexerStatus {
  syncedBlock: number | null;
  headBlock: number | null;
  totalPoolNotes: number | null;
  merkleRoot: string | null;
  isScanning: boolean;
  lastSyncedAt: number | null;
  /** Where market data came from on the last refresh. */
  source: 'indexer' | 'rpc' | 'none';
  error: string | null;
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  detail?: string;
}
