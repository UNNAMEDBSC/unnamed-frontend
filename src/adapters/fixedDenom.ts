/**
 * FixedDenomPool (Tornado-style fixed-denomination privacy pool),
 * BSC mainnet only. Separate pool/tree from the ShieldRouter trading
 * pool and from the ShieldTransferV2 shielded-transfer pool — notes
 * never mix (tagged by routerAddress = this pool).
 *
 * Deposit exactly 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB (depositor + denomination public),
 * withdraw the whole note to ANY recipient address. The link between
 * a deposit and a withdrawal is hidden inside the anonymity set of
 * same-denomination deposits; addresses, denominations, fees and
 * times are public, and a small anonymity set means weak privacy.
 * Fees: mandatory 0.1% protocol fee (floor(denom/1000), circuit +
 * contract enforced, hardcoded recipient) plus a separate relayer
 * fee chosen by the withdrawer. Recipient receives
 * denomination - protocolFee - relayerFee. Withdrawals are submitted
 * via the relayer endpoint first (relayer pays gas, collects the
 * relayer fee); on relayer failure the wallet self-submits the same
 * proof after a nullifierUsed check (fee binds amount, not
 * submitter) and the submitter address is then public.
 * UNAUDITED, single-party test Groth16 setup for the fixed_withdraw
 * circuit. Lost note credential = funds unrecoverable.
 */
import { BrowserProvider, Contract, Interface, ZeroAddress, getAddress } from 'ethers';
import { getRuntimeConfig, type ProtocolRuntimeConfig } from './config';
import { getProvider } from './chain';
import { loadArtifacts, releaseArtifactMemory } from './artifacts';
import {
  flushVaultPersist,
  getOrCreateSalt,
  loadShieldNotes,
  loadShieldPending,
  saveShieldNotes,
  saveShieldPending,
  shieldNoteChainId,
} from './notes';
import {
  FIXED_DENOMINATIONS,
  ShieldMerkleTree,
  buildFixedWithdrawInput,
  fixedProtocolFee,
  isFixedDenomination,
  makeDepositNote,
  type ShieldNote,
  type ShieldPendingOp,
} from '@/lib/shield-notes';
import { noteCommitment, nullifierHash, originTag, ownerId } from '@/lib/poseidon2';
import { isEstimateFailure } from '@/lib/plainError';
import type { Eip1193Provider } from '@/types/protocol';

export { FIXED_DENOMINATIONS, fixedProtocolFee, isFixedDenomination };

/**
 * ================================================================
 * SINGLE-POINT CONFIG — the deployed FixedDenomPool address lives
 * here and only here. (If it were ever reset to the zero address,
 * the panel would show "not configured yet" and every
 * deposit/withdraw/sync would be refused.) The deploy block needs
 * no config: it is located automatically by binary search on
 * eth_getCode and cached per pool address.
 * ================================================================
 */
export const FIXED_DENOM_POOL_ADDRESS = '0x8b88dD1205ca5537504fcA85ea7992F3891c1452';

export const isFixedDenomConfigured = (): boolean =>
  FIXED_DENOM_POOL_ADDRESS !== ZeroAddress;

const POOL = FIXED_DENOM_POOL_ADDRESS.toLowerCase();

/** Relayer submission endpoint for fixed-denomination withdrawals.
 *  Request: {poolAddress, chainId:56, proof:[16 strings],
 *  publicSignals:[6 strings], recipient} -> {txHash} | {error}. */
export const FIXED_RELAY_URL = 'https://relay.unnamed.meme/relay/fixed-withdraw';
/** Default relayer fee: 0.0002 BNB, separate from the 0.1% protocol
 *  fee. Covers submitter gas; the relay endpoint rejects below
 *  0.00012 BNB. On wallet self-submit fallback this fee returns to
 *  the user. */
export const DEFAULT_FIXED_RELAYER_FEE_WEI = 200_000_000_000_000n; // 0.0002 BNB
export const MIN_FIXED_RELAYER_FEE_WEI = 120_000_000_000_000n; // 0.00012 BNB

export const FIXED_DENOM_ABI = [
  'function deposit(uint256 ownerId, uint256 blinding) payable returns (uint256)',
  'function withdraw(uint256[16] proof, uint256[6] publicSignals, address recipient)',
  'function nextIndex() view returns (uint256)',
  'function currentRoot() view returns (uint256)',
  'function depositsPaused() view returns (bool)',
  'function outstandingTotal() view returns (uint256)',
  'function outstandingByDenomination(uint256) view returns (uint256)',
  'function depositsByDenomination(uint256) view returns (uint256)',
  'function withdrawalsByDenomination(uint256) view returns (uint256)',
  'function totalDeposits() view returns (uint256)',
  'function totalWithdrawals() view returns (uint256)',
  'function totalProtocolFees() view returns (uint256)',
  'function totalRelayerFees() view returns (uint256)',
  'function nullifierUsed(uint256) view returns (bool)',
  'event Deposit(uint256 indexed index, uint256 commitment, uint256 denomination, address indexed depositor)',
  'event Withdraw(address indexed recipient, uint256 denomination, uint256 relayerFee, uint256 protocolFee)',
] as const;

export type FixedProgress = (label: string) => void;

function requireConfigured(cfg: ProtocolRuntimeConfig): void {
  if (cfg.chainId !== 56) throw new Error('Fixed-denomination pool is BSC mainnet only');
  if (!isFixedDenomConfigured())
    throw new Error('Fixed-denomination pool contract is not configured in this build yet');
}

export interface FixedDenomState {
  nextIndex: number;
  currentRoot: bigint;
  depositsPaused: boolean;
  outstandingWei: bigint;
  totalDeposits: number;
  totalWithdrawals: number;
  totalProtocolFeesWei: bigint;
  totalRelayerFeesWei: bigint;
  /** Per-denomination stats keyed by denomination wei string.
   *  Anonymity-set size = deposits - withdrawals (unwithdrawn only). */
  byDenomination: Record<
    string,
    { deposits: number; withdrawals: number; outstandingWei: bigint }
  >;
}

export async function fetchFixedDenomState(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<FixedDenomState> {
  requireConfigured(cfg);
  const c = new Contract(FIXED_DENOM_POOL_ADDRESS, FIXED_DENOM_ABI as unknown as string[], getProvider(cfg));
  const [nextIndex, currentRoot, depositsPaused, outstanding, totalDeposits, totalWithdrawals,
    totalProtocolFees, totalRelayerFees, ...perDenom] = await Promise.all([
    c.nextIndex(), c.currentRoot(), c.depositsPaused(), c.outstandingTotal(),
    c.totalDeposits(), c.totalWithdrawals(), c.totalProtocolFees(), c.totalRelayerFees(),
    ...FIXED_DENOMINATIONS.flatMap((d) => [
      c.depositsByDenomination(d), c.withdrawalsByDenomination(d), c.outstandingByDenomination(d),
    ]),
  ]);
  const byDenomination: FixedDenomState['byDenomination'] = {};
  FIXED_DENOMINATIONS.forEach((d, i) => {
    byDenomination[d.toString()] = {
      deposits: Number(perDenom[i * 3]),
      withdrawals: Number(perDenom[i * 3 + 1]),
      outstandingWei: BigInt(perDenom[i * 3 + 2]),
    };
  });
  return {
    nextIndex: Number(nextIndex),
    currentRoot: BigInt(currentRoot),
    depositsPaused: Boolean(depositsPaused),
    outstandingWei: BigInt(outstanding),
    totalDeposits: Number(totalDeposits),
    totalWithdrawals: Number(totalWithdrawals),
    totalProtocolFeesWei: BigInt(totalProtocolFees),
    totalRelayerFeesWei: BigInt(totalRelayerFees),
    byDenomination,
  };
}

/** First block containing pool code, found by binary search so the
 *  address above stays the only config point. Cached per pool. */
async function deployBlock(cfg: ProtocolRuntimeConfig): Promise<number> {
  const key = `unnamed.fixedDenom.deployBlock.56.${POOL}`;
  try {
    const cached = Number(localStorage.getItem(key));
    if (Number.isInteger(cached) && cached > 0) return cached;
  } catch { /* search */ }
  const provider = getProvider(cfg);
  const head = await provider.getBlockNumber();
  if ((await provider.getCode(FIXED_DENOM_POOL_ADDRESS, head)) === '0x')
    throw new Error('Fixed-denomination pool has no code on BSC — address not deployed?');
  let lo = 0;
  let hi = head;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await provider.getCode(FIXED_DENOM_POOL_ADDRESS, mid)) === '0x') lo = mid + 1;
    else hi = mid;
  }
  try { localStorage.setItem(key, String(lo)); } catch { /* memory only */ }
  return lo;
}

const LEAF_KEY = `unnamed.leaves.v1.56.${POOL}`;

/** Relay leaf index first: public BSC RPCs cap eth_getLogs at ~100
 *  blocks, so a browser full scan from the deploy block fails
 *  (sync-failed toast, anonymity set stuck at —). Root is verified
 *  against chain in freshTree before any proof uses these leaves. */
async function fetchLeavesViaRelay(pool: string): Promise<bigint[] | null> {
  try {
    const res = await fetch(`https://relay.unnamed.meme/relay/pool-leaves?pool=${pool}`);
    if (!res.ok) return null;
    const body = (await res.json()) as { leaves?: unknown };
    if (!Array.isArray(body.leaves) || body.leaves.some((x) => typeof x !== 'string')) return null;
    return body.leaves.map((x) => BigInt(x as string));
  } catch { return null; }
}

async function fetchLeaves(cfg: ProtocolRuntimeConfig): Promise<bigint[]> {
  const viaRelay = await fetchLeavesViaRelay('fixed');
  if (viaRelay) return viaRelay;
  const provider = getProvider(cfg);
  const iface = new Interface(FIXED_DENOM_ABI as unknown as string[]);
  const head = await provider.getBlockNumber();
  const start = await deployBlock(cfg);
  const byIndex = new Map<number, bigint>();
  let from = start;
  try {
    const raw = localStorage.getItem(LEAF_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as { leaves: string[]; lastBlock: number };
      if (Array.isArray(cached.leaves) && cached.lastBlock >= start && cached.lastBlock <= head) {
        cached.leaves.forEach((leaf, i) => byIndex.set(i, BigInt(leaf)));
        from = cached.lastBlock + 1;
      }
    }
  } catch { /* rescan */ }
  const topic = iface.getEvent('Deposit')!.topicHash;
  const CHUNK = 2000;
  for (let f = from; f <= head; f += CHUNK) {
    const logs = await provider.getLogs({
      address: FIXED_DENOM_POOL_ADDRESS,
      topics: [topic],
      fromBlock: f,
      toBlock: Math.min(head, f + CHUNK - 1),
    });
    for (const log of logs) {
      const parsed = iface.parseLog(log);
      if (parsed) byIndex.set(Number(parsed.args.index), BigInt(parsed.args.commitment));
    }
  }
  const leaves: bigint[] = [];
  for (let i = 0; i < byIndex.size; i++) {
    const leaf = byIndex.get(i);
    if (leaf == null) throw new Error(`leaf scan gap at index ${i} — RPC syncing, retry`);
    leaves.push(leaf);
  }
  try {
    localStorage.setItem(LEAF_KEY, JSON.stringify({ leaves: leaves.map(String), lastBlock: head }));
  } catch { /* memory only */ }
  return leaves;
}

const isFixedNote = (n: ShieldNote): boolean =>
  shieldNoteChainId(n) === 56 && n.routerAddress === POOL && !n.token;

export function fixedDenomNotes(): ShieldNote[] {
  if (!isFixedDenomConfigured()) return [];
  return loadShieldNotes()
    .filter(isFixedNote)
    .sort((a, b) => b.createdAt - a.createdAt);
}

async function freshTree(cfg: ProtocolRuntimeConfig): Promise<ShieldMerkleTree> {
  const [leaves, state] = await Promise.all([fetchLeaves(cfg), fetchFixedDenomState(cfg)]);
  if (leaves.length !== state.nextIndex)
    throw new Error(`Leaf list incomplete (${leaves.length}/${state.nextIndex}) — retry in a few seconds`);
  const tree = new ShieldMerkleTree(leaves);
  if (tree.root() !== state.currentRoot)
    throw new Error('Local Merkle root does not match chain — retry');
  const idx = new Map(leaves.map((l, i) => [l.toString(), i]));
  const read = new Contract(
    FIXED_DENOM_POOL_ADDRESS, FIXED_DENOM_ABI as unknown as string[], getProvider(cfg)
  );
  let changed = false;
  const notes = await Promise.all(
    loadShieldNotes().map(async (n) => {
      if (!isFixedNote(n)) return n;
      let next = n;
      const i = idx.get(n.commitment);
      if (i != null && (n.index !== i || n.status === 'pending')) {
        next = { ...next, index: i, status: n.status === 'pending' ? ('unspent' as const) : n.status };
      }
      // Reconcile spent status on-chain (e.g. withdrawn from another
      // device with an imported credential).
      if (next.status === 'unspent' && next.index != null) {
        try {
          const used = Boolean(
            await read.nullifierUsed(nullifierHash(BigInt(next.ownerSecret), BigInt(next.commitment)))
          );
          if (used) next = { ...next, status: 'spent' as const };
        } catch { /* RPC hiccup — keep local status */ }
      }
      if (next !== n) changed = true;
      return next;
    })
  );
  if (changed) {
    saveShieldNotes(notes);
    await flushVaultPersist();
  }
  return tree;
}

/** Sync leaves/indices/status; returns pool state. */
export async function syncFixedDenom(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<FixedDenomState> {
  requireConfigured(cfg);
  const state = await fetchFixedDenomState(cfg);
  // Leaf/status reconcile is best-effort for display sync; withdraw
  // still hard-requires a root-verified tree via freshTree.
  await freshTree(cfg).catch(() => undefined);
  return state;
}

// ---- proving ----------------------------------------------------------------

async function proveFixedWithdraw(
  input: Record<string, string | string[]>,
  cfg: ProtocolRuntimeConfig,
  onProgress?: FixedProgress
): Promise<{ proof16: string[]; publicSignals: string[] }> {
  const requests = [
    { url: cfg.circuits.fixedWithdrawWasmUrl, label: 'fixed withdraw wasm' },
    { url: cfg.circuits.fixedWithdrawZkeyUrl, label: 'fixed withdraw zkey' },
  ];
  const [wasm, zkey] = await loadArtifacts(requests, (label) => onProgress?.(label));
  onProgress?.('Generating ZK proof locally… / 本地生成 ZK 证明…');
  const snarkjs = (await import('snarkjs')) as unknown as {
    groth16: {
      fullProve: (i: Record<string, string | string[]>, w: Uint8Array, z: Uint8Array) =>
        Promise<{ proof: unknown; publicSignals: string[] }>;
      exportSolidityCallData: (p: unknown, s: string[]) => Promise<string>;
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

async function walletContract(walletProvider: Eip1193Provider, cfg: ProtocolRuntimeConfig): Promise<Contract> {
  const provider = new BrowserProvider(walletProvider as never);
  const walletChainId = Number((await provider.getNetwork()).chainId);
  if (walletChainId !== cfg.chainId)
    throw new Error(`Wallet is on chain ${walletChainId}; switch it to BSC (56) first`);
  const signer = await provider.getSigner();
  return new Contract(FIXED_DENOM_POOL_ADDRESS, FIXED_DENOM_ABI as unknown as string[], signer);
}

async function sendWithGasFallback(
  call: (overrides?: { gasLimit: bigint }) => Promise<{ hash: string; wait: () => Promise<unknown> }>,
  gasLimit: bigint,
  onProgress?: FixedProgress
): Promise<string> {
  let tx: { hash: string; wait: () => Promise<unknown> };
  try {
    tx = await call();
  } catch (e) {
    if (!isEstimateFailure(e)) throw e;
    onProgress?.('钱包估算手续费失败，改用固定手续费上限重试，请在钱包确认…');
    tx = await call({ gasLimit });
  }
  const receipt = (await tx.wait()) as { status?: number } | null;
  if (receipt && receipt.status !== 1) throw new Error('Transaction reverted on-chain');
  return tx.hash;
}

// ---- flows ------------------------------------------------------------------

export async function fixedDenomDeposit(args: {
  walletProvider: Eip1193Provider;
  account: string;
  denominationWei: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: FixedProgress;
}): Promise<{ txHash: string; noteId: string }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireConfigured(cfg);
  if (!isFixedDenomination(args.denominationWei))
    throw new Error('Only exactly 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB deposits are accepted');
  const state = await fetchFixedDenomState(cfg);
  if (state.depositsPaused) throw new Error('Deposits are paused by the protocol owner');
  const note = makeDepositNote({
    chainId: 56,
    routerAddress: POOL,
    depositor: args.account,
    amountWei: args.denominationWei,
    originSalt: getOrCreateSalt(args.account, 56),
  });
  note.source = 'fixed-denom-deposit';
  // Persist secret BEFORE sending funds.
  saveShieldNotes([...loadShieldNotes(), note]);
  await flushVaultPersist();
  const contract = await walletContract(args.walletProvider, cfg);
  args.onProgress?.('Confirm the deposit in your wallet… / 请在钱包确认存入…');
  const txHash = await sendWithGasFallback(
    (overrides) =>
      contract.deposit(ownerId(BigInt(note.ownerSecret)), BigInt(note.blinding), {
        value: args.denominationWei,
        ...(overrides ?? {}),
      }),
    1_300_000n,
    args.onProgress
  );
  let depositIndex: number | null = null;
  try {
    const receipt = await getProvider(cfg).getTransactionReceipt(txHash);
    const iface = new Interface(FIXED_DENOM_ABI as unknown as string[]);
    for (const log of receipt?.logs ?? []) {
      try {
        const parsed = iface.parseLog(log);
        if (parsed?.name === 'Deposit') depositIndex = Number(parsed.args.index);
      } catch { /* other contracts */ }
    }
  } catch { /* reconciled on next sync */ }
  saveShieldNotes(
    loadShieldNotes().map((n) =>
      n.id === note.id ? { ...n, index: depositIndex ?? n.index, status: 'unspent' as const } : n
    )
  );
  await flushVaultPersist();
  return { txHash, noteId: note.id };
}

/** Credential backup code for one note. Contains the FULL note
 *  secret: anyone holding it can withdraw the note. Treat it like a
 *  private key — never post it publicly. */
export interface FixedDenomCredential {
  kind: 'unnamed-fixed-denom-credential';
  version: 1;
  chainId: 56;
  pool: string;
  denomination: string;
  ownerSecret: string;
  blinding: string;
  origin: string;
  originSalt: string;
  depositAddress: string;
  commitment: string;
  index: number | null;
}

export function exportFixedDenomCredential(noteId: string): string {
  const note = fixedDenomNotes().find((n) => n.id === noteId);
  if (!note) throw new Error('credential not found');
  const credential: FixedDenomCredential = {
    kind: 'unnamed-fixed-denom-credential',
    version: 1,
    chainId: 56,
    pool: POOL,
    denomination: note.amount,
    ownerSecret: note.ownerSecret,
    blinding: note.blinding,
    origin: note.origin,
    originSalt: note.originSalt,
    depositAddress: note.depositAddress,
    commitment: note.commitment,
    index: note.index,
  };
  return btoa(unescape(encodeURIComponent(JSON.stringify(credential))));
}

/** Import a credential backup code (e.g. on a new device). Verifies
 *  the commitment recomputes, the leaf is really in the on-chain
 *  tree, and marks it spent if its nullifier is already used. */
export async function importFixedDenomCredential(args: {
  code: string;
  cfg?: ProtocolRuntimeConfig;
}): Promise<{ denominationWei: bigint; spent: boolean }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireConfigured(cfg);
  let credential: FixedDenomCredential;
  try {
    credential = JSON.parse(
      decodeURIComponent(escape(atob(args.code.trim())))
    ) as FixedDenomCredential;
  } catch {
    throw new Error('凭证码无效，检查是否复制完整 / Invalid credential code');
  }
  if (credential.kind !== 'unnamed-fixed-denom-credential' || credential.chainId !== 56 ||
      credential.pool !== POOL)
    throw new Error('凭证码不属于这个固定面额池 / Credential is not for this fixed pool');
  const denomination = BigInt(credential.denomination);
  if (!isFixedDenomination(denomination))
    throw new Error('凭证面额不是 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB / Credential denomination is not 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB');
  if (originTag(credential.depositAddress).toString() !== credential.origin)
    throw new Error('凭证码校验失败（origin 对不上）/ Credential check failed (origin)');
  const commitment = noteCommitment(
    0n, denomination, ownerId(BigInt(credential.ownerSecret)),
    BigInt(credential.blinding), BigInt(credential.origin)
  );
  if (commitment.toString() !== credential.commitment)
    throw new Error('凭证码校验失败（票据对不上）/ Credential check failed (commitment)');
  if (loadShieldNotes().some((n) => n.commitment === credential.commitment && isFixedNote(n)))
    throw new Error('这张凭证已经导入过了 / This credential is already imported');
  const tree = await freshTree(cfg);
  const index = tree.leaves.findIndex((l) => l.toString() === credential.commitment);
  if (index < 0)
    throw new Error('链上树里找不到这张凭证（存款还没确认？先同步再试）/ Credential leaf not in on-chain tree yet — sync and retry');
  const read = new Contract(
    FIXED_DENOM_POOL_ADDRESS, FIXED_DENOM_ABI as unknown as string[], getProvider(cfg)
  );
  const spent = Boolean(
    await read.nullifierUsed(nullifierHash(BigInt(credential.ownerSecret), commitment))
  );
  const note: ShieldNote = {
    id: Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10),
    chainId: 56,
    routerAddress: POOL,
    token: null,
    amount: credential.denomination,
    ownerSecret: credential.ownerSecret,
    blinding: credential.blinding,
    originType: 0,
    origin: credential.origin,
    originBlinding: null,
    originSecret: null,
    originSalt: credential.originSalt,
    depositAddress: credential.depositAddress.toLowerCase(),
    index,
    commitment: credential.commitment,
    status: spent ? 'spent' : 'unspent',
    createdAt: Date.now(),
    source: 'fixed-denom-imported',
  };
  saveShieldNotes([...loadShieldNotes(), note]);
  await flushVaultPersist();
  return { denominationWei: denomination, spent };
}

/** Submit a withdraw proof via the relayer (relayer pays gas and
 *  collects relayerFee). Throws on any failure so the caller can
 *  fall back to wallet self-submit with the same proof. */
async function submitWithdrawViaRelayer(
  proof16: string[],
  publicSignals: string[],
  recipient: string
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  let res: Response;
  try {
    res = await fetch(FIXED_RELAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        poolAddress: FIXED_DENOM_POOL_ADDRESS,
        chainId: 56,
        proof: proof16,
        publicSignals,
        recipient,
      }),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  let body: { txHash?: unknown; error?: unknown } = {};
  try {
    body = (await res.json()) as { txHash?: unknown; error?: unknown };
  } catch { /* non-JSON body handled below */ }
  if (!res.ok || typeof body.txHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(body.txHash)) {
    const detail = typeof body.error === 'string' ? body.error : `HTTP ${res.status}`;
    throw new Error(`relayer rejected withdraw: ${detail}`);
  }
  return body.txHash;
}

export interface FixedWithdrawResult {
  /** Empty only if the relayer tx landed but its hash never reached
   *  us (network drop after broadcast) — reconciled via nullifier. */
  txHash: string;
  viaRelayer: boolean;
  denominationWei: bigint;
  protocolFeeWei: bigint;
  relayerFeeWei: bigint;
  recipientAmountWei: bigint;
}

export async function fixedDenomWithdraw(args: {
  walletProvider: Eip1193Provider;
  noteId: string;
  recipient: string;
  relayerFeeWei?: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: FixedProgress;
}): Promise<FixedWithdrawResult> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireConfigured(cfg);
  let recipient: string;
  try {
    recipient = getAddress(args.recipient.trim());
  } catch {
    throw new Error('收款地址不是有效的 0x 地址 / Recipient is not a valid 0x address');
  }
  if (recipient === ZeroAddress)
    throw new Error('收款地址不是有效的 0x 地址 / Recipient is not a valid 0x address');
  const relayerFee = args.relayerFeeWei ?? DEFAULT_FIXED_RELAYER_FEE_WEI;
  if (relayerFee < MIN_FIXED_RELAYER_FEE_WEI)
    throw new Error('中继费低于最低 0.00012 BNB / Relayer fee below the 0.00012 BNB minimum');
  args.onProgress?.('Syncing note tree… / 同步票据树…');
  const tree = await freshTree(cfg);
  const note = fixedDenomNotes().find((n) => n.id === args.noteId);
  if (!note) throw new Error('凭证不存在 / Credential not found');
  if (note.status !== 'unspent' || note.index == null)
    throw new Error('这张凭证已提现或还没同步上链 / Credential already withdrawn or not synced yet');
  const built = buildFixedWithdrawInput({ note, tree, recipient, relayerFee });
  const pending: ShieldPendingOp = {
    id: note.id + '-fixed-wd-' + Date.now().toString(36),
    kind: 'withdraw',
    chainId: 56,
    routerAddress: POOL,
    createdAt: Date.now(),
    spentNoteId: note.id,
    changeNote: note,
    outTemplate: null,
    txHash: null,
  };
  saveShieldPending([...loadShieldPending(), pending]);
  await flushVaultPersist();
  const { proof16, publicSignals } = await proveFixedWithdraw(built.input, cfg, args.onProgress);
  if (proof16.length !== 16 || publicSignals.length !== 6)
    throw new Error('证明格式异常（应为 16 段证明 + 6 个公开信号），未提交');

  // Relayer first: it pays gas and collects the relayer fee, so the
  // user's wallet never appears next to the withdrawal. The proof
  // binds recipient + both fees, not the submitter, so on relayer
  // failure the same proof can be wallet self-submitted (fee returns
  // to self, submitter address becomes public) with no re-proving.
  let txHash = '';
  let viaRelayer = true;
  args.onProgress?.('Submitting via relayer (relayer pays gas)… / 中继提交中（中继付 gas）…');
  try {
    txHash = await submitWithdrawViaRelayer(proof16, publicSignals, recipient);
    const receipt = await getProvider(cfg).waitForTransaction(txHash, 1, 180_000);
    if (!receipt) throw new Error('relayer tx not confirmed in time');
    if (receipt.status !== 1)
      throw new Error('中继提交的交易在链上回滚了，未提现（证明或根已过期，同步后重试）');
  } catch (relayErr) {
    if (txHash) throw relayErr; // broadcast happened; do not resubmit
    // Ambiguous failure (timeout/network): the relayer may still have
    // broadcast. Check the nullifier before self-submitting so we
    // never pay gas on a guaranteed-revert duplicate.
    const read = new Contract(
      FIXED_DENOM_POOL_ADDRESS, FIXED_DENOM_ABI as unknown as string[], getProvider(cfg)
    );
    let alreadyLanded = false;
    try {
      alreadyLanded = Boolean(await read.nullifierUsed(BigInt(publicSignals[1])));
    } catch { /* RPC hiccup — fall through to self-submit */ }
    if (!alreadyLanded) {
      viaRelayer = false;
      args.onProgress?.(
        '中继提交失败，改用你的钱包自提交：提交地址将公开，中继费归你自己，请在钱包确认… ' +
        '/ Relayer failed — falling back to wallet self-submit: the submitter address will be ' +
        'public and the relayer fee returns to you. Confirm in your wallet…'
      );
      const contract = await walletContract(args.walletProvider, cfg);
      txHash = await sendWithGasFallback(
        (overrides) =>
          contract.withdraw(proof16.map(BigInt), publicSignals.map(BigInt), recipient, overrides ?? {}),
        2_600_000n,
        args.onProgress
      );
    }
    // alreadyLanded: relayer tx is on-chain but we never got its hash.
  }

  saveShieldNotes(
    loadShieldNotes().map((n) => (n.id === note.id ? { ...n, status: 'spent' as const } : n))
  );
  saveShieldPending(loadShieldPending().filter((o) => o.id !== pending.id));
  await flushVaultPersist();
  return {
    txHash,
    viaRelayer,
    denominationWei: built.denomination,
    protocolFeeWei: built.protocolFee,
    relayerFeeWei: built.relayerFee,
    recipientAmountWei: built.recipientAmount,
  };
}
