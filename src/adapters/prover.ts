/**
 * Real flows against the configured privacy pool (deposit plumbing):
 * deposit (wallet-signed), withdraw to any recipient address (browser snarkjs proof
 * -> multi-relayer failover client, optional wallet self-submit).
 * Legacy trade/creation flows for the old testnet pools remain in this
 * module as adapter code; the site UI no longer exposes them — trading
 * entry is the Telegram bot. Circuit artifacts are
 * lazy-loaded (gzip + integrity-checked + Cache Storage). Note state
 * is encrypted at rest and scoped by pool address; critical persists
 * are awaited before funds move. Nothing here is simulated.
 */
import { BrowserProvider, Contract, Interface, parseEther } from 'ethers';
import { FACTORY_ABI } from './abi';
import {
  ASSET_COIN,
  ASSET_SHIELDED_BNB,
  getRuntimeConfig,
  platformDescriptor,
  type PoolDescriptor,
  type ProtocolRuntimeConfig,
} from './config';
import {
  abiForKind,
  epochDayOf,
  fetchMarketData,
  fetchPoolState,
  getPoolContract,
  getProvider,
  localQuoteWei,
  nullifierChecker,
} from './chain';
import {
  MerkleTree,
  addNotes,
  flushVaultPersist,
  isVaultUnlocked,
  getOrCreateSalt,
  getSalt,
  loadCreatorSecrets,
  loadNotes,
  loadPendingOps,
  saveCreatorSecret,
  makeNote,
  markSpent,
  normalizePoolAddress,
  originSecretFor,
  pickNote,
  reconcileNoteIndices,
  removeNote,
  savePendingOps,
  unspentNotes,
  type Note,
  type PendingOp,
} from './notes';
import {
  creatorTaxBlinding,
  dividendTag,
  miningTag,
  noteCommitment,
  nullifierHash,
  originCommit,
  originSecret,
  originTag,
  ownerId,
  randomField,
  rewardBlinding,
  tradeParamsHash,
} from '@/lib/poseidon2';
import type { Eip1193Provider } from '@/types/protocol';
import {
  AVATAR_MAX_BYTES,
  DESCRIPTION_MAX_BYTES,
  SOCIALS_MAX_BYTES,
  packSocials,
} from '@/lib/coinMetadata';
import { loadArtifacts, prefetchArtifacts, releaseArtifactMemory } from './artifacts';
import { RelayClientError, createRelayClient, type RelayAttempt } from './relay';

export type ProgressFn = (label: string, fraction: number | null) => void;
export type ProofKind = 'spend' | 'standardSpend' | 'withdraw' | 'dividend';

// ---- circuit artifacts ------------------------------------------------------
function artifactRequests(kind: ProofKind, cfg: ProtocolRuntimeConfig) {
  switch (kind) {
    case 'spend':
      return [
        { url: cfg.circuits.spendWasmUrl, label: 'spend wasm' },
        { url: cfg.circuits.spendZkeyUrl, label: 'spend zkey' },
      ];
    case 'standardSpend':
      return [
        { url: cfg.circuits.standardSpendWasmUrl, label: 'standard spend wasm' },
        { url: cfg.circuits.standardSpendZkeyUrl, label: 'standard spend zkey' },
      ];
    case 'dividend':
      return [
        { url: cfg.circuits.dividendWasmUrl, label: 'dividend wasm' },
        { url: cfg.circuits.dividendZkeyUrl, label: 'dividend zkey' },
      ];
    default:
      return [
        { url: cfg.circuits.withdrawWasmUrl, label: 'withdraw wasm' },
        { url: cfg.circuits.withdrawZkeyUrl, label: 'withdraw zkey' },
      ];
  }
}

export function spendKindFor(descriptor: PoolDescriptor): ProofKind {
  return descriptor.kind === 'standard' ? 'standardSpend' : 'spend';
}

/** Idle-prefetch proof files (called once the user holds a balance). */
export function prefetchProofArtifacts(
  kind: ProofKind,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): void {
  prefetchArtifacts(artifactRequests(kind, cfg));
}

interface ProofCalldata {
  proof: { a: string[]; b: string[]; c: string[] };
  proof16: string[];
  publicSignals: string[];
}

async function prove(
  kind: ProofKind,
  input: Record<string, string | string[]>,
  cfg: ProtocolRuntimeConfig,
  onProgress?: ProgressFn
): Promise<ProofCalldata> {
  const requests = artifactRequests(kind, cfg);
  const [wasm, zkey] = await loadArtifacts(requests, onProgress);
  onProgress?.('Generating ZK proof locally…', null);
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
  return {
    proof: { a: parsed[0], b: parsed[1], c: parsed[2] },
    proof16: [...parsed[0], ...parsed[1], ...parsed[2]],
    publicSignals: parsed[3],
  };
}

// ---- fresh Merkle tree (per pool) -------------------------------------------
async function freshTree(
  indexerUrl: string,
  cfg: ProtocolRuntimeConfig,
  descriptor: PoolDescriptor
): Promise<{ tree: MerkleTree; leaves: string[] }> {
  const market = await fetchMarketData(indexerUrl, cfg, descriptor);
  reconcileNoteIndices(market.leaves, descriptor.address);
  const tree = new MerkleTree();
  tree.appendMany(market.leaves);
  const state = await fetchPoolState(cfg, descriptor);
  if (market.leaves.length !== state.nextIndex) {
    throw new Error(
      `Leaf list incomplete for ${descriptor.symbol} (${market.leaves.length}/${state.nextIndex} notes) — indexer/RPC still syncing, retry in a few seconds`
    );
  }
  if ('0x' + tree.root().toString(16) !== state.currentRoot) {
    throw new Error('Local Merkle root does not match chain currentRoot — data source out of sync, retry');
  }
  return { tree, leaves: market.leaves };
}

// ---- relay (multi-relayer failover) / self-submit ----------------------------
interface RelayResult {
  txHash: string;
  blockNumber?: number;
  relayerUrl?: string;
  instanceId?: string;
  attempts?: RelayAttempt[];
}

async function relaySubmit(
  relayerUrls: string[],
  descriptor: PoolDescriptor,
  path: '/relay/swap' | '/relay/withdraw' | '/relay/dividend',
  body: Record<string, unknown>,
  cfg: ProtocolRuntimeConfig,
  onProgress?: ProgressFn
): Promise<RelayResult> {
  const client = createRelayClient({
    relayers: relayerUrls,
    nullifierCheck: nullifierChecker(descriptor, cfg),
    onAttempt: (a) => {
      if (a.outcome === 'trying')
        onProgress?.(`Submitting via relayer ${a.url}…`, null);
    },
  });
  const r = await client.submit(path, { ...body, poolAddress: descriptor.address });
  return {
    txHash: r.txHash,
    blockNumber: r.blockNumber,
    relayerUrl: r.relayerUrl,
    instanceId: r.instanceId,
    attempts: r.attempts,
  };
}

async function selfSubmit(
  provider: Eip1193Provider,
  descriptor: PoolDescriptor,
  method: 'swap' | 'withdraw' | 'claimDividend',
  args: unknown[]
): Promise<RelayResult> {
  const browser = new BrowserProvider(provider as never);
  const signer = await browser.getSigner();
  const pool = new Contract(descriptor.address, abiForKind(descriptor.kind), signer);
  const tx = await pool[method](...args);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Transaction reverted: ' + tx.hash);
  return { txHash: tx.hash, blockNumber: receipt.blockNumber };
}

function descriptorForOp(op: PendingOp, cfg: ProtocolRuntimeConfig): PoolDescriptor {
  if (normalizePoolAddress(op.poolAddress) === cfg.poolAddress.toLowerCase())
    return platformDescriptor(cfg);
  return {
    kind: 'standard',
    address: op.poolAddress,
    symbol: 'COIN',
    name: '',
    creator: null,
    metadataURI: '',
    index: null,
    createdAt: null,
    deployBlock: cfg.factoryDeployBlock,
  };
}

interface SwapReceiptAmounts {
  amountY: bigint;
  miningRewardWei: bigint;
  airdropRewardWei: bigint;
}

async function readSwapReceipt(
  txHash: string,
  assetOut: number,
  descriptor: PoolDescriptor,
  cfg: ProtocolRuntimeConfig
): Promise<SwapReceiptAmounts | null> {
  try {
    const receipt = await getProvider(cfg).getTransactionReceipt(txHash);
    if (!receipt) return null;
    const iface = new Interface(abiForKind(descriptor.kind));
    let amountY: bigint | null = null;
    let miningRewardWei = 0n;
    let airdropRewardWei = 0n;
    for (const log of receipt.logs) {
      try {
        const parsed = iface.parseLog(log);
        if (!parsed) continue;
        if (parsed.name === 'Trade' && Number(parsed.args[2]) === assetOut)
          amountY = BigInt(parsed.args[3]);
        if (parsed.name === 'MiningReward') miningRewardWei = BigInt(parsed.args[1]);
        if (parsed.name === 'AirdropReward') airdropRewardWei = BigInt(parsed.args[0]);
      } catch {
        /* not our event */
      }
    }
    return amountY == null ? null : { amountY, miningRewardWei, airdropRewardWei };
  } catch {
    return null;
  }
}

// ---- pending-op finalization / recovery -------------------------------------
async function finalizePendingOp(
  op: PendingOp,
  txHash: string,
  cfg: ProtocolRuntimeConfig
): Promise<bigint | null> {
  let amountY: bigint | null = null;
  if (op.kind === 'swap' && op.outTemplate) {
    const descriptor = descriptorForOp(op, cfg);
    const receiptAmounts = await readSwapReceipt(txHash, op.outTemplate.asset, descriptor, cfg);
    amountY = receiptAmounts?.amountY ?? null;
    if (amountY == null || !receiptAmounts) {
      const ops = loadPendingOps().map((o) => (o.id === op.id ? { ...o, txHash } : o));
      savePendingOps(ops);
      return null;
    }
    const outNote = makeNote({
      poolAddress: op.poolAddress,
      asset: op.outTemplate.asset,
      amount: amountY,
      ownerSecret: BigInt(op.outTemplate.ownerSecret),
      blinding: BigInt(op.outTemplate.blinding),
      originType: 1,
      origin: BigInt(op.outTemplate.origin),
      originBlinding: BigInt(op.outTemplate.originBlinding),
      depositAddress: op.outTemplate.depositAddress,
      source: op.outTemplate.source,
    });
    const mkRewardNote = (amount: bigint, kind: 1 | 2, source: string) =>
      amount > 0n
        ? makeNote({
            poolAddress: op.poolAddress,
            asset: ASSET_COIN as 2,
            amount,
            ownerSecret: BigInt(op.outTemplate!.ownerSecret),
            blinding: rewardBlinding(BigInt(op.outTemplate!.blinding), kind),
            originType: 1,
            origin: BigInt(op.outTemplate!.origin),
            originBlinding: BigInt(op.outTemplate!.originBlinding),
            depositAddress: op.outTemplate!.depositAddress,
            source,
          })
        : null;
    const rewardNote = mkRewardNote(receiptAmounts.miningRewardWei, 1, 'mining-reward');
    const airdropNote = mkRewardNote(receiptAmounts.airdropRewardWei, 2, 'airdrop-reward');
    addNotes([outNote, rewardNote, airdropNote]);
  }
  if (op.kind === 'dividend' && op.outTemplate) {
    const descriptor = descriptorForOp(op, cfg);
    let claim: bigint | null = null;
    try {
      const receipt = await getProvider(cfg).getTransactionReceipt(txHash);
      const iface = new Interface(abiForKind(descriptor.kind));
      for (const log of receipt?.logs || []) {
        try {
          const parsed = iface.parseLog(log);
          if (parsed?.name === 'DividendClaimed') claim = BigInt(parsed.args[2]);
        } catch {
          /* not our event */
        }
      }
    } catch {
      claim = null;
    }
    if (claim == null) {
      const ops = loadPendingOps().map((o) => (o.id === op.id ? { ...o, txHash } : o));
      savePendingOps(ops);
      return null;
    }
    addNotes([
      makeNote({
        poolAddress: op.poolAddress,
        asset: ASSET_COIN as 2,
        amount: claim,
        ownerSecret: BigInt(op.outTemplate.ownerSecret),
        blinding: BigInt(op.outTemplate.blinding),
        originType: 1,
        origin: BigInt(op.outTemplate.origin),
        originBlinding: BigInt(op.outTemplate.originBlinding),
        depositAddress: op.outTemplate.depositAddress,
        source: 'dividend-claim',
      }),
    ]);
    savePendingOps(loadPendingOps().filter((o) => o.id !== op.id));
    await flushVaultPersist().catch(() => undefined);
    return claim;
  }
  // withdraw: change + output notes were persisted before
  // submitting with known amounts; only the spent mark remains.
  if (op.spentNoteId) markSpent(op.spentNoteId);
  savePendingOps(loadPendingOps().filter((o) => o.id !== op.id));
  await flushVaultPersist().catch(() => undefined);
  return amountY;
}

export async function recoverPendingOps(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<number> {
  let done = 0;
  for (const op of loadPendingOps()) {
    if (!op.txHash) continue;
    try {
      const receipt = await getProvider(cfg).getTransactionReceipt(op.txHash);
      if (!receipt) continue;
      if (receipt.status !== 1) {
        if (op.changeNote) removeNote(op.changeNote.id);
        if (op.outputNote) removeNote(op.outputNote.id);
        savePendingOps(loadPendingOps().filter((o) => o.id !== op.id));
        continue;
      }
      const before = loadPendingOps().length;
      await finalizePendingOp(op, op.txHash, cfg);
      if (loadPendingOps().length < before) done++;
    } catch {
      /* retry next refresh */
    }
  }
  return done;
}

function discardPendingOp(op: PendingOp): void {
  if (op.changeNote) removeNote(op.changeNote.id);
  if (op.outputNote) removeNote(op.outputNote.id);
  savePendingOps(loadPendingOps().filter((o) => o.id !== op.id));
}

const newOpId = (): string =>
  'op-' + Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 8);

function relayerList(params: { relayerUrls?: string[]; relayerUrl?: string }): string[] {
  const urls = (params.relayerUrls || []).filter(Boolean);
  if (!urls.length && params.relayerUrl) urls.push(params.relayerUrl);
  if (!urls.length) throw new Error('No relayer configured');
  return urls;
}

// ---- deposit ------------------------------------------------------------------
export interface DepositResult {
  txHash: string;
  noteAmountWei: bigint;
  commitment: string;
}

export async function deposit(
  provider: Eip1193Provider,
  address: string,
  amountBnb: string,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig(),
  descriptor: PoolDescriptor = platformDescriptor(cfg)
): Promise<DepositResult> {
  if (!isVaultUnlocked())
    throw new Error('Note vault is locked — set up / unlock the note lock before depositing');
  const state = await fetchPoolState(cfg, descriptor);
  if (state.depositsPaused)
    throw new Error('Deposits are paused for this pool (emergency switch); withdraw/swap are unaffected');
  const value = parseEther(amountBnb.trim());
  if (value <= 0n) throw new Error('Amount must be greater than 0');
  const noteAmount = value; // deposits are free — only trades pay 1%
  getOrCreateSalt(address);
  const ownerSecret = randomField();
  const blinding = randomField();
  const note = makeNote({
    poolAddress: descriptor.address,
    asset: ASSET_SHIELDED_BNB as 1,
    amount: noteAmount,
    ownerSecret,
    blinding,
    originType: 0,
    origin: originTag(address),
    depositAddress: address,
    source: 'deposit',
  });
  addNotes([note]);
  try {
    await flushVaultPersist();
  } catch (e) {
    removeNote(note.id);
    throw new Error('Could not save the encrypted note locally — deposit not sent. ' + (e as Error).message);
  }
  try {
    const browser = new BrowserProvider(provider as never);
    const signer = await browser.getSigner();
    const pool = new Contract(descriptor.address, abiForKind(descriptor.kind), signer);
    const tx = await pool.deposit(ownerId(ownerSecret), blinding, { value });
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error('Deposit reverted: ' + tx.hash);
    return { txHash: tx.hash, noteAmountWei: noteAmount, commitment: note.commitment };
  } catch (e) {
    try {
      const market = await fetchMarketData(cfg.indexerUrl, cfg, descriptor);
      if (!market.leaves.includes(note.commitment)) removeNote(note.id);
      else reconcileNoteIndices(market.leaves, descriptor.address);
    } catch {
      removeNote(note.id);
    }
    throw e;
  }
}

// ---- swap (blind buy / sell) ----------------------------------------------------
export interface SwapParams {
  side: 'buy' | 'sell';
  amount: string;
  slippagePct: number;
  descriptor: PoolDescriptor;
  indexerUrl: string;
  relayerUrls?: string[];
  relayerUrl?: string;
  selfSubmitProvider?: Eip1193Provider | null;
  onProgress?: ProgressFn;
}

export interface SwapResult {
  txHash: string;
  amountOutWei: bigint | null;
  miningRewardWei: bigint | null;
  airdropRewardWei: bigint | null;
  minAmountOutWei: bigint;
  relayerUrl?: string;
  instanceId?: string;
  attempts?: RelayAttempt[];
}

export async function swap(
  params: SwapParams,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<SwapResult> {
  if (!isVaultUnlocked())
    throw new Error('Note vault is locked — unlock the note lock before trading');
  const descriptor = params.descriptor;
  const isPlatform = descriptor.kind === 'platform';
  const buy = params.side === 'buy';
  const assetIn = (buy ? ASSET_SHIELDED_BNB : ASSET_COIN) as 1 | 2;
  const assetOut = (buy ? ASSET_COIN : ASSET_SHIELDED_BNB) as 1 | 2;
  const amountX = parseEther(params.amount.trim());
  if (amountX <= 0n) throw new Error('Amount must be greater than 0');
  const note = pickNote(assetIn, amountX, descriptor.address);
  if (!note)
    throw new Error(
      `No single ${buy ? 'Shielded BNB' : descriptor.symbol} note in this pool covers this amount (MVP spends one note, no auto-merge). Deposit into this pool or reduce the amount.`
    );

  const state = await fetchPoolState(cfg, descriptor);
  const pool = getPoolContract(descriptor, cfg);
  let quote: bigint;
  try {
    quote = BigInt(buy ? await pool.quoteBuy(amountX) : await pool.quoteSell(amountX));
  } catch {
    quote = localQuoteWei(
      params.side,
      amountX,
      state.virtualBnbReserve,
      state.realBnbReserve,
      state.tokenReserve,
      state.curveBnbWei,
      state.tax.taxBps ?? descriptor.taxBps ?? 0
    );
  }
  const slippageBps = BigInt(Math.round(params.slippagePct * 100));
  const minAmountOut = (quote * (10_000n - slippageBps)) / 10_000n;

  const { tree } = await freshTree(params.indexerUrl, cfg, descriptor);
  const fresh = pickNote(assetIn, amountX, descriptor.address) || note;
  if (fresh.index == null) throw new Error('Note leaf index unknown — wait for sync and retry');

  const oSecret = originSecretFor(fresh.depositAddress);
  const changeAmount = BigInt(fresh.amount) - amountX;
  const changeOwnerSecret = randomField();
  const changeBlinding = randomField();
  const changeOriginBlinding = randomField();
  const outOwnerSecret = randomField();
  const outBlinding = randomField();
  const outOriginBlinding = randomField();
  const changeOrigin = originCommit(oSecret, changeOriginBlinding);
  const changeCommitment = noteCommitment(
    BigInt(assetIn),
    changeAmount,
    ownerId(changeOwnerSecret),
    changeBlinding,
    changeOrigin
  );
  const outOriginCommit = originCommit(oSecret, outOriginBlinding);
  const outOwnerId = ownerId(outOwnerSecret);
  const { pathElements, pathIndices, root } = tree.path(fresh.index);

  const input: Record<string, string | string[]> = {
    root,
    nullifierHash: nullifierHash(BigInt(fresh.ownerSecret), BigInt(fresh.commitment)).toString(),
    assetIn: String(assetIn),
    amountX: amountX.toString(),
    changeCommitment: changeCommitment.toString(),
    outOriginCommit: outOriginCommit.toString(),
    tradeParamsHash: tradeParamsHash(BigInt(assetOut), minAmountOut, outOwnerId, outBlinding).toString(),
    ownerSecret: fresh.ownerSecret,
    inAmount: fresh.amount,
    inBlinding: fresh.blinding,
    inOrigin: fresh.origin,
    inOriginType: String(fresh.originType),
    originSecretVal: oSecret.toString(),
    originAux:
      fresh.originType === 0
        ? (getSalt(fresh.depositAddress) as bigint).toString()
        : (fresh.originBlinding as string),
    pathElements,
    pathIndices,
    changeOwnerId: ownerId(changeOwnerSecret).toString(),
    changeBlinding: changeBlinding.toString(),
    changeOriginBlinding: changeOriginBlinding.toString(),
    outOriginBlinding: outOriginBlinding.toString(),
    assetOut: String(assetOut),
    minAmountOut: minAmountOut.toString(),
    outOwnerId: outOwnerId.toString(),
    outBlinding: outBlinding.toString(),
  };
  if (isPlatform) {
    // Trade-mining tag: epoch day from the chain's latest block.
    let miningEpoch: number;
    try {
      miningEpoch = Number(await pool.currentMiningEpoch());
    } catch {
      const latestBlock = await getProvider(cfg).getBlock('latest').catch(() => null);
      miningEpoch = epochDayOf(latestBlock?.timestamp ?? Math.floor(Date.now() / 1000));
    }
    input.miningTag = miningTag(oSecret, miningEpoch).toString();
    input.miningEpoch = String(miningEpoch);
  }

  const { proof, proof16, publicSignals } = await prove(
    spendKindFor(descriptor),
    input,
    cfg,
    params.onProgress
  );
  const expectedSignals = isPlatform ? 9 : 7;
  if (publicSignals.length !== expectedSignals)
    throw new Error(
      `SpendSplit circuit produced ${publicSignals.length} public signals, expected ${expectedSignals} for this pool — circuit artifacts do not match the deployed pool`
    );

  const changeNote =
    changeAmount > 0n
      ? makeNote({
          poolAddress: descriptor.address,
          asset: assetIn,
          amount: changeAmount,
          ownerSecret: changeOwnerSecret,
          blinding: changeBlinding,
          originType: 1,
          origin: changeOrigin,
          originBlinding: changeOriginBlinding,
          depositAddress: fresh.depositAddress,
          source: 'change',
        })
      : null;
  if (changeNote) addNotes([changeNote]);
  const op: PendingOp = {
    id: newOpId(),
    kind: 'swap',
    poolAddress: normalizePoolAddress(descriptor.address),
    createdAt: Date.now(),
    spentNoteId: fresh.id,
    changeNote,
    outTemplate: {
      asset: assetOut,
      ownerSecret: outOwnerSecret.toString(),
      blinding: outBlinding.toString(),
      origin: outOriginCommit.toString(),
      originBlinding: outOriginBlinding.toString(),
      depositAddress: fresh.depositAddress,
      source: buy ? 'buy' : 'sell',
    },
    txHash: null,
  };
  savePendingOps([...loadPendingOps(), op]);
  await flushVaultPersist();

  params.onProgress?.('Submitting via relayer…', null);
  try {
    const result = params.selfSubmitProvider
      ? await selfSubmit(params.selfSubmitProvider, descriptor, 'swap', [
          proof16,
          publicSignals,
          assetOut,
          minAmountOut,
          outOwnerId,
          outBlinding,
        ])
      : await relaySubmit(
          relayerList(params),
          descriptor,
          '/relay/swap',
          {
            proof,
            publicSignals,
            assetOut: String(assetOut),
            minAmountOut: minAmountOut.toString(),
            outOwnerId: outOwnerId.toString(),
            outBlinding: outBlinding.toString(),
          },
          cfg,
          params.onProgress
        );
    const amountY = await finalizePendingOp(op, result.txHash, cfg);
    const receiptAmounts =
      amountY == null ? null : await readSwapReceipt(result.txHash, assetOut, descriptor, cfg);
    return {
      txHash: result.txHash,
      amountOutWei: amountY,
      miningRewardWei: receiptAmounts?.miningRewardWei ?? null,
      airdropRewardWei: receiptAmounts?.airdropRewardWei ?? null,
      minAmountOutWei: minAmountOut,
      relayerUrl: result.relayerUrl,
      instanceId: result.instanceId,
      attempts: result.attempts,
    };
  } catch (e) {
    if (e instanceof RelayClientError && e.definite) discardPendingOp(op);
    throw e;
  }
}

// ---- withdraw (any recipient address) -------------------------------------------
export interface WithdrawParams {
  amount: string;
  recipient: string;
  descriptor: PoolDescriptor;
  indexerUrl: string;
  relayerUrls?: string[];
  relayerUrl?: string;
  selfSubmitProvider?: Eip1193Provider | null;
  onProgress?: ProgressFn;
}

export interface WithdrawResult {
  txHash: string;
  amountWei: bigint;
  netWei: bigint;
  relayerUrl?: string;
  instanceId?: string;
  attempts?: RelayAttempt[];
}

export async function withdraw(
  params: WithdrawParams,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<WithdrawResult> {
  if (!isVaultUnlocked())
    throw new Error('Note vault is locked — unlock the note lock before withdrawing');
  const descriptor = params.descriptor;
  const amountW = parseEther(params.amount.trim());
  if (amountW <= 0n) throw new Error('Amount must be greater than 0');
  const note = pickNote(ASSET_SHIELDED_BNB as 1, amountW, descriptor.address);
  if (!note)
    throw new Error('No single Shielded BNB note in this pool covers this amount. Reduce the amount.');
  if (!/^0x[0-9a-fA-F]{40}$/.test(params.recipient.trim()) || /^0x0{40}$/i.test(params.recipient.trim()))
    throw new Error('Recipient address is not a valid 0x address');

  const { tree } = await freshTree(params.indexerUrl, cfg, descriptor);
  const fresh = pickNote(ASSET_SHIELDED_BNB as 1, amountW, descriptor.address) || note;
  if (fresh.index == null) throw new Error('Note leaf index unknown — wait for sync and retry');
  const salt = getSalt(fresh.depositAddress);
  if (salt == null) throw new Error('Missing originSalt — import your encrypted backup first');
  // Origin secret derives from the DEPOSIT address, never the recipient:
  // withdrawals may go to any address chosen by the note owner.
  const oSecret = originSecret(originTag(fresh.depositAddress), salt);
  const changeAmount = BigInt(fresh.amount) - amountW;
  const changeOwnerSecret = randomField();
  const changeBlinding = randomField();
  const changeOriginBlinding = randomField();
  const changeOrigin = originCommit(oSecret, changeOriginBlinding);
  const changeCommitment =
    changeAmount === 0n
      ? 0n
      : noteCommitment(1n, changeAmount, ownerId(changeOwnerSecret), changeBlinding, changeOrigin);
  const { pathElements, pathIndices, root } = tree.path(fresh.index);

  const input: Record<string, string | string[]> = {
    root,
    nullifierHash: nullifierHash(BigInt(fresh.ownerSecret), BigInt(fresh.commitment)).toString(),
    recipient: BigInt(params.recipient).toString(),
    amountW: amountW.toString(),
    changeCommitment: changeCommitment.toString(),
    ownerSecret: fresh.ownerSecret,
    inAmount: fresh.amount,
    inBlinding: fresh.blinding,
    inOrigin: fresh.origin,
    inOriginType: String(fresh.originType),
    originSalt: salt.toString(),
    originBlinding: fresh.originBlinding || '0',
    changeOwnerId: ownerId(changeOwnerSecret).toString(),
    changeBlinding: changeBlinding.toString(),
    changeOriginBlinding: changeOriginBlinding.toString(),
    pathElements,
    pathIndices,
  };

  const { proof, proof16, publicSignals } = await prove('withdraw', input, cfg, params.onProgress);

  const changeNote =
    changeAmount > 0n
      ? makeNote({
          poolAddress: descriptor.address,
          asset: ASSET_SHIELDED_BNB as 1,
          amount: changeAmount,
          ownerSecret: changeOwnerSecret,
          blinding: changeBlinding,
          originType: 1,
          origin: changeOrigin,
          originBlinding: changeOriginBlinding,
          depositAddress: fresh.depositAddress,
          source: 'withdraw-change',
        })
      : null;
  if (changeNote) addNotes([changeNote]);
  const op: PendingOp = {
    id: newOpId(),
    kind: 'withdraw',
    poolAddress: normalizePoolAddress(descriptor.address),
    createdAt: Date.now(),
    spentNoteId: fresh.id,
    changeNote,
    outTemplate: null,
    txHash: null,
  };
  savePendingOps([...loadPendingOps(), op]);
  await flushVaultPersist();

  params.onProgress?.('Submitting via relayer…', null);
  try {
    const result = params.selfSubmitProvider
      ? await selfSubmit(params.selfSubmitProvider, descriptor, 'withdraw', [
          proof16,
          publicSignals,
          params.recipient,
          amountW,
        ])
      : await relaySubmit(
          relayerList(params),
          descriptor,
          '/relay/withdraw',
          {
            proof,
            publicSignals,
            recipient: params.recipient,
            amountW: amountW.toString(),
          },
          cfg,
          params.onProgress
        );
    await finalizePendingOp(op, result.txHash, cfg);
    return {
      txHash: result.txHash,
      amountWei: amountW,
      netWei: amountW, // withdrawals are free
      relayerUrl: result.relayerUrl,
      instanceId: result.instanceId,
      attempts: result.attempts,
    };
  } catch (e) {
    if (e instanceof RelayClientError && e.definite) discardPendingOp(op);
    throw e;
  }
}


// ---- dividend claim (standard taxed coins) -----------------------------------
export interface ClaimDividendParams {
  descriptor: PoolDescriptor;
  indexerUrl: string;
  relayerUrls?: string[];
  relayerUrl?: string;
  selfSubmitProvider?: Eip1193Provider | null;
  onProgress?: ProgressFn;
}

export interface ClaimDividendResult {
  txHash: string;
  claimWei: bigint | null;
  holdingWei: bigint;
}

/** Minimum holding note for a dividend claim (contract constant). */
export const MIN_DIVIDEND_HOLDING_WEI = 1000n * 10n ** 18n;

/**
 * Claim this epoch's dividend with the largest coin note in the pool
 * (note is proven, not spent; one claim per origin per UTC day).
 * Claim amount = dividendReserve * holding / circulatingSupply at
 * execution time (approximate pro-rata, not a snapshot).
 */
export async function claimDividend(
  params: ClaimDividendParams,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<ClaimDividendResult> {
  if (!isVaultUnlocked())
    throw new Error('Note vault is locked — unlock the note lock before claiming dividends');
  const descriptor = params.descriptor;
  if (descriptor.kind !== 'standard')
    throw new Error('Dividends exist only on user-created taxed coins');
  const candidates = unspentNotes(ASSET_COIN as 2, descriptor.address)
    .filter((n) => BigInt(n.amount) >= MIN_DIVIDEND_HOLDING_WEI)
    .sort((a, b) => (BigInt(a.amount) > BigInt(b.amount) ? -1 : 1));
  const note = candidates[0];
  if (!note)
    throw new Error(
      `No single ${descriptor.symbol} note of at least 1,000 coins in this pool — dividend claims need a holding note that large`
    );
  const pool = getPoolContract(descriptor, cfg);
  let epoch: number;
  try {
    epoch = Number(await pool.currentDividendEpoch());
  } catch {
    const latestBlock = await getProvider(cfg).getBlock('latest').catch(() => null);
    epoch = epochDayOf(latestBlock?.timestamp ?? Math.floor(Date.now() / 1000));
  }
  const { tree } = await freshTree(params.indexerUrl, cfg, descriptor);
  const fresh =
    unspentNotes(ASSET_COIN as 2, descriptor.address).find((n) => n.id === note.id) || note;
  if (fresh.index == null) throw new Error('Note leaf index unknown — wait for sync and retry');
  const oSecret = originSecretFor(fresh.depositAddress);
  const outOwnerSecret = randomField();
  const outBlinding = randomField();
  const outOriginBlinding = randomField();
  const outOrigin = originCommit(oSecret, outOriginBlinding);
  const outOwnerId = ownerId(outOwnerSecret);
  const { pathElements, pathIndices, root } = tree.path(fresh.index);
  const input: Record<string, string | string[]> = {
    root,
    dividendTag: dividendTag(oSecret, epoch).toString(),
    holdingAmount: fresh.amount,
    epoch: String(epoch),
    outOriginCommit: outOrigin.toString(),
    claimParamsHash: tradeParamsHash(2n, 0n, outOwnerId, outBlinding).toString(),
    ownerSecret: fresh.ownerSecret,
    inBlinding: fresh.blinding,
    inOrigin: fresh.origin,
    inOriginType: String(fresh.originType),
    originSecretVal: oSecret.toString(),
    originAux:
      fresh.originType === 0
        ? (getSalt(fresh.depositAddress) as bigint).toString()
        : (fresh.originBlinding as string),
    pathElements,
    pathIndices,
    outOriginBlinding: outOriginBlinding.toString(),
    outOwnerId: outOwnerId.toString(),
    outBlinding: outBlinding.toString(),
  };
  const { proof, proof16, publicSignals } = await prove(
    'dividend',
    input,
    cfg,
    params.onProgress
  );
  if (publicSignals.length !== 6)
    throw new Error(
      `DividendClaim circuit produced ${publicSignals.length} public signals, expected 6`
    );
  const op: PendingOp = {
    id: newOpId(),
    kind: 'dividend',
    poolAddress: normalizePoolAddress(descriptor.address),
    createdAt: Date.now(),
    spentNoteId: '',
    changeNote: null,
    outTemplate: {
      asset: ASSET_COIN as 2,
      ownerSecret: outOwnerSecret.toString(),
      blinding: outBlinding.toString(),
      origin: outOrigin.toString(),
      originBlinding: outOriginBlinding.toString(),
      depositAddress: fresh.depositAddress,
      source: 'dividend-claim',
    },
    txHash: null,
  };
  savePendingOps([...loadPendingOps(), op]);
  await flushVaultPersist();
  params.onProgress?.('Submitting via relayer…', null);
  try {
    const result = params.selfSubmitProvider
      ? await selfSubmit(params.selfSubmitProvider, descriptor, 'claimDividend', [
          proof16,
          publicSignals,
          outOwnerId,
          outBlinding,
        ])
      : await relaySubmit(
          relayerList(params),
          descriptor,
          '/relay/dividend',
          {
            proof,
            publicSignals,
            outOwnerId: outOwnerId.toString(),
            outBlinding: outBlinding.toString(),
          },
          cfg,
          params.onProgress
        );
    const claimWei = await finalizePendingOp(op, result.txHash, cfg);
    return { txHash: result.txHash, claimWei, holdingWei: BigInt(fresh.amount) };
  } catch (e) {
    if (e instanceof RelayClientError && e.definite) discardPendingOp(op);
    throw e;
  }
}

// ---- Studio: create a standard coin via CoinFactory ------------------------------
export interface CreateCoinParams {
  name: string;
  symbol: string;
  /** Description, stored as metadataURI (<= 256 bytes). */
  description: string;
  /** Compressed avatar data URI ('' = none, <= 4096 bytes). */
  avatar: string;
  socials: import('@/types/protocol').SocialLinks;
  /** Coin tax rate in bps, 0-1000 (0 = no tax). */
  taxBps: number;
  /** Tax split in bps of the tax; must sum to 10000 (contract rule,
   *  enforced even when taxBps is 0). */
  taxAllocBps: import('@/types/protocol').TaxAllocation;
}

export interface CreateCoinResult {
  txHash: string;
  descriptor: PoolDescriptor;
}

const byteLen = (s: string): number => new TextEncoder().encode(s).length;

export function validateCoinParams(params: CreateCoinParams): string | null {
  const name = params.name.trim();
  const symbol = params.symbol.trim();
  if (byteLen(name) < 1 || byteLen(name) > 64) return 'Name must be 1-64 bytes';
  if (byteLen(symbol) < 1 || byteLen(symbol) > 16) return 'Symbol must be 1-16 bytes';
  if (byteLen(params.description.trim()) > DESCRIPTION_MAX_BYTES)
    return `Description must be at most ${DESCRIPTION_MAX_BYTES} bytes`;
  if (byteLen(params.avatar) > AVATAR_MAX_BYTES)
    return `Avatar must be at most ${AVATAR_MAX_BYTES} bytes after compression`;
  if (byteLen(packSocials(params.socials)) > SOCIALS_MAX_BYTES)
    return `Social links must be at most ${SOCIALS_MAX_BYTES} bytes in total`;
  if (!Number.isInteger(params.taxBps) || params.taxBps < 0 || params.taxBps > 1000)
    return 'Tax rate must be between 0 and 10%';
  const alloc = params.taxAllocBps;
  const parts = [alloc.creator, alloc.burn, alloc.dividend, alloc.liquidity];
  if (parts.some((v) => !Number.isInteger(v) || v < 0 || v > 10_000))
    return 'Tax allocation values must be whole basis points between 0 and 10000';
  if (parts.reduce((a, b) => a + b, 0) !== 10_000)
    return 'Tax allocation must sum to exactly 100%';
  for (const v of Object.values(params.socials)) {
    if (v && v.trim() && !/^https?:\/\/[^\s"'<>]+$/.test(v.trim()))
      return 'Social links must be http(s) URLs';
  }
  return null;
}

/**
 * Wallet-signed CoinFactory.createCoin on BSC testnet. Avatar and
 * social links go on-chain as their own fields. When the coin tax
 * pays a creator share, a fresh creator note secret is generated and
 * stored in the encrypted vault BEFORE sending (the tax notes are
 * minted to its ownerId and are unspendable without the secret);
 * the origin salt for the creator address is likewise ensured.
 * The new pool is read back from the CoinCreated receipt event.
 */
export async function createCoin(
  provider: Eip1193Provider,
  params: CreateCoinParams,
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<CreateCoinResult> {
  const invalid = validateCoinParams(params);
  if (invalid) throw new Error(invalid);
  const browser = new BrowserProvider(provider as never);
  const network = await browser.getNetwork();
  if (Number(network.chainId) !== cfg.chainId)
    throw new Error(
      `Wallet is on chain ${network.chainId}; coin creation is ${cfg.network.chainName} (${cfg.chainId}) only`
    );
  const signer = await browser.getSigner();
  const creatorAddress = await signer.getAddress();
  const needsCreatorSecret = params.taxBps > 0 && params.taxAllocBps.creator > 0;
  let creatorOwnerSecret: bigint | null = null;
  let creatorNoteOwnerId = 0n;
  if (needsCreatorSecret) {
    if (!isVaultUnlocked())
      throw new Error(
        'Unlock your note vault first — the creator tax share is paid as privacy notes and the secret must be stored encrypted before creating'
      );
    getOrCreateSalt(creatorAddress);
    creatorOwnerSecret = randomField();
    creatorNoteOwnerId = ownerId(creatorOwnerSecret);
    await flushVaultPersist();
  }
  const factory = new Contract(cfg.factoryAddress, FACTORY_ABI as unknown as string[], signer);
  const tx = await factory.createCoin({
    name: params.name.trim(),
    symbol: params.symbol.trim(),
    metadataURI: params.description.trim(),
    avatar: params.avatar,
    socials: packSocials(params.socials),
    taxBps: params.taxBps,
    taxCreatorBps: params.taxAllocBps.creator,
    taxBurnBps: params.taxAllocBps.burn,
    taxDividendBps: params.taxAllocBps.dividend,
    taxLiquidityBps: params.taxAllocBps.liquidity,
    creatorNoteOwnerId,
  });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('createCoin reverted: ' + tx.hash);
  const iface = new Interface(FACTORY_ABI as unknown as string[]);
  for (const log of receipt.logs) {
    try {
      const parsed = iface.parseLog(log);
      if (parsed?.name === 'CoinCreated') {
        const poolAddress = String(parsed.args[1]);
        if (creatorOwnerSecret != null) {
          saveCreatorSecret(poolAddress, {
            ownerSecret: creatorOwnerSecret.toString(),
            ownerId: creatorNoteOwnerId.toString(),
            creatorAddress: creatorAddress.toLowerCase(),
          });
          await flushVaultPersist();
        }
        return {
          txHash: tx.hash,
          descriptor: {
            kind: 'standard',
            address: poolAddress,
            creator: String(parsed.args[2]),
            name: String(parsed.args[3]),
            symbol: String(parsed.args[4]),
            metadataURI: params.description.trim(),
            avatar: params.avatar,
            socials: params.socials,
            description: params.description.trim(),
            taxBps: params.taxBps,
            taxAllocBps: params.taxAllocBps,
            creatorWallet: String(parsed.args[2]),
            index: Number(parsed.args[0]),
            createdAt: Math.floor(Date.now() / 1000),
            deployBlock: cfg.factoryDeployBlock,
          },
        };
      }
    } catch {
      /* not a factory event */
    }
  }
  throw new Error('CoinCreated event not found in receipt — refresh the market list to find the coin');
}

/**
 * Reconstruct creator tax notes for pools whose creator secret is in
 * the vault: scan CreatorTaxNote events, verify each commitment
 * against the stored secret (blinding is public-derived), and add
 * any missing notes. Returns how many notes were added.
 */
export async function syncCreatorTaxNotes(
  cfg: ProtocolRuntimeConfig = getRuntimeConfig()
): Promise<number> {
  if (!isVaultUnlocked()) return 0;
  const secrets = loadCreatorSecrets();
  const pools = Object.keys(secrets);
  if (!pools.length) return 0;
  const known = new Set(loadNotes().map((n) => n.commitment));
  let added = 0;
  for (const poolAddress of pools) {
    const secret = secrets[poolAddress];
    try {
      const descriptor: PoolDescriptor = {
        kind: 'standard',
        address: poolAddress,
        symbol: 'COIN',
        name: '',
        creator: secret.creatorAddress,
        metadataURI: '',
        index: null,
        createdAt: null,
        deployBlock: cfg.factoryDeployBlock,
      };
      const c = getPoolContract(descriptor, cfg);
      const events = await c.queryFilter(c.filters.CreatorTaxNote(), cfg.factoryDeployBlock);
      const fresh = [];
      for (const ev of events) {
        const a = (ev as unknown as { args: unknown[] }).args;
        const leafIndex = Number(a[0]);
        const commitment = String(a[1]);
        const amount = BigInt(a[2] as bigint);
        const taxNoteIndex = BigInt(a[3] as bigint);
        if (known.has(commitment)) continue;
        const note = makeNote({
          poolAddress,
          asset: ASSET_COIN as 2,
          amount,
          ownerSecret: BigInt(secret.ownerSecret),
          blinding: creatorTaxBlinding(BigInt(secret.ownerId), taxNoteIndex),
          originType: 0,
          origin: originTag(secret.creatorAddress),
          depositAddress: secret.creatorAddress,
          index: leafIndex,
          status: 'unspent',
          source: 'creator-tax',
        });
        if (note.commitment !== commitment) continue; // not ours / corrupt
        fresh.push(note);
        known.add(commitment);
      }
      if (fresh.length) {
        addNotes(fresh);
        added += fresh.length;
      }
    } catch {
      /* RPC hiccup: retry on next refresh */
    }
  }
  if (added > 0) await flushVaultPersist().catch(() => undefined);
  return added;
}

export type { Note };
