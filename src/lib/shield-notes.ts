/**
 * Shared multi-asset note core for the ShieldRouter privacy trading app.
 * Used by BOTH the website (React) and the Telegram bot (bundled
 * from this same module via scripts/build-tg-miniapp.mjs) — one logic,
 * two entries. Port of flap-app/scripts/note-multi.js (the contract
 * line's reference client); keep the two in sync.
 *
 * One Merkle tree, many assets: assetId 0 = BNB,
 * assetId(token) = H([24, tokenAddress, 0]). Circuits:
 * spend_split_multi (10 public signals), withdraw_multi (6).
 * Note secrets never leave the device; only proofs + public signals
 * are submitted (via relayer, or wallet self-submit with a warning).
 */
import {
  FIELD_R,
  assetIdOf,
  merkleHash,
  noteCommitment,
  nullifierHash,
  originCommit,
  originSecret,
  originTag,
  ownerId,
  randomField,
  tradeParamsHashMulti,
} from './poseidon2';

export const SHIELD_DEPTH = 20;

/** Stored form (all bigints as decimal strings; safe for JSON/vault). */
export interface ShieldNote {
  id: string;
  /** Chain this note lives on (56 BSC / 196 X Layer). Part of the
   *  note's identity: the ShieldRouter address is IDENTICAL on BSC
   *  and X Layer, so routerAddress alone cannot tell pools apart.
   *  Absent on pre-X-Layer notes = BSC mainnet (56). */
  chainId?: number;
  /** ShieldRouter contract this note lives in (lowercase). */
  routerAddress: string;
  /** Token address (lowercase) or null for BNB. */
  token: string | null;
  symbol?: string;
  decimals?: number;
  amount: string; // wei / token base units, decimal
  ownerSecret: string;
  blinding: string;
  originType: 0 | 1;
  origin: string;
  originBlinding: string | null;
  originSecret: string | null;
  originSalt: string;
  depositAddress: string;
  index: number | null;
  commitment: string;
  status: 'pending' | 'unspent' | 'spent';
  createdAt: number;
  source: string;
}

/** In-flight trade/withdraw persisted BEFORE submission so output/change
 *  secrets survive a crash; reconciled from chain leaves afterwards. */
export interface ShieldPendingOp {
  id: string;
  kind: 'trade' | 'withdraw' | 'transfer';
  chainId?: number;
  routerAddress: string;
  createdAt: number;
  spentNoteId: string;
  changeNote: ShieldNote;
  /** Trade output template: amount/index filled from the Trade event. */
  outTemplate: Omit<ShieldNote, 'amount' | 'index' | 'commitment'> | null;
  txHash: string | null;
}

const newId = (): string =>
  Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10);

export const assetIdForToken = (token: string | null): bigint =>
  token ? assetIdOf(token) : 0n;

export function commitmentOfFields(
  token: string | null,
  amount: bigint,
  ownerSecret: bigint,
  blinding: bigint,
  origin: bigint
): bigint {
  return noteCommitment(assetIdForToken(token), amount, ownerId(ownerSecret), blinding, origin);
}

export function makeDepositNote(args: {
  chainId: number;
  routerAddress: string;
  depositor: string;
  amountWei: bigint;
  originSalt: bigint;
}): ShieldNote {
  const ownerSecret = randomField();
  const blinding = randomField();
  const origin = originTag(args.depositor);
  return {
    id: newId(),
    chainId: args.chainId,
    routerAddress: args.routerAddress.toLowerCase(),
    token: null,
    amount: args.amountWei.toString(),
    ownerSecret: ownerSecret.toString(),
    blinding: blinding.toString(),
    originType: 0,
    origin: origin.toString(),
    originBlinding: null,
    originSecret: null,
    originSalt: args.originSalt.toString(),
    depositAddress: args.depositor.toLowerCase(),
    index: null,
    commitment: commitmentOfFields(null, args.amountWei, ownerSecret, blinding, origin).toString(),
    status: 'pending',
    createdAt: Date.now(),
    source: 'deposit',
  };
}

function originSecretOf(note: ShieldNote): bigint {
  if (note.originSecret != null) return BigInt(note.originSecret);
  if (note.originType === 0)
    return originSecret(BigInt(note.origin), BigInt(note.originSalt));
  throw new Error('type-1 note missing stored originSecret');
}

const ZEROS: bigint[] = (() => {
  const z = [0n];
  for (let i = 0; i < SHIELD_DEPTH; i++) z.push(merkleHash(z[i], z[i]));
  return z;
})();

export class ShieldMerkleTree {
  leaves: bigint[];
  constructor(leaves: bigint[] = []) {
    this.leaves = leaves.slice();
  }
  get size(): number {
    return this.leaves.length;
  }
  root(): bigint {
    if (this.leaves.length === 0) return ZEROS[SHIELD_DEPTH];
    let nodes = this.leaves.slice();
    for (let l = 0; l < SHIELD_DEPTH; l++) {
      const next: bigint[] = [];
      for (let i = 0; i < nodes.length; i += 2) {
        const left = nodes[i];
        const right = i + 1 < nodes.length ? nodes[i + 1] : ZEROS[l];
        next.push(merkleHash(left, right));
      }
      nodes = next;
    }
    return nodes[0];
  }
  path(index: number): { pathElements: bigint[]; pathIndices: bigint[]; root: bigint } {
    if (index < 0 || index >= this.leaves.length) throw new Error('path index out of range');
    const pathElements: bigint[] = [];
    const pathIndices: bigint[] = [];
    let nodes = this.leaves.slice();
    let idx = index;
    for (let l = 0; l < SHIELD_DEPTH; l++) {
      const bit = idx & 1;
      pathIndices.push(BigInt(bit));
      const siblingIdx = bit === 0 ? idx + 1 : idx - 1;
      pathElements.push(siblingIdx < nodes.length ? nodes[siblingIdx] : ZEROS[l]);
      const next: bigint[] = [];
      for (let i = 0; i < nodes.length; i += 2) {
        const left = nodes[i];
        const right = i + 1 < nodes.length ? nodes[i + 1] : ZEROS[l];
        next.push(merkleHash(left, right));
      }
      nodes = next;
      idx >>= 1;
    }
    return { pathElements, pathIndices, root: nodes[0] };
  }
}

const s = (x: bigint): string => x.toString();

function freshNote(args: {
  base: ShieldNote;
  token: string | null;
  symbol?: string;
  decimals?: number;
  amount: bigint | null;
  oSecret: bigint;
  source: string;
}): { note: ShieldNote; ownerSecret: bigint; blinding: bigint } {
  const ownerSecret = randomField();
  const blinding = randomField();
  const originBlinding = randomField();
  const origin = originCommit(args.oSecret, originBlinding);
  const note: ShieldNote = {
    id: newId(),
    chainId: args.base.chainId ?? 56,
    routerAddress: args.base.routerAddress,
    token: args.token ? args.token.toLowerCase() : null,
    symbol: args.symbol,
    decimals: args.decimals,
    amount: (args.amount ?? 0n).toString(),
    ownerSecret: ownerSecret.toString(),
    blinding: blinding.toString(),
    originType: 1,
    origin: origin.toString(),
    originBlinding: originBlinding.toString(),
    originSecret: args.oSecret.toString(),
    originSalt: args.base.originSalt,
    depositAddress: args.base.depositAddress,
    index: null,
    commitment:
      args.amount == null
        ? '0'
        : commitmentOfFields(args.token, args.amount, ownerSecret, blinding, origin).toString(),
    status: 'pending',
    createdAt: Date.now(),
    source: args.source,
  };
  return { note, ownerSecret, blinding };
}

export interface BuiltTrade {
  input: Record<string, string | string[]>;
  publicSignals: bigint[];
  changeNote: ShieldNote;
  outTemplate: Omit<ShieldNote, 'amount' | 'index' | 'commitment'>;
  outOwnerId: bigint;
  outBlinding: bigint;
}

/** routeHash = keccak256(extraData) mod FIELD_R — caller supplies the
 *  keccak (ethers) so this module stays dependency-free for bundling. */
export function buildTradeInput(args: {
  note: ShieldNote;
  tree: ShieldMerkleTree;
  amountX: bigint;
  /** Output token address, or null when selling back to BNB. */
  tokenOut: string | null;
  tokenOutSymbol?: string;
  tokenOutDecimals?: number;
  channelId: bigint;
  routeHash: bigint;
  minAmountOut: bigint;
}): BuiltTrade {
  const { note, tree, amountX, channelId, routeHash, minAmountOut } = args;
  const noteAmount = BigInt(note.amount);
  if (amountX <= 0n || amountX > noteAmount) throw new Error('amountX out of range');
  if (note.index == null) throw new Error('note has no tree index yet — sync first');
  const assetInId = assetIdForToken(note.token);
  const assetOutId = assetIdForToken(args.tokenOut);
  const oSecret = originSecretOf(note);
  const change = freshNote({
    base: note,
    token: note.token,
    symbol: note.symbol,
    decimals: note.decimals,
    amount: noteAmount - amountX,
    oSecret,
    source: 'trade-change',
  });
  const out = freshNote({
    base: note,
    token: args.tokenOut,
    symbol: args.tokenOutSymbol,
    decimals: args.tokenOutDecimals,
    amount: null,
    oSecret,
    source: 'trade-out',
  });
  const { pathElements, pathIndices, root } = tree.path(note.index);
  const outOwnerId = ownerId(out.ownerSecret);
  const paramsHash = tradeParamsHashMulti(
    assetOutId,
    minAmountOut,
    outOwnerId,
    out.blinding,
    channelId,
    routeHash
  );
  const nullifier = nullifierHash(BigInt(note.ownerSecret), BigInt(note.commitment));
  const input: Record<string, string | string[]> = {
    root: s(root),
    nullifierHash: s(nullifier),
    assetInId: s(assetInId),
    amountX: s(amountX),
    changeCommitment: s(BigInt(change.note.commitment)),
    outOriginCommit: s(BigInt(out.note.origin)),
    tradeParamsHash: s(paramsHash),
    assetOutId: s(assetOutId),
    channelId: s(channelId),
    routeHash: s(routeHash),
    ownerSecret: note.ownerSecret,
    inAmount: note.amount,
    inBlinding: note.blinding,
    inOrigin: note.origin,
    inOriginType: s(BigInt(note.originType)),
    originSecretVal: s(oSecret),
    originAux: note.originType === 0 ? note.originSalt : (note.originBlinding as string),
    pathElements: pathElements.map(s),
    pathIndices: pathIndices.map(s),
    changeOwnerId: s(ownerId(change.ownerSecret)),
    changeBlinding: s(change.blinding),
    changeOriginBlinding: change.note.originBlinding as string,
    outOriginBlinding: out.note.originBlinding as string,
    minAmountOut: s(minAmountOut),
    outOwnerId: s(outOwnerId),
    outBlinding: s(out.blinding),
  };
  const { amount: _a, index: _i, commitment: _c, ...outTemplate } = out.note;
  return {
    input,
    publicSignals: [
      root,
      nullifier,
      assetInId,
      amountX,
      BigInt(change.note.commitment),
      BigInt(out.note.origin),
      paramsHash,
      assetOutId,
      channelId,
      routeHash,
    ],
    changeNote: change.note,
    outTemplate,
    outOwnerId,
    outBlinding: out.blinding,
  };
}

export function finalizeOutNote(
  template: Omit<ShieldNote, 'amount' | 'index' | 'commitment'>,
  amountY: bigint,
  index: number
): ShieldNote {
  return {
    ...template,
    amount: amountY.toString(),
    index,
    commitment: commitmentOfFields(
      template.token,
      amountY,
      BigInt(template.ownerSecret),
      BigInt(template.blinding),
      BigInt(template.origin)
    ).toString(),
    status: 'unspent',
  };
}

export interface BuiltWithdraw {
  input: Record<string, string | string[]>;
  publicSignals: bigint[];
  changeNote: ShieldNote | null;
}

export function buildWithdrawInput(args: {
  note: ShieldNote;
  tree: ShieldMerkleTree;
  recipient: string;
  amountW: bigint;
}): BuiltWithdraw {
  const { note, tree, recipient, amountW } = args;
  const noteAmount = BigInt(note.amount);
  if (amountW <= 0n || amountW > noteAmount) throw new Error('amountW out of range');
  if (note.index == null) throw new Error('note has no tree index yet — sync first');
  // ANY recipient chosen by the owner; recipient is bound into the proof.
  const oSecret = originSecretOf(note);
  const changeAmount = noteAmount - amountW;
  let changeNote: ShieldNote | null = null;
  let changeCommitment = 0n;
  let changeOwnerSecret = randomField();
  let changeBlinding = randomField();
  let changeOriginBlinding = randomField();
  if (changeAmount > 0n) {
    const change = freshNote({
      base: note,
      token: note.token,
      symbol: note.symbol,
      decimals: note.decimals,
      amount: changeAmount,
      oSecret,
      source: 'withdraw-change',
    });
    changeNote = change.note;
    changeCommitment = BigInt(change.note.commitment);
    changeOwnerSecret = change.ownerSecret;
    changeBlinding = change.blinding;
    changeOriginBlinding = BigInt(change.note.originBlinding as string);
  }
  const { pathElements, pathIndices, root } = tree.path(note.index);
  const nullifier = nullifierHash(BigInt(note.ownerSecret), BigInt(note.commitment));
  const assetId = assetIdForToken(note.token);
  const input: Record<string, string | string[]> = {
    root: s(root),
    nullifierHash: s(nullifier),
    recipient: s(BigInt(recipient)),
    amountW: s(amountW),
    changeCommitment: s(changeCommitment),
    assetId: s(assetId),
    ownerSecret: note.ownerSecret,
    inAmount: note.amount,
    inBlinding: note.blinding,
    inOrigin: note.origin,
    inOriginType: s(BigInt(note.originType)),
    originSecretVal: s(oSecret),
    originAux: note.originType === 0 ? note.originSalt : (note.originBlinding as string),
    pathElements: pathElements.map(s),
    pathIndices: pathIndices.map(s),
    changeOwnerId: s(ownerId(changeOwnerSecret)),
    changeBlinding: s(changeBlinding),
    changeOriginBlinding: s(changeOriginBlinding),
  };
  return {
    input,
    publicSignals: [root, nullifier, BigInt(recipient), amountW, changeCommitment, assetId],
    changeNote,
  };
}

export interface BuiltTransfer {
  input: Record<string, string | string[]>;
  publicSignals: bigint[];
  changeNote: ShieldNote | null;
  /** User-entered transfer total; recipient gets gross - protocolFee. */
  grossAmount: bigint;
  /** Actual amount in the recipient note (claim code amount). */
  outAmount: bigint;
  /** 0.1% protocol fee = floor(gross / 1000), circuit-enforced. */
  protocolFee: bigint;
  /** Paid to the tx submitter (relayer, or self on wallet fallback). */
  relayerFee: bigint;
  /** Recipient note fields the sender must deliver off-chain (claim
   *  code). ownerSecret is NOT here — it stays with the recipient,
   *  who only shared ownerId. */
  outClaim: {
    amount: string;
    blinding: string;
    originSecret: string;
    originBlinding: string;
    origin: string;
    commitment: string;
    recipientOwnerId: string;
  };
}

/** 0.1% protocol fee on a shielded transfer gross amount:
 *  protocolFee = floor(gross / 1000); recipient receives the rest
 *  (gross 1 BNB -> recipient 0.999, protocol 0.001). */
export const transferProtocolFee = (grossAmount: bigint): bigint => grossAmount / 1000n;

/** ZEC-style shielded transfer V2 (ShieldTransferV2 pool, BNB only):
 *  spend one note, pay grossAmount in total — recipient note gets
 *  grossAmount - protocolFee (0.1%, circuit-enforced), protocolFee
 *  goes to the hardcoded protocol recipient, relayerFee to the tx
 *  submitter, change back to sender:
 *    inAmount = outAmount + change + relayerFee + protocolFee.
 *  Sender/recipient hidden; public signals are root/nullifier/
 *  commitments/relayerFee/protocolFee. NOTE: protocolFee is public,
 *  so gross is derivable to within 999 wei — do not overclaim amount
 *  hiding in UI copy. Port of
 *  flap-app/scripts/shield-transfer-v2-lib.js buildTransferV2Input —
 *  keep field-for-field in sync. */
export function buildTransferInput(args: {
  note: ShieldNote;
  tree: ShieldMerkleTree;
  recipientOwnerId: bigint;
  /** Transfer total entered by the user (before the 0.1% fee). */
  grossAmount: bigint;
  /** Paid to whoever submits the tx; separate from protocol fee. */
  relayerFee: bigint;
}): BuiltTransfer {
  const { note, tree, recipientOwnerId, grossAmount, relayerFee } = args;
  const noteAmount = BigInt(note.amount);
  const protocolFee = transferProtocolFee(grossAmount);
  const outAmount = grossAmount - protocolFee;
  if (outAmount <= 0n || relayerFee < 0n || grossAmount + relayerFee > noteAmount)
    throw new Error('transfer amount out of range');
  if (recipientOwnerId <= 0n || recipientOwnerId >= FIELD_R)
    throw new Error('recipient shielded address invalid');
  if (note.index == null) throw new Error('note has no tree index yet — sync first');
  const changeAmount = noteAmount - grossAmount - relayerFee;
  const oSecret = originSecretOf(note);
  let changeNote: ShieldNote | null = null;
  let changeCommitment = 0n;
  let changeOwnerSecret = randomField();
  let changeBlinding = randomField();
  let changeOriginBlinding = randomField();
  if (changeAmount > 0n) {
    const change = freshNote({
      base: note,
      token: null,
      amount: changeAmount,
      oSecret,
      source: 'shield-transfer-change',
    });
    changeNote = change.note;
    changeCommitment = BigInt(change.note.commitment);
    changeOwnerSecret = change.ownerSecret;
    changeBlinding = change.blinding;
    changeOriginBlinding = BigInt(change.note.originBlinding as string);
  }
  // Out note: fresh origin secret, recipient ownerId.
  const outBlinding = randomField();
  const outOriginSecret = randomField();
  const outOriginBlinding = randomField();
  const outOrigin = originCommit(outOriginSecret, outOriginBlinding);
  const outCommitment = noteCommitment(0n, outAmount, recipientOwnerId, outBlinding, outOrigin);
  const { pathElements, pathIndices, root } = tree.path(note.index);
  const nullifier = nullifierHash(BigInt(note.ownerSecret), BigInt(note.commitment));
  const input: Record<string, string | string[]> = {
    root: s(root),
    nullifierHash: s(nullifier),
    outCommitment: s(outCommitment),
    changeCommitment: s(changeCommitment),
    relayerFee: s(relayerFee),
    protocolFee: s(protocolFee),
    ownerSecret: note.ownerSecret,
    inAmount: note.amount,
    inBlinding: note.blinding,
    inOrigin: note.origin,
    inOriginType: s(BigInt(note.originType)),
    originSecretVal: s(oSecret),
    originAux: note.originType === 0 ? note.originSalt : (note.originBlinding as string),
    pathElements: pathElements.map(s),
    pathIndices: pathIndices.map(s),
    outAmount: s(outAmount),
    outOwnerId: s(recipientOwnerId),
    outBlinding: s(outBlinding),
    outOriginSecret: s(outOriginSecret),
    outOriginBlinding: s(outOriginBlinding),
    changeOwnerId: s(ownerId(changeOwnerSecret)),
    changeBlinding: s(changeBlinding),
    changeOriginBlinding: s(changeOriginBlinding),
  };
  return {
    input,
    publicSignals: [root, nullifier, outCommitment, changeCommitment, relayerFee, protocolFee],
    changeNote,
    grossAmount,
    outAmount,
    protocolFee,
    relayerFee,
    outClaim: {
      amount: outAmount.toString(),
      blinding: outBlinding.toString(),
      originSecret: outOriginSecret.toString(),
      originBlinding: outOriginBlinding.toString(),
      origin: outOrigin.toString(),
      commitment: outCommitment.toString(),
      recipientOwnerId: recipientOwnerId.toString(),
    },
  };
}

export interface BuiltFixedWithdraw {
  input: Record<string, string | string[]>;
  publicSignals: bigint[];
  denomination: bigint;
  protocolFee: bigint;
  relayerFee: bigint;
  recipientAmount: bigint;
}

/** Fixed denominations of the Tornado-style FixedDenomPool (wei). */
export const FIXED_DENOMINATIONS: readonly bigint[] = [
  10_000_000_000_000_000n, // 0.01 BNB
  50_000_000_000_000_000n, // 0.05 BNB
  100_000_000_000_000_000n, // 0.1 BNB
  500_000_000_000_000_000n, // 0.5 BNB
  1_000_000_000_000_000_000n, // 1 BNB
];
export const isFixedDenomination = (x: bigint): boolean =>
  FIXED_DENOMINATIONS.includes(x);
/** Mandatory 0.1% protocol fee = floor(denomination / 1000),
 *  enforced in the fixed_withdraw circuit and the pool contract. */
export const fixedProtocolFee = (denomination: bigint): bigint =>
  denomination / 1000n;

/** fixed_withdraw circuit input: spend one whole fixed-denomination
 *  deposit note (originType 0, same note format as ShieldTransferV2
 *  deposits), no change note. Public signals:
 *  [root, nullifierHash, recipient, denomination, relayerFee,
 *  protocolFee]. Recipient receives denomination - protocolFee -
 *  relayerFee; both fees are proof-bound so the submitter cannot
 *  redirect the payout or raise its fee. Port of
 *  flap-app/scripts/fixed-denom-lib.js buildFixedWithdrawInput —
 *  keep field-for-field in sync. */
export function buildFixedWithdrawInput(args: {
  note: ShieldNote;
  tree: ShieldMerkleTree;
  recipient: string;
  relayerFee: bigint;
}): BuiltFixedWithdraw {
  const { note, tree, recipient, relayerFee } = args;
  const denomination = BigInt(note.amount);
  if (!isFixedDenomination(denomination))
    throw new Error('note amount is not a fixed denomination (0.01 / 0.05 / 0.1 / 0.5 / 1 BNB)');
  if (note.token) throw new Error('fixed-denomination pool notes are BNB only');
  if (note.index == null) throw new Error('note has no tree index yet — sync first');
  const protocolFee = fixedProtocolFee(denomination);
  if (relayerFee < 0n || relayerFee + protocolFee >= denomination)
    throw new Error('relayerFee out of range');
  const recipientBig = BigInt(recipient);
  if (recipientBig === 0n) throw new Error('zero recipient');
  const oSecret = originSecretOf(note);
  const { pathElements, pathIndices, root } = tree.path(note.index);
  const nullifier = nullifierHash(BigInt(note.ownerSecret), BigInt(note.commitment));
  const input: Record<string, string | string[]> = {
    root: s(root),
    nullifierHash: s(nullifier),
    recipient: s(recipientBig),
    denomination: s(denomination),
    relayerFee: s(relayerFee),
    protocolFee: s(protocolFee),
    ownerSecret: note.ownerSecret,
    inAmount: note.amount,
    inBlinding: note.blinding,
    inOrigin: note.origin,
    inOriginType: s(BigInt(note.originType)),
    originSecretVal: s(oSecret),
    originAux: note.originType === 0 ? note.originSalt : (note.originBlinding as string),
    pathElements: pathElements.map(s),
    pathIndices: pathIndices.map(s),
  };
  return {
    input,
    publicSignals: [root, nullifier, recipientBig, denomination, relayerFee, protocolFee],
    denomination,
    protocolFee,
    relayerFee,
    recipientAmount: denomination - protocolFee - relayerFee,
  };
}

export { FIELD_R };
