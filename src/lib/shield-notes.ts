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
  kind: 'trade' | 'withdraw';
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

export { FIELD_R };
