/**
 * UNNAMED flap presale (FlapPrivacyPresale) — production wiring.
 *
 * Contract: flap-app/contracts/FlapPresale.sol, v1 bounds landed
 * 2026-12-23 (min subscribe 0.01 BNB gross, share-note cap 1.0 BNB,
 * ZK redemption phase 2). Current BSC mainnet deployment
 * (frontend switched 2026-12-26):
 * FlapPrivacyPresale 0x9A686715F6FB3ae71b0c642F90B76cCa844E7A8d,
 * ShieldRouter channel 12 (kind 4, enabled; the previous
 * channel 11 deployment is disabled).
 * Build-time env can still override for a future redeploy:
 *
 *   VITE_FLAP_PRESALE_ADDRESS=0x…
 *   VITE_FLAP_PRESALE_CHANNEL_ID=<n>
 *
 * Empty address (override) = not deployed: the tab shows the
 * mechanism and the 59 pair assets, every write stays disabled,
 * and NO sample projects are shown.
 *
 * Paths (contract semantics, stated plainly in the UI):
 *  - Privacy subscribe = ShieldRouter buy of the share token on the
 *    presale channel, spending a Shielded BNB note. Gross G ->
 *    router protocol 1% -> creator 0.2% of gross -> pool credit
 *    98.8% of G, shares minted 1:1 with pool wei (BNB projects).
 *    Non-BNB projects convert net BNB -> quote on Pancake V2
 *    [WBNB, quote] inside the same tx; that needs a liquid direct
 *    pair. Per-asset depth is NOT verified yet (see flapPairAssets),
 *    so the privacy path for every non-BNB asset is disabled here
 *    until its depth check passes — never presented as working.
 *  - Public subscribe (subscribePublic) pays the quote ERC20 from a
 *    public wallet: NOT private, shares are a public ERC20.
 *  - Exit before launch = ShieldRouter sell of shares (router 1%
 *    applies); exitPublic is the public equivalent.
 *  - Redemption after launch: unwrap share note to a fresh address,
 *    sign an EIP-2612 permit, dust-BNB buy of the flap token on this
 *    channel with extraData = abi.encode(projectId, holder, shares,
 *    deadline, v, r, s). One redemption is capped at 1.0
 *    BNB-equivalent of shares (maxRedeemShares); v1 splits +
 *    random delay (lib/redeemSplit), ZK redemption is phase 2.
 *
 * Creation here is wallet-signed createProject, so the creating
 * wallet is the tx sender and visible on-chain; the UI says so.
 * (A relayer-broadcast unnamed creation is not wired.)
 */
import {
  AbiCoder,
  BrowserProvider,
  Contract,
  Signature,
  Wallet,
  ZeroAddress,
  formatUnits,
  getAddress,
  getCreate2Address,
  isAddress,
  keccak256,
  toUtf8Bytes,
} from 'ethers';
import type { Eip1193Provider } from '@/types/protocol';
import { DEFAULT_POOL_CHAIN_ID, IS_MAINNET_BUILD, getRuntimeConfig, type ProtocolRuntimeConfig } from '@/adapters/config';
import { getProvider } from '@/adapters/chain';
import { PAIR_ASSETS, type PairAsset } from '@/adapters/flapPairAssets';
import {
  shieldConfig,
  shieldTrade,
  shieldWithdraw,
  type ShieldQuote,
} from '@/adapters/shieldRouter';
import {
  flushVaultPersist,
  loadCreatorSecrets,
  loadShieldNotes,
  saveCreatorSecret,
  saveShieldNotes,
} from '@/adapters/notes';
import { commitmentOfFields, type ShieldNote } from '@/lib/shield-notes';
import { originTag, ownerId, randomField } from '@/lib/poseidon2';
import { ipfsToGateway } from '@/adapters/ipfs';

const env = import.meta.env as Record<string, string | undefined>;

export const FLAP_PRESALE_CONFIG = {
  /** FlapPrivacyPresale BSC mainnet (current deployment). */
  address:
    (env.VITE_FLAP_PRESALE_ADDRESS || '').trim() ||
    '0x9A686715F6FB3ae71b0c642F90B76cCa844E7A8d',
  /** ShieldRouter channel 12 (kind 4, enabled). */
  channelId: env.VITE_FLAP_PRESALE_CHANNEL_ID
    ? Number(env.VITE_FLAP_PRESALE_CHANNEL_ID)
    : 12,
} as const;

export const flapPresaleConfigured = (): boolean =>
  isAddress(FLAP_PRESALE_CONFIG.address) &&
  FLAP_PRESALE_CONFIG.address !== ZeroAddress;
export const flapPrivacyWired = (): boolean =>
  flapPresaleConfigured() &&
  FLAP_PRESALE_CONFIG.channelId != null &&
  Number.isInteger(FLAP_PRESALE_CONFIG.channelId) &&
  FLAP_PRESALE_CONFIG.channelId > 0;

/** flap Portal + Standard Token V3 impl (salt mining / CREATE2
 *  prediction). Mainnet values from the 2026-12-23 deployment list;
 *  testnet values from the verified testnet runs. */
// Build-time gate: a mainnet bundle carries no testnet addresses.
// Single build-time value each: a mainnet bundle carries neither the
// dev-chain addresses nor their labels.
const PORTAL = IS_MAINNET_BUILD
  ? '0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0'
  : '0x5bEacaF7ABCbB3aB280e80D007FD31fcE26510e9';
const TOKEN_IMPL_V3 = IS_MAINNET_BUILD
  ? '0x88881b6f03090462a969eC7f48385744Eeb63333'
  : '0x8888b50ecf597d1c00d51d33a55161095a793333';

/** Subscribe bounds (user decision 2026-12-23, enforced on-chain). */
export const MIN_SUBSCRIBE_GROSS_WEI = 10n ** 16n; // 0.01 BNB gross
export const NOTE_CAP_POOL_WEI = 10n ** 18n; // 1.0 BNB pool credit / note
/** Largest net (after router 1%) whose pool credit is exactly 1.0. */
const MAX_SUBSCRIBE_NET_WEI = 1_002_024_291_497_975_708n;
/** Largest gross whose net stays under the cap. */
export const MAX_SUBSCRIBE_GROSS_WEI = (() => {
  let g = (MAX_SUBSCRIBE_NET_WEI * 100n) / 99n + 2n;
  while (g - g / 100n > MAX_SUBSCRIBE_NET_WEI) g -= 1n;
  return g;
})();
/** Small subscribe = gross < 0.05 BNB (batch-window signal). */
export const SMALL_SUBSCRIBE_GROSS_WEI = 5n * 10n ** 16n;
export const BATCH_TRIGGER_COUNT = 10;
export const BATCH_MAX_WAIT_SEC = 24 * 3600;

const PROJECT_TUPLE =
  'tuple(string name,string symbol,string meta,bytes32 salt,uint8 dexId,address quoteToken,uint256 target,uint256 minSubscribeQuote,uint256 poolRaised,uint256 creatorPending,uint256 creatorOwnerId,uint256 creatorBlinding,uint256 deadline,uint256 fullAt,address shareToken,address flapToken,uint256 flapTotal,uint256 flapRemaining,uint256 sharesAtLaunch,uint256 quoteAmtUsed,bool launched,bool refundSnapshotted,uint256 refundTotal,uint256 refundShares,uint256 refundPaid,uint256 launchRefund,uint256 launchRefundRemaining)';
const CREATE_TUPLE =
  'tuple(string name,string symbol,string meta,bytes32 salt,uint8 dexId,address quoteToken,uint256 targetQuote,uint256 minSubscribeQuote,uint256 duration,uint256 creatorOwnerId,uint256 creatorBlinding)';

export const FLAP_PRESALE_ABI = [
  'function MIN_SUBSCRIBE_GROSS_BNB() view returns (uint256)',
  'function projectCount() view returns (uint256)',
  `function getProject(uint256 projectId) view returns (${PROJECT_TUPLE})`,
  'function stateOf(uint256 projectId) view returns (uint8)',
  'function remaining(uint256 projectId) view returns (uint256)',
  'function maxRedeemShares(uint256 projectId) view returns (uint256)',
  'function quoteSubscribe(uint256 netIn) pure returns (uint256 poolIn, uint256 creatorFee)',
  'function quoteSubscribePublic(uint256 grossQuote) pure returns (uint256 poolIn, uint256 creatorFee, uint256 protocolFee)',
  'function quoteExitGross(uint256 projectId, uint256 shares) view returns (uint256)',
  'function quoteRedeem(uint256 projectId, uint256 shares) view returns (uint256)',
  `function createProject(${CREATE_TUPLE} cp) returns (uint256 projectId, address shareToken)`,
  'function subscribePublic(uint256 projectId, uint256 grossQuote, address recipient) returns (uint256 shares)',
  'function exitPublic(uint256 projectId, uint256 shares) returns (uint256 netOut)',
  'function claimPublic(uint256 projectId, uint256 shares, address to) returns (uint256 flapOut)',
  'function launch(uint256 projectId) returns (address flapToken)',
  'function flushCreatorFees(uint256 projectId, uint256 minBnbOut) returns (uint256 bnbAmount)',
  'event ProjectCreated(uint256 indexed projectId, address indexed shareToken, string name, string symbol, address quoteToken, uint256 target, uint256 deadline)',
  'event CreatorFeesFlushed(uint256 indexed projectId, uint256 quoteAmount, uint256 bnbNoteAmount)',
  'event Launched(uint256 indexed projectId, address flapToken, uint256 quoteAmt, uint256 flapReceived)',
  'error BelowMinSubscribe()',
  'error BelowMinSubscribePublic()',
  'error AboveNoteCap()',
  'error RedeemAboveNoteCap()',
  'error ExceedsTarget(uint256 poolAfter, uint256 target)',
  'error SubscriptionClosed()',
  'error NotFull()',
  'error NotLaunched()',
  'error AlreadyLaunched()',
  'error BadParams()',
  'error ConversionUnavailable()',
  'error Slippage(uint256 out, uint256 minOut)',
  'error UnknownProject()',
  'error UnknownToken()',
  'error ZeroAmount()',
] as const;

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
  'function name() view returns (string)',
  'function nonces(address) view returns (uint256)',
] as const;

export type FlapProjectState = 'open' | 'full' | 'launched' | 'expired';
const STATE_BY_INDEX: FlapProjectState[] = ['open', 'full', 'launched', 'expired'];

export interface FlapProject {
  id: number;
  name: string;
  symbol: string;
  meta: string;
  quoteToken: string; // zero = BNB
  /** Pair asset matched by quoteToken; null if not in the 59 list. */
  asset: PairAsset | null;
  target: bigint;
  minSubscribeQuote: bigint;
  poolRaised: bigint;
  creatorPending: bigint;
  deadline: number;
  fullAt: number;
  shareToken: string;
  flapToken: string; // '' until launched
  flapTotal: bigint;
  sharesAtLaunch: bigint;
  launched: boolean;
  state: FlapProjectState;
  /** From meta JSON when fetchable; '' otherwise (never invented). */
  description: string;
  image: string;
}

const readContract = (cfg: ProtocolRuntimeConfig): Contract => {
  if (!flapPresaleConfigured())
    throw new Error('flap 认购合约尚未部署（地址配置位未填）');
  return new Contract(
    FLAP_PRESALE_CONFIG.address,
    FLAP_PRESALE_ABI as unknown as string[],
    getProvider(cfg)
  );
};

async function signerOf(provider: Eip1193Provider) {
  return new BrowserProvider(provider as never).getSigner();
}
const writeContract = async (provider: Eip1193Provider): Promise<Contract> => {
  if (!flapPresaleConfigured())
    throw new Error('flap 认购合约尚未部署（地址配置位未填）');
  return new Contract(
    FLAP_PRESALE_CONFIG.address,
    FLAP_PRESALE_ABI as unknown as string[],
    await signerOf(provider)
  );
};

export const assetForQuote = (quoteToken: string): PairAsset | null =>
  PAIR_ASSETS.find(
    (a) => a.address.toLowerCase() === quoteToken.toLowerCase()
  ) ?? null;

/** Privacy subscribe/exit availability for a project. Non-BNB stays
 *  disabled until that asset's WBNB direct-pair depth is verified. */
export const privacyPathFor = (
  p: Pick<FlapProject, 'quoteToken' | 'asset'>
): { enabled: boolean; reason: 'bnb' | 'depth-unchecked' | 'unknown-asset' } => {
  if (p.quoteToken === ZeroAddress) return { enabled: true, reason: 'bnb' };
  if (!p.asset) return { enabled: false, reason: 'unknown-asset' };
  return { enabled: false, reason: 'depth-unchecked' };
};

// ------------------------------------------------------------------ reads
export async function fetchFlapProjects(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<FlapProject[]> {
  const c = readContract(cfg);
  const count = Number(await c.projectCount());
  const ids = Array.from({ length: Math.min(count, 100) }, (_, i) => count - i);
  const projects: FlapProject[] = [];
  for (const id of ids) {
    const [raw, stateIdx] = await Promise.all([c.getProject(id), c.stateOf(id)]);
    const quoteToken = getAddress(String(raw.quoteToken));
    const p: FlapProject = {
      id,
      name: String(raw.name),
      symbol: String(raw.symbol),
      meta: String(raw.meta),
      quoteToken,
      asset: assetForQuote(quoteToken),
      target: BigInt(raw.target),
      minSubscribeQuote: BigInt(raw.minSubscribeQuote),
      poolRaised: BigInt(raw.poolRaised),
      creatorPending: BigInt(raw.creatorPending),
      deadline: Number(raw.deadline),
      fullAt: Number(raw.fullAt),
      shareToken: getAddress(String(raw.shareToken)),
      flapToken:
        String(raw.flapToken) === ZeroAddress ? '' : getAddress(String(raw.flapToken)),
      flapTotal: BigInt(raw.flapTotal),
      sharesAtLaunch: BigInt(raw.sharesAtLaunch),
      launched: Boolean(raw.launched),
      state: STATE_BY_INDEX[Number(stateIdx)] ?? 'open',
      description: '',
      image: '',
    };
    projects.push(p);
  }
  // Meta JSON (description/image) best-effort; failure leaves blanks.
  await Promise.all(
    projects.map(async (p) => {
      try {
        const url = ipfsToGateway(p.meta.startsWith('ipfs://') ? p.meta : `ipfs://${p.meta}`);
        if (!url) return;
        const r = await fetch(url);
        if (!r.ok) return;
        const j = (await r.json()) as Record<string, unknown>;
        p.description = String(j.description ?? '');
        const img = String(j.image ?? j.imageUrl ?? '');
        p.image = img ? ipfsToGateway(img.startsWith('ipfs://') || /^https?:/.test(img) ? img : `ipfs://${img}`) : '';
      } catch {
        /* blanks stay */
      }
    })
  );
  return projects;
}

export async function fetchErc20Balance(
  token: string,
  account: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<bigint> {
  const c = new Contract(token, ERC20_ABI as unknown as string[], getProvider(cfg));
  return BigInt(await c.balanceOf(account));
}

// ------------------------------------------------------------ fee / bounds
/** BNB-project subscribe split for a gross Shielded-BNB amount. */
export function subscribeSplitBnb(grossWei: bigint): {
  protocolFee: bigint;
  creatorFee: bigint;
  poolIn: bigint;
} {
  const protocolFee = grossWei / 100n;
  const net = grossWei - protocolFee;
  const creatorFee = (net * 20n) / 9900n;
  return { protocolFee, creatorFee, poolIn: net - creatorFee };
}

/** Smallest gross whose pool credit is exactly `wanted` (BNB project). */
export function grossForPoolIn(wanted: bigint): bigint {
  let gross = (wanted * 10000n) / 9880n;
  for (let i = 0; i < 10000; i++) {
    const { poolIn } = subscribeSplitBnb(gross);
    if (poolIn === wanted) return gross;
    gross += poolIn < wanted ? wanted - poolIn + 1n : -1n;
  }
  return gross;
}

export interface SubscribeCheck {
  ok: boolean;
  poolIn: bigint;
  exactFill: boolean;
  /** Machine-readable failure for UI copy. */
  error?: 'below-min' | 'above-cap' | 'exceeds-remaining' | 'closed' | 'zero';
  /** Gross that exactly fills the remaining pool (BNB projects). */
  grossToFill: bigint;
}

/** Validate a privacy subscribe gross against min 0.01 / cap 1.0 /
 *  remaining, mirroring the contract (exact-fill may go below min;
 *  the cap has no exception). BNB projects only — non-BNB privacy
 *  subscribe is depth-gated off (see privacyPathFor). */
export function checkSubscribeBnb(grossWei: bigint, p: FlapProject): SubscribeCheck {
  const remaining = p.target > p.poolRaised ? p.target - p.poolRaised : 0n;
  const grossToFill = remaining > 0n ? grossForPoolIn(remaining) : 0n;
  const { poolIn } = subscribeSplitBnb(grossWei);
  const exactFill = poolIn === remaining && remaining > 0n;
  const base = { poolIn, exactFill, grossToFill };
  if (p.state !== 'open') return { ...base, ok: false, error: 'closed' };
  if (grossWei <= 0n) return { ...base, ok: false, error: 'zero' };
  if (grossWei - grossWei / 100n > MAX_SUBSCRIBE_NET_WEI)
    return { ...base, ok: false, error: 'above-cap' };
  if (poolIn > remaining) return { ...base, ok: false, error: 'exceeds-remaining' };
  if (grossWei < MIN_SUBSCRIBE_GROSS_WEI && !exactFill)
    return { ...base, ok: false, error: 'below-min' };
  return { ...base, ok: true };
}

/** Split a large subscribe into tranches each within [0.01, cap]
 *  (final tranche may be the exact-fill below min). Returns null
 *  when the total cannot be split validly. */
export function planSubscribeTranches(
  grossTotal: bigint,
  p: FlapProject
): bigint[] | null {
  const remaining = p.target > p.poolRaised ? p.target - p.poolRaised : 0n;
  const { poolIn } = subscribeSplitBnb(grossTotal);
  if (grossTotal <= 0n || poolIn > remaining) return null;
  if (grossTotal <= MAX_SUBSCRIBE_GROSS_WEI)
    return checkSubscribeBnb(grossTotal, p).ok ? [grossTotal] : null;
  const tranches: bigint[] = [];
  let left = grossTotal;
  while (left > MAX_SUBSCRIBE_GROSS_WEI) {
    let take = MAX_SUBSCRIBE_GROSS_WEI;
    // Keep the remainder at/above the minimum unless it exact-fills.
    if (left - take < MIN_SUBSCRIBE_GROSS_WEI) take = left - MIN_SUBSCRIBE_GROSS_WEI;
    tranches.push(take);
    left -= take;
  }
  tranches.push(left);
  // Validate sequentially against a moving pool.
  let raised = p.poolRaised;
  for (const t of tranches) {
    const chk = checkSubscribeBnb(t, { ...p, poolRaised: raised });
    if (!chk.ok) return null;
    raised += chk.poolIn;
  }
  return tranches;
}

/** Public-path check: gross quote vs per-project minimum (exact-fill
 *  may go below), no note cap (public shares are not notes). */
export function checkSubscribePublic(
  grossQuote: bigint,
  p: FlapProject
): { ok: boolean; poolIn: bigint; error?: 'below-min' | 'exceeds-remaining' | 'closed' | 'zero' } {
  const protocolFee = grossQuote / 100n;
  const net = grossQuote - protocolFee;
  const creatorFee = (net * 20n) / 9900n;
  const poolIn = net - creatorFee;
  const remaining = p.target > p.poolRaised ? p.target - p.poolRaised : 0n;
  if (p.state !== 'open') return { ok: false, poolIn, error: 'closed' };
  if (grossQuote <= 0n) return { ok: false, poolIn, error: 'zero' };
  if (p.quoteToken === ZeroAddress && poolIn > remaining)
    return { ok: false, poolIn, error: 'exceeds-remaining' };
  if (grossQuote < p.minSubscribeQuote && poolIn !== remaining)
    return { ok: false, poolIn, error: 'below-min' };
  return { ok: true, poolIn };
}

// ------------------------------------------------------- shielded quotes
function requireChannel(): number {
  if (!flapPrivacyWired())
    throw new Error('flap 认购隐私通道尚未注册（地址/通道配置位未填）');
  return FLAP_PRESALE_CONFIG.channelId as number;
}

/** Forced-channel quote for a privacy subscribe (BNB projects). */
export function quoteFlapSubscribeShield(p: FlapProject, grossWei: bigint): ShieldQuote {
  const channelId = requireChannel();
  const chk = checkSubscribeBnb(grossWei, p);
  if (!chk.ok) throw new Error(`认购金额不合规：${chk.error}`);
  const { protocolFee, poolIn } = subscribeSplitBnb(grossWei);
  return {
    channelId,
    channelLabel: 'flap 认购',
    grossOut: poolIn,
    netOut: poolIn,
    feeWei: protocolFee,
    extraData: '0x',
  };
}

/** Forced-channel quote for a privacy exit (BNB projects). */
export async function quoteFlapExitShield(
  p: FlapProject,
  shares: bigint,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<ShieldQuote> {
  const channelId = requireChannel();
  const c = readContract(cfg);
  const gross = BigInt(await c.quoteExitGross(p.id, shares));
  if (gross <= 0n) throw new Error('当前状态不能退出（已凑满/已发射）');
  const feeWei = gross / 100n;
  return {
    channelId,
    channelLabel: 'flap 认购退出',
    grossOut: gross,
    netOut: gross - feeWei,
    feeWei,
    extraData: '0x',
  };
}

/** Privacy subscribe: spend Shielded BNB, receive share note.
 *  Large amounts must be split by the caller (planSubscribeTranches)
 *  so every share note stays ≤1.0 BNB pool credit. */
export async function flapSubscribeShield(args: {
  project: FlapProject;
  grossWei: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: (label: string) => void;
}): Promise<{ txHash: string; shares: bigint }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const quote = quoteFlapSubscribeShield(args.project, args.grossWei);
  const res = await shieldTrade({
    token: args.project.shareToken,
    tokenSymbol: `${args.project.symbol} 份额`,
    tokenDecimals: 18,
    isBuy: true,
    amountIn: args.grossWei,
    quote,
    slippageBps: 0, // pool credit is exact for BNB projects
    selfSubmitProvider: null,
    cfg,
    onProgress: args.onProgress,
    requote: async (amount) => quoteFlapSubscribeShield(args.project, amount),
  });
  return { txHash: res.txHash, shares: res.amountY };
}

/** Privacy exit: sell share note back to Shielded BNB. */
export async function flapExitShield(args: {
  project: FlapProject;
  shares: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: (label: string) => void;
}): Promise<{ txHash: string; bnbOut: bigint }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const quote = await quoteFlapExitShield(args.project, args.shares, cfg);
  const res = await shieldTrade({
    token: args.project.shareToken,
    tokenSymbol: `${args.project.symbol} 份额`,
    tokenDecimals: 18,
    isBuy: false,
    amountIn: args.shares,
    quote,
    slippageBps: 0,
    selfSubmitProvider: null,
    cfg,
    onProgress: args.onProgress,
    requote: async (amount) => quoteFlapExitShield(args.project, amount, cfg),
  });
  return { txHash: res.txHash, bnbOut: res.amountY };
}

/** One redemption tranche (≤ maxRedeemShares): unwrap shares to a
 *  fresh address, permit-sign, dust-buy the flap token on the
 *  presale channel. The fresh key lives only in memory for this
 *  call; if the dust buy fails after unwrap, shares sit at the
 *  fresh address — the error carries that address so the UI can
 *  surface claimPublic recovery instead of hiding it. */
export async function flapRedeemTranche(args: {
  project: FlapProject;
  shares: bigint;
  account: string;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: (label: string) => void;
}): Promise<{ txHash: string; flapOut: bigint }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const channelId = requireChannel();
  const p = args.project;
  if (!p.launched || !p.flapToken) throw new Error('项目尚未发射，不能兑换');
  const c = readContract(cfg);
  const maxShares = BigInt(await c.maxRedeemShares(p.id));
  if (args.shares > maxShares)
    throw new Error(
      `单笔兑换封顶 ${formatUnits(maxShares, 18)} 份额（1.0 BNB 等值），请拆分兑换`
    );
  const expected = BigInt(await c.quoteRedeem(p.id, args.shares));
  if (expected <= 0n) throw new Error('兑换报价为零');

  const fresh = Wallet.createRandom();
  args.onProgress?.('份额票据解包到一次性地址…');
  await shieldWithdraw({
    account: args.account,
    recipient: fresh.address,
    token: p.shareToken,
    amount: args.shares,
    selfSubmitProvider: null,
    cfg,
    onProgress: args.onProgress,
  });
  try {
    const shareTok = new Contract(
      p.shareToken,
      ERC20_ABI as unknown as string[],
      getProvider(cfg)
    );
    const [name, nonce, bal] = await Promise.all([
      shareTok.name() as Promise<string>,
      shareTok.nonces(fresh.address) as Promise<bigint>,
      shareTok.balanceOf(fresh.address) as Promise<bigint>,
    ]);
    if (BigInt(bal) < args.shares) throw new Error('解包份额未到账');
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const sig = await fresh.signTypedData(
      {
        name,
        version: '1',
        chainId: cfg.chainId,
        verifyingContract: p.shareToken,
      },
      {
        Permit: [
          { name: 'owner', type: 'address' },
          { name: 'spender', type: 'address' },
          { name: 'value', type: 'uint256' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' },
        ],
      },
      {
        owner: fresh.address,
        spender: FLAP_PRESALE_CONFIG.address,
        value: args.shares,
        nonce: BigInt(nonce),
        deadline,
      }
    );
    const { v, r, s } = Signature.from(sig);
    const extraData = AbiCoder.defaultAbiCoder().encode(
      ['uint256', 'address', 'uint256', 'uint256', 'uint8', 'bytes32', 'bytes32'],
      [p.id, fresh.address, args.shares, deadline, v, r, s]
    );
    const dust = 10n ** 14n; // 0.0001 BNB, under MAX_REDEEM_DUST 0.001
    const quote: ShieldQuote = {
      channelId,
      channelLabel: 'flap 认购兑换',
      grossOut: expected,
      netOut: expected,
      feeWei: dust / 100n,
      extraData,
    };
    args.onProgress?.('兑换份额为无名持仓…');
    const res = await shieldTrade({
      token: p.flapToken,
      tokenSymbol: p.symbol,
      tokenDecimals: 18,
      isBuy: true,
      amountIn: dust,
      quote,
      slippageBps: 100, // 1% guard on the pro-rata flap amount
      selfSubmitProvider: null,
      cfg,
      onProgress: args.onProgress,
    });
    return { txHash: res.txHash, flapOut: res.amountY };
  } catch (e) {
    throw new Error(
      `兑换未完成，份额已解包到一次性地址 ${fresh.address}（私钥未保存）。` +
        `可用公开兑换 claimPublic 从该地址领取，或联系支持。原因：${(e as Error).message}`
    );
  }
}

// ------------------------------------------------------------ public path
async function approveIfNeeded(
  walletProvider: Eip1193Provider,
  token: string,
  owner: string,
  spender: string,
  amount: bigint
): Promise<void> {
  const signer = await signerOf(walletProvider);
  const c = new Contract(token, ERC20_ABI as unknown as string[], signer);
  const allowance = BigInt(await c.allowance(owner, spender));
  if (allowance < amount) {
    const tx = await c.approve(spender, amount);
    await tx.wait();
  }
}

/** Public subscribe — NOT private. BNB projects cannot use it for
 *  native BNB (quote is ERC20); the contract path is for non-BNB
 *  quote assets held publicly. */
export async function flapSubscribePublic(args: {
  walletProvider: Eip1193Provider;
  account: string;
  project: FlapProject;
  grossQuote: bigint;
}): Promise<{ txHash: string }> {
  const p = args.project;
  if (p.quoteToken === ZeroAddress)
    throw new Error('BNB 配对项目走隐私认购，公开路径只用于非 BNB 配对资产');
  const chk = checkSubscribePublic(args.grossQuote, p);
  if (!chk.ok) throw new Error(`公开认购金额不合规：${chk.error}`);
  await approveIfNeeded(
    args.walletProvider,
    p.quoteToken,
    args.account,
    FLAP_PRESALE_CONFIG.address,
    args.grossQuote
  );
  const c = await writeContract(args.walletProvider);
  const tx = await c.subscribePublic(p.id, args.grossQuote, args.account);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('公开认购交易失败');
  return { txHash: tx.hash as string };
}

export async function flapExitPublic(args: {
  walletProvider: Eip1193Provider;
  project: FlapProject;
  shares: bigint;
}): Promise<{ txHash: string }> {
  const c = await writeContract(args.walletProvider);
  const tx = await c.exitPublic(args.project.id, args.shares);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('公开退出交易失败');
  return { txHash: tx.hash as string };
}

export async function flapClaimPublic(args: {
  walletProvider: Eip1193Provider;
  account: string;
  project: FlapProject;
  shares: bigint;
}): Promise<{ txHash: string }> {
  const c = await writeContract(args.walletProvider);
  const tx = await c.claimPublic(args.project.id, args.shares, args.account);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('公开兑换交易失败');
  return { txHash: tx.hash as string };
}

/** Permissionless launch() once the pool is full. */
export async function flapLaunch(args: {
  walletProvider: Eip1193Provider;
  project: FlapProject;
}): Promise<{ txHash: string }> {
  const c = await writeContract(args.walletProvider);
  const tx = await c.launch(args.project.id);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('发射交易失败，资金仍在认购池，可重试');
  return { txHash: tx.hash as string };
}

/** Flush creator fees into the creator's Shielded BNB note and
 *  import that note into the local vault (secret saved at creation).
 *  Anyone may call it; the note can only be spent by the creator
 *  secret holder. */
export async function flapFlushCreatorFees(args: {
  walletProvider: Eip1193Provider;
  project: FlapProject;
  cfg?: ProtocolRuntimeConfig;
}): Promise<{ txHash: string; bnbAmount: bigint; noteImported: boolean }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const c = await writeContract(args.walletProvider);
  const tx = await c.flushCreatorFees(args.project.id, 0n);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('创建者费领取交易失败');
  let bnbAmount = 0n;
  let noteIndex: number | null = null;
  for (const log of receipt.logs) {
    try {
      const ev = c.interface.parseLog(log as never);
      if (ev?.name === 'CreatorFeesFlushed') bnbAmount = BigInt(ev.args.bnbNoteAmount);
    } catch {
      /* not a presale log */
    }
    // ShieldRouter Deposit(index, commitment, amount, depositor=presale)
    if (
      String(log.address).toLowerCase() ===
        shieldConfig(cfg).routerAddress.toLowerCase() &&
      log.topics?.[0] === keccak256(toUtf8Bytes('Deposit(uint256,uint256,uint256,address)'))
    ) {
      noteIndex = Number(BigInt(log.topics[1]));
    }
  }
  let noteImported = false;
  const secret =
    loadCreatorSecrets()[args.project.flapToken.toLowerCase()] ??
    loadCreatorSecrets()[args.project.shareToken.toLowerCase()];
  if (secret?.blinding && bnbAmount > 0n) {
    const ownerSecret = BigInt(secret.ownerSecret);
    const blinding = BigInt(secret.blinding);
    const origin = originTag(FLAP_PRESALE_CONFIG.address);
    const note: ShieldNote = {
      id: `flap-creator-${args.project.id}-${Date.now().toString(36)}`,
      chainId: cfg.chainId,
      routerAddress: shieldConfig(cfg).routerAddress.toLowerCase(),
      token: null,
      amount: bnbAmount.toString(),
      ownerSecret: ownerSecret.toString(),
      blinding: blinding.toString(),
      originType: 0,
      origin: origin.toString(),
      originBlinding: null,
      originSecret: null,
      originSalt: randomField().toString(),
      depositAddress: FLAP_PRESALE_CONFIG.address.toLowerCase(),
      index: noteIndex,
      commitment: commitmentOfFields(null, bnbAmount, ownerSecret, blinding, origin).toString(),
      status: noteIndex != null ? 'unspent' : 'pending',
      createdAt: Date.now(),
      source: 'flap-creator-fee',
    };
    saveShieldNotes([...loadShieldNotes(), note]);
    await flushVaultPersist();
    noteImported = true;
  }
  return { txHash: tx.hash as string, bnbAmount, noteImported };
}

// ------------------------------------------------------------------ create
export function predictFlapToken(
  salt: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): string {
  void cfg; // portal/impl are build-time constants (one network per build)
  const impl = TOKEN_IMPL_V3;
  const portal = PORTAL;
  const initCode =
    '0x3d602d80600a3d3981f3363d3d373d3d3d363d73' +
    impl.slice(2).toLowerCase() +
    '5af43d82803e903d91602b57fd5bf3';
  return getCreate2Address(portal, salt, keccak256(initCode));
}

/** Mine a salt whose predicted flap token ends in 8888 (chunked so
 *  the UI stays responsive; ~65k hashes expected). */
export async function mineFlapSalt(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID),
  onProgress?: (tries: number) => void
): Promise<{ salt: string; predictedToken: string; tries: number }> {
  let salt = keccak256(
    toUtf8Bytes(`unnamed-flap-presale-${Date.now()}-${Math.random()}`)
  );
  let tries = 0;
  for (;;) {
    for (let i = 0; i < 4000; i++) {
      tries++;
      const token = predictFlapToken(salt, cfg);
      if (token.toLowerCase().endsWith('8888'))
        return { salt, predictedToken: token, tries };
      salt = keccak256(salt);
    }
    onProgress?.(tries);
    await new Promise((r) => setTimeout(r, 0));
  }
}

export interface CreateFlapProjectParams {
  name: string;
  symbol: string;
  /** Meta CID (flap metadata JSON; creator field = presale address). */
  meta: string;
  asset: PairAsset;
  /** Pool target in quote wei. BNB: 0 = contract default 16.21. */
  targetQuote: bigint;
  /** Non-BNB public minimum (gross quote); 0 = contract default. */
  minSubscribeQuote: bigint;
  durationSec: number;
}

/** Wallet-signed creation (sender visible on-chain). Creator secret
 *  is persisted in the encrypted vault BEFORE broadcast. */
export async function createFlapProject(args: {
  walletProvider: Eip1193Provider;
  account: string;
  params: CreateFlapProjectParams;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: (label: string) => void;
}): Promise<{ txHash: string; projectId: number; shareToken: string; predictedToken: string }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  if (!flapPresaleConfigured())
    throw new Error('flap 认购合约尚未部署（地址配置位未填）');
  const p = args.params;
  if (!p.name.trim() || p.name.length > 64) throw new Error('币名必填且不超过 64 字符');
  if (!p.symbol.trim() || p.symbol.length > 16) throw new Error('符号必填且不超过 16 字符');
  if (!p.meta.trim() || p.meta.length > 256) throw new Error('先上传头像/简介生成 meta');
  if (p.asset.symbol !== 'BNB' && p.targetQuote <= 0n)
    throw new Error('非 BNB 配对必须给毕业目标额');

  args.onProgress?.('挖 8888 尾号 salt…');
  const { salt, predictedToken } = await mineFlapSalt(cfg, (t) =>
    args.onProgress?.(`挖 8888 尾号 salt…已试 ${t} 次`)
  );
  const creatorSecret = randomField();
  const creatorBlinding = randomField();
  const creatorOwnerId = ownerId(creatorSecret);
  const secretRecord = {
    ownerSecret: creatorSecret.toString(),
    ownerId: creatorOwnerId.toString(),
    creatorAddress: args.account,
    blinding: creatorBlinding.toString(),
  };
  saveCreatorSecret(predictedToken, secretRecord);
  await flushVaultPersist();

  const c = await writeContract(args.walletProvider);
  const tx = await c.createProject({
    name: p.name.trim(),
    symbol: p.symbol.trim(),
    meta: p.meta.trim(),
    salt,
    dexId: 0,
    quoteToken: p.asset.address,
    targetQuote: p.targetQuote,
    minSubscribeQuote: p.asset.symbol === 'BNB' ? 0n : p.minSubscribeQuote,
    duration: BigInt(p.durationSec),
    creatorOwnerId,
    creatorBlinding,
  });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('创建交易失败');
  let projectId = 0;
  let shareToken = '';
  for (const log of receipt.logs) {
    try {
      const ev = c.interface.parseLog(log as never);
      if (ev?.name === 'ProjectCreated') {
        projectId = Number(ev.args.projectId);
        shareToken = getAddress(String(ev.args.shareToken));
      }
    } catch {
      /* ignore */
    }
  }
  if (shareToken) {
    saveCreatorSecret(shareToken, secretRecord);
    await flushVaultPersist();
  }
  return { txHash: tx.hash as string, projectId, shareToken, predictedToken };
}

/** On-chain per-redemption share cap (1.0 BNB-equivalent). */
export async function fetchMaxRedeemShares(
  projectId: number,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID)
): Promise<bigint> {
  return BigInt(await readContract(cfg).maxRedeemShares(projectId));
}
