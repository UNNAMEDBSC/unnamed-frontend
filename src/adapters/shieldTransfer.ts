/**
 * ShieldTransferV2 pool (ZEC-style shielded transfers), BSC mainnet
 * only. Separate pool/tree from the ShieldRouter trading pool — notes
 * never mix (tagged by routerAddress = this pool; V1-pool notes are
 * no longer shown — that pool is paused with zero balance).
 * Deposit/withdraw public and free (user pays gas). In-pool transfer
 * hides sender/recipient; the 0.1% protocol fee
 * (floor(gross/1000), circuit-enforced, recipient gets the rest) and
 * the relayer fee are public signals — gross is therefore derivable
 * to within 999 wei, so UI copy must not overclaim amount hiding.
 * Transfers are submitted via the relayer endpoint (relayer pays gas,
 * relayerFee covers it); on relayer failure the wallet self-submits
 * the same proof (fee binds amount, not submitter) and the submitter
 * address is then public, with the relayer fee returning to the user.
 * UNAUDITED, single-party test Groth16 setup for the transfer circuit.
 */
import { BrowserProvider, Contract, Interface, ZeroAddress, getAddress } from 'ethers';
import { getRuntimeConfig, type ProtocolRuntimeConfig } from './config';
import { getProvider } from './chain';
import { loadArtifacts, releaseArtifactMemory } from './artifacts';
import {
  flushVaultPersist,
  getOrCreateSalt,
  loadCreatorSecrets,
  loadShieldNotes,
  loadShieldPending,
  saveCreatorSecret,
  saveShieldNotes,
  saveShieldPending,
  shieldNoteChainId,
} from './notes';
import {
  ShieldMerkleTree,
  buildTransferInput,
  buildWithdrawInput,
  makeDepositNote,
  transferProtocolFee,
  type ShieldNote,
  type ShieldPendingOp,
} from '@/lib/shield-notes';

export { transferProtocolFee };
import { noteCommitment, originCommit, ownerId, randomField } from '@/lib/poseidon2';
import { isEstimateFailure } from '@/lib/plainError';
import type { Eip1193Provider } from '@/types/protocol';

export const SHIELD_TRANSFER_ADDRESS = '0x8F31C75dA9e8FF90037967dc2F69AaCA93C6e838';
const DEPLOY_BLOCK = 141916096;
const POOL = SHIELD_TRANSFER_ADDRESS.toLowerCase();

/** Relayer submission endpoint for shielded transfers. Request:
 *  {poolAddress, chainId:56, proof:[16 strings],
 *   publicSignals:[6 strings], memo:'0x'} -> {txHash} | {error}. */
export const TRANSFER_RELAY_URL = 'https://relay.unnamed.meme/relay/transfer';
/** Default relayer fee: 0.00015 BNB, separate from the 0.1% protocol
 *  fee. Covers submitter gas (real transfer ~1.98M gas x 0.05 gwei
 *  ~= 0.000099 BNB); the relay endpoint rejects below 0.00012 BNB.
 *  On wallet self-submit fallback this fee returns to the user. */
export const DEFAULT_RELAYER_FEE_WEI = 150_000_000_000_000n; // 0.00015 BNB

export const SHIELD_TRANSFER_ABI = [
  'function deposit(uint256 ownerId, uint256 blinding) payable returns (uint256)',
  'function transfer(uint256[16] proof, uint256[6] publicSignals, bytes memo)',
  'function withdraw(uint256[16] proof, uint256[6] publicSignals, address recipient, uint256 amountW)',
  'function nextIndex() view returns (uint256)',
  'function currentRoot() view returns (uint256)',
  'function depositsPaused() view returns (bool)',
  'function totalTransfers() view returns (uint256)',
  'function totalProtocolFees() view returns (uint256)',
  'function totalRelayerFees() view returns (uint256)',
  'function bnbNoteOutstanding() view returns (uint256)',
  'function nullifierUsed(uint256) view returns (bool)',
  'event Deposit(uint256 indexed index, uint256 commitment, uint256 amount, address indexed depositor)',
  'event NoteMinted(uint256 indexed index, uint256 commitment)',
  'event ShieldedTransfer(uint256 outIndex, uint256 changeIndex, uint256 relayerFee, uint256 protocolFee, bytes memo)',
  'event Withdraw(address indexed recipient, uint256 amountW)',
] as const;

export type TransferProgress = (label: string) => void;

function requireBsc(cfg: ProtocolRuntimeConfig): void {
  if (cfg.chainId !== 56) throw new Error('Shielded transfer pool is BSC mainnet only');
}

export interface ShieldTransferState {
  nextIndex: number;
  currentRoot: bigint;
  depositsPaused: boolean;
  totalTransfers: number;
  totalProtocolFeesWei: bigint;
  totalRelayerFeesWei: bigint;
  outstandingWei: bigint;
}

export async function fetchShieldTransferState(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<ShieldTransferState> {
  requireBsc(cfg);
  const c = new Contract(SHIELD_TRANSFER_ADDRESS, SHIELD_TRANSFER_ABI as unknown as string[], getProvider(cfg));
  const [nextIndex, currentRoot, depositsPaused, totalTransfers, totalProtocolFees, totalRelayerFees, outstanding] =
    await Promise.all([
      c.nextIndex(), c.currentRoot(), c.depositsPaused(), c.totalTransfers(),
      c.totalProtocolFees(), c.totalRelayerFees(), c.bnbNoteOutstanding(),
    ]);
  return {
    nextIndex: Number(nextIndex),
    currentRoot: BigInt(currentRoot),
    depositsPaused: Boolean(depositsPaused),
    totalTransfers: Number(totalTransfers),
    totalProtocolFeesWei: BigInt(totalProtocolFees),
    totalRelayerFeesWei: BigInt(totalRelayerFees),
    outstandingWei: BigInt(outstanding),
  };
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
  const viaRelay = await fetchLeavesViaRelay('shield');
  if (viaRelay) return viaRelay;
  const provider = getProvider(cfg);
  const iface = new Interface(SHIELD_TRANSFER_ABI as unknown as string[]);
  const head = await provider.getBlockNumber();
  const byIndex = new Map<number, bigint>();
  let from = DEPLOY_BLOCK;
  try {
    const raw = localStorage.getItem(LEAF_KEY);
    if (raw) {
      const cached = JSON.parse(raw) as { leaves: string[]; lastBlock: number };
      if (Array.isArray(cached.leaves) && cached.lastBlock >= DEPLOY_BLOCK && cached.lastBlock <= head) {
        cached.leaves.forEach((leaf, i) => byIndex.set(i, BigInt(leaf)));
        from = cached.lastBlock + 1;
      }
    }
  } catch { /* rescan */ }
  const topics = [iface.getEvent('Deposit')!.topicHash, iface.getEvent('NoteMinted')!.topicHash];
  const CHUNK = 2000;
  for (let f = from; f <= head; f += CHUNK) {
    const logs = await provider.getLogs({
      address: SHIELD_TRANSFER_ADDRESS,
      topics: [topics],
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

async function freshTree(cfg: ProtocolRuntimeConfig): Promise<ShieldMerkleTree> {
  const [leaves, state] = await Promise.all([fetchLeaves(cfg), fetchShieldTransferState(cfg)]);
  if (leaves.length !== state.nextIndex)
    throw new Error(`Leaf list incomplete (${leaves.length}/${state.nextIndex}) — retry in a few seconds`);
  const tree = new ShieldMerkleTree(leaves);
  if (tree.root() !== state.currentRoot)
    throw new Error('Local Merkle root does not match chain — retry');
  const idx = new Map(leaves.map((l, i) => [l.toString(), i]));
  let changed = false;
  const notes = loadShieldNotes().map((n) => {
    if (shieldNoteChainId(n) !== 56 || n.routerAddress !== POOL) return n;
    const i = idx.get(n.commitment);
    if (i == null) return n;
    if (n.index !== i || n.status === 'pending') {
      changed = true;
      return { ...n, index: i, status: n.status === 'pending' ? ('unspent' as const) : n.status };
    }
    return n;
  });
  if (changed) saveShieldNotes(notes);
  return tree;
}

export function shieldTransferBalanceWei(): bigint {
  return loadShieldNotes()
    .filter((n) => shieldNoteChainId(n) === 56 && n.routerAddress === POOL && n.status === 'unspent' && !n.token)
    .reduce((a, n) => a + BigInt(n.amount), 0n);
}

export function shieldTransferNoteCount(): number {
  return loadShieldNotes().filter(
    (n) => shieldNoteChainId(n) === 56 && n.routerAddress === POOL && n.status === 'unspent'
  ).length;
}

/** Sync leaves/indices; returns pool state. */
export async function syncShieldTransfer(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<ShieldTransferState> {
  const state = await fetchShieldTransferState(cfg);
  await freshTree(cfg).catch(() => undefined);
  return state;
}

// ---- receiving address (ownerSecret in vault, ownerId shareable) -----------

export function getReceiveOwnerId(): string | null {
  return loadCreatorSecrets()[POOL]?.ownerId ?? null;
}

export async function createReceiveAddress(account: string): Promise<string> {
  const secret = randomField();
  const oid = ownerId(secret).toString();
  saveCreatorSecret(POOL, {
    ownerSecret: secret.toString(),
    ownerId: oid,
    creatorAddress: account.toLowerCase(),
  });
  await flushVaultPersist();
  return oid;
}

// ---- proving ----------------------------------------------------------------

async function prove(
  kind: 'transfer' | 'withdrawMulti',
  input: Record<string, string | string[]>,
  cfg: ProtocolRuntimeConfig,
  onProgress?: TransferProgress
): Promise<{ proof16: string[]; publicSignals: string[] }> {
  const requests =
    kind === 'transfer'
      ? [
          { url: cfg.circuits.transferWasmUrl, label: 'transfer wasm' },
          { url: cfg.circuits.transferZkeyUrl, label: 'transfer zkey' },
        ]
      : [
          { url: cfg.circuits.withdrawMultiWasmUrl, label: 'withdraw wasm' },
          { url: cfg.circuits.withdrawMultiZkeyUrl, label: 'withdraw zkey' },
        ];
  const [wasm, zkey] = await loadArtifacts(requests, (label) => onProgress?.(label));
  onProgress?.('Generating ZK proof locally…');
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
  return new Contract(SHIELD_TRANSFER_ADDRESS, SHIELD_TRANSFER_ABI as unknown as string[], signer);
}

async function sendWithGasFallback(
  call: (overrides?: { gasLimit: bigint }) => Promise<{ hash: string; wait: () => Promise<unknown> }>,
  gasLimit: bigint,
  onProgress?: TransferProgress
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

async function receiptMinted(cfg: ProtocolRuntimeConfig, txHash: string) {
  const receipt = await getProvider(cfg).getTransactionReceipt(txHash);
  if (!receipt) throw new Error('Transaction receipt not found yet — resync');
  const iface = new Interface(SHIELD_TRANSFER_ABI as unknown as string[]);
  const minted: { index: number; commitment: bigint }[] = [];
  let depositIndex: number | null = null;
  let shielded: { outIndex: number; changeIndex: bigint } | null = null;
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (!parsed) continue;
      if (parsed.name === 'NoteMinted')
        minted.push({ index: Number(parsed.args.index), commitment: BigInt(parsed.args.commitment) });
      if (parsed.name === 'Deposit') depositIndex = Number(parsed.args.index);
      if (parsed.name === 'ShieldedTransfer')
        shielded = { outIndex: Number(parsed.args.outIndex), changeIndex: BigInt(parsed.args.changeIndex) };
    } catch { /* other contracts */ }
  }
  return { minted, depositIndex, shielded };
}

function pickNote(amount: bigint): ShieldNote | null {
  return (
    loadShieldNotes()
      .filter(
        (n) =>
          shieldNoteChainId(n) === 56 && n.routerAddress === POOL && n.status === 'unspent' &&
          n.index != null && !n.token && BigInt(n.amount) >= amount
      )
      .sort((a, b) => (BigInt(a.amount) < BigInt(b.amount) ? -1 : 1))[0] ?? null
  );
}

// ---- flows ------------------------------------------------------------------

export async function shieldTransferDeposit(args: {
  walletProvider: Eip1193Provider;
  account: string;
  amountWei: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: TransferProgress;
}): Promise<{ txHash: string }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireBsc(cfg);
  const state = await fetchShieldTransferState(cfg);
  if (state.depositsPaused) throw new Error('Deposits are paused by the protocol owner');
  const note = makeDepositNote({
    chainId: 56,
    routerAddress: POOL,
    depositor: args.account,
    amountWei: args.amountWei,
    originSalt: getOrCreateSalt(args.account, 56),
  });
  note.source = 'shield-transfer-deposit';
  // Persist secret BEFORE sending funds.
  saveShieldNotes([...loadShieldNotes(), note]);
  await flushVaultPersist();
  const contract = await walletContract(args.walletProvider, cfg);
  args.onProgress?.('Confirm the deposit in your wallet…');
  const txHash = await sendWithGasFallback(
    (overrides) =>
      contract.deposit(ownerId(BigInt(note.ownerSecret)), BigInt(note.blinding), {
        value: args.amountWei,
        ...(overrides ?? {}),
      }),
    1_300_000n,
    args.onProgress
  );
  const { depositIndex } = await receiptMinted(cfg, txHash).catch(() => ({ depositIndex: null }));
  saveShieldNotes(
    loadShieldNotes().map((n) =>
      n.id === note.id ? { ...n, index: depositIndex ?? n.index, status: 'unspent' as const } : n
    )
  );
  await flushVaultPersist();
  return { txHash };
}

export interface TransferClaim {
  kind: 'unnamed-shield-transfer-claim';
  version: 1;
  chainId: 56;
  pool: string;
  amount: string;
  blinding: string;
  originSecret: string;
  originBlinding: string;
  origin: string;
  commitment: string;
  recipientOwnerId: string;
  index: number;
}

export const encodeClaim = (claim: TransferClaim): string =>
  btoa(unescape(encodeURIComponent(JSON.stringify(claim))));

/** Submit a transfer proof via the relayer (relayer pays gas and
 *  collects relayerFee). Returns the tx hash; throws on any failure
 *  (HTTP error, {error} body, timeout, malformed response) so the
 *  caller can fall back to wallet self-submit with the same proof. */
async function submitTransferViaRelayer(proof16: string[], publicSignals: string[]): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90_000);
  let res: Response;
  try {
    res = await fetch(TRANSFER_RELAY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        poolAddress: SHIELD_TRANSFER_ADDRESS,
        chainId: 56,
        proof: proof16,
        publicSignals,
        memo: '0x',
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
    throw new Error(`relayer rejected transfer: ${detail}`);
  }
  return body.txHash;
}

export interface ShieldTransferSendResult {
  /** Empty only if the relayer tx landed but its hash never reached
   *  us (network drop after broadcast) — indices were reconciled
   *  from the leaf tree instead. */
  txHash: string;
  claimCode: string;
  /** True when the relayer submitted; false on wallet self-submit. */
  viaRelayer: boolean;
  grossAmountWei: bigint;
  /** Recipient's actual received amount (gross - 0.1% protocol fee). */
  outAmountWei: bigint;
  protocolFeeWei: bigint;
  relayerFeeWei: bigint;
}

/** Send a shielded transfer. `grossAmountWei` is the transfer total
 *  the user entered: recipient receives gross - floor(gross/1000)
 *  (0.1% protocol fee), plus `relayerFeeWei` (default 0.00015 BNB)
 *  is deducted from the spent note for the submitter. */
export async function shieldTransferSend(args: {
  walletProvider: Eip1193Provider;
  recipientOwnerId: string;
  grossAmountWei: bigint;
  relayerFeeWei?: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: TransferProgress;
}): Promise<ShieldTransferSendResult> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireBsc(cfg);
  const relayerFee = args.relayerFeeWei ?? DEFAULT_RELAYER_FEE_WEI;
  let recipientOwnerId: bigint;
  try {
    recipientOwnerId = BigInt(args.recipientOwnerId.trim());
  } catch {
    throw new Error('收款屏蔽地址无效（应为一串数字）');
  }
  args.onProgress?.('Syncing note tree…');
  const tree = await freshTree(cfg);
  const note = pickNote(args.grossAmountWei + relayerFee);
  if (!note)
    throw new Error('屏蔽转账池余额不足，或票据太碎（单张票不够转账总额+中继费，先提现再存入合并，或减小金额）');
  const built = buildTransferInput({
    note, tree, recipientOwnerId, grossAmount: args.grossAmountWei, relayerFee,
  });
  const pending: ShieldPendingOp = {
    id: note.id + '-transfer-' + Date.now().toString(36),
    kind: 'transfer',
    chainId: 56,
    routerAddress: POOL,
    createdAt: Date.now(),
    spentNoteId: note.id,
    changeNote: built.changeNote ?? note,
    outTemplate: null,
    txHash: null,
  };
  saveShieldPending([...loadShieldPending(), pending]);
  await flushVaultPersist();
  const { proof16, publicSignals } = await prove('transfer', built.input, cfg, args.onProgress);
  if (proof16.length !== 16 || publicSignals.length !== 6)
    throw new Error('证明格式异常（应为 16 段证明 + 6 个公开信号），未提交');

  // Relayer first: it pays gas and collects the relayer fee, so the
  // user's wallet never appears next to the transfer. The proof binds
  // the relayerFee amount, not the submitter, so on relayer failure
  // the same proof can be wallet self-submitted (fee returns to self,
  // submitter address becomes public) with no re-proving.
  let txHash = '';
  let viaRelayer = true;
  args.onProgress?.('Submitting via relayer (relayer pays gas)… / 中继提交中（中继付 gas）…');
  try {
    txHash = await submitTransferViaRelayer(proof16, publicSignals);
    const receipt = await getProvider(cfg).waitForTransaction(txHash, 1, 180_000);
    if (!receipt) throw new Error('relayer tx not confirmed in time');
    if (receipt.status !== 1)
      throw new Error('中继提交的交易在链上回滚了，未转账（证明或根已过期，同步后重试）');
  } catch (relayErr) {
    if (txHash) throw relayErr; // broadcast happened; do not resubmit
    // Ambiguous failure (timeout/network): the relayer may still have
    // broadcast. Check the nullifier before self-submitting so we
    // never pay gas on a guaranteed-revert duplicate.
    const read = new Contract(
      SHIELD_TRANSFER_ADDRESS, SHIELD_TRANSFER_ABI as unknown as string[], getProvider(cfg)
    );
    let alreadyLanded = false;
    try {
      alreadyLanded = Boolean(await read.nullifierUsed(BigInt(publicSignals[1])));
    } catch { /* RPC hiccup — fall through to self-submit */ }
    if (!alreadyLanded) {
      viaRelayer = false;
      const feeLabel = relayerFee === DEFAULT_RELAYER_FEE_WEI ? '0.00015 BNB' : `${relayerFee} wei`;
      args.onProgress?.(
        `中继提交失败，改用你的钱包自提交：提交地址将公开，${feeLabel} 中继费归你自己，请在钱包确认… ` +
        '/ Relayer failed — falling back to wallet self-submit: the submitter address will be ' +
        `public and the ${feeLabel} relayer fee returns to you. Confirm in your wallet…`
      );
      const contract = await walletContract(args.walletProvider, cfg);
      txHash = await sendWithGasFallback(
        (overrides) =>
          contract.transfer(proof16.map(BigInt), publicSignals.map(BigInt), '0x', overrides ?? {}),
        2_600_000n,
        args.onProgress
      );
    }
    // alreadyLanded: relayer tx is on-chain but we never got its hash;
    // reconcile note indices from the leaf tree below.
  }

  let outIndex: number | null = null;
  let changeIndex: number | null = null;
  if (txHash) {
    const { minted, shielded } = await receiptMinted(cfg, txHash).catch(
      () => ({ minted: [], shielded: null })
    );
    outIndex = shielded?.outIndex ?? minted[0]?.index ?? null;
    if (built.changeNote)
      changeIndex =
        shielded && shielded.changeIndex !== BigInt('0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')
          ? Number(shielded.changeIndex)
          : minted[1]?.index ?? null;
  }
  if (outIndex == null || (built.changeNote && changeIndex == null)) {
    // Receipt unavailable (or hash unknown): locate commitments in tree.
    const after = await freshTree(cfg);
    const byCommitment = new Map(after.leaves.map((l, i) => [l.toString(), i]));
    outIndex ??= byCommitment.get(publicSignals[2]) ?? null;
    if (built.changeNote) changeIndex ??= byCommitment.get(publicSignals[3]) ?? null;
  }
  if (outIndex == null) throw new Error('Transfer event missing — resync notes');
  const notes = loadShieldNotes().map((n) =>
    n.id === note.id ? { ...n, status: 'spent' as const } : n
  );
  if (built.changeNote) {
    notes.push({
      ...built.changeNote,
      index: changeIndex,
      status: changeIndex != null ? ('unspent' as const) : ('pending' as const),
    });
  }
  saveShieldNotes(notes);
  saveShieldPending(loadShieldPending().filter((o) => o.id !== pending.id));
  await flushVaultPersist();
  const claim: TransferClaim = {
    kind: 'unnamed-shield-transfer-claim',
    version: 1,
    chainId: 56,
    pool: POOL,
    ...built.outClaim, // amount = recipient's actual received amount
    index: outIndex,
  };
  return {
    txHash,
    claimCode: encodeClaim(claim),
    viaRelayer,
    grossAmountWei: built.grossAmount,
    outAmountWei: built.outAmount,
    protocolFeeWei: built.protocolFee,
    relayerFeeWei: built.relayerFee,
  };
}

/** Import a claim code from a sender. Requires the receiving secret
 *  (this browser's shielded address) to match the claim. */
export async function shieldTransferImportClaim(args: {
  claimCode: string;
  account: string;
  cfg?: ProtocolRuntimeConfig;
}): Promise<{ amountWei: bigint }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireBsc(cfg);
  let claim: TransferClaim;
  try {
    claim = JSON.parse(decodeURIComponent(escape(atob(args.claimCode.trim())))) as TransferClaim;
  } catch {
    throw new Error('领取码无效，检查是否复制完整');
  }
  if (claim.kind !== 'unnamed-shield-transfer-claim' || claim.chainId !== 56 || claim.pool !== POOL)
    throw new Error('领取码不属于这个屏蔽转账池');
  const receive = loadCreatorSecrets()[POOL];
  if (!receive) throw new Error('先在本页生成你的屏蔽地址，再导入领取码');
  if (receive.ownerId !== claim.recipientOwnerId)
    throw new Error('领取码是发给另一个屏蔽地址的（本浏览器保存的收款密钥对不上）');
  const amount = BigInt(claim.amount);
  const origin = originCommit(BigInt(claim.originSecret), BigInt(claim.originBlinding));
  if (origin.toString() !== claim.origin) throw new Error('领取码校验失败（origin 对不上）');
  const commitment = noteCommitment(0n, amount, BigInt(claim.recipientOwnerId), BigInt(claim.blinding), origin);
  if (commitment.toString() !== claim.commitment) throw new Error('领取码校验失败（票据对不上）');
  if (loadShieldNotes().some((n) => n.commitment === claim.commitment && n.routerAddress === POOL))
    throw new Error('这张票已经导入过了');
  // Verify the leaf is really in the tree at the claimed index.
  const tree = await freshTree(cfg);
  if (tree.leaves[claim.index]?.toString() !== claim.commitment)
    throw new Error('链上树里找不到这张票（下标对不上），先同步再试');
  const note: ShieldNote = {
    id: Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10),
    chainId: 56,
    routerAddress: POOL,
    token: null,
    amount: claim.amount,
    ownerSecret: receive.ownerSecret,
    blinding: claim.blinding,
    originType: 1,
    origin: claim.origin,
    originBlinding: claim.originBlinding,
    originSecret: claim.originSecret,
    originSalt: '0',
    depositAddress: args.account.toLowerCase(),
    index: claim.index,
    commitment: claim.commitment,
    status: 'unspent',
    createdAt: Date.now(),
    source: 'shield-transfer-received',
  };
  saveShieldNotes([...loadShieldNotes(), note]);
  await flushVaultPersist();
  return { amountWei: amount };
}

export async function shieldTransferWithdraw(args: {
  walletProvider: Eip1193Provider;
  recipient: string;
  amountWei: bigint;
  cfg?: ProtocolRuntimeConfig;
  onProgress?: TransferProgress;
}): Promise<{ txHash: string }> {
  const cfg = args.cfg ?? getRuntimeConfig();
  requireBsc(cfg);
  let recipient: string;
  try {
    recipient = getAddress(args.recipient.trim());
  } catch {
    throw new Error('收款地址不是有效的 0x 地址');
  }
  if (recipient === ZeroAddress) throw new Error('收款地址不是有效的 0x 地址');
  args.onProgress?.('Syncing note tree…');
  const tree = await freshTree(cfg);
  const note = pickNote(args.amountWei);
  if (!note)
    throw new Error('屏蔽转账池余额不足，或票据太碎（单张票不够，分多次提现或减小金额）');
  const built = buildWithdrawInput({ note, tree, recipient, amountW: args.amountWei });
  const pending: ShieldPendingOp = {
    id: note.id + '-transfer-wd-' + Date.now().toString(36),
    kind: 'withdraw',
    chainId: 56,
    routerAddress: POOL,
    createdAt: Date.now(),
    spentNoteId: note.id,
    changeNote: built.changeNote ?? note,
    outTemplate: null,
    txHash: null,
  };
  saveShieldPending([...loadShieldPending(), pending]);
  await flushVaultPersist();
  const { proof16, publicSignals } = await prove('withdrawMulti', built.input, cfg, args.onProgress);
  const contract = await walletContract(args.walletProvider, cfg);
  args.onProgress?.('Confirm in your wallet…');
  const txHash = await sendWithGasFallback(
    (overrides) =>
      contract.withdraw(proof16.map(BigInt), publicSignals.map(BigInt), recipient, args.amountWei, overrides ?? {}),
    600_000n,
    args.onProgress
  );
  const { minted } = await receiptMinted(cfg, txHash).catch(() => ({ minted: [] }));
  const notes = loadShieldNotes().map((n) =>
    n.id === note.id ? { ...n, status: 'spent' as const } : n
  );
  if (built.changeNote)
    notes.push({
      ...built.changeNote,
      index: minted[0]?.index ?? null,
      status: minted.length ? ('unspent' as const) : ('pending' as const),
    });
  saveShieldNotes(notes);
  saveShieldPending(loadShieldPending().filter((o) => o.id !== pending.id));
  await flushVaultPersist();
  return { txHash };
}
