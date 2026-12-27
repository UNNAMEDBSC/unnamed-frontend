/**
 * Local note (ticket) management — port of phase1/frontend/notes.js plus
 * password-encrypted backup (PBKDF2 + AES-GCM; plaintext export is refused).
 *
 * Notes live ONLY in this browser, encrypted at rest (adapters/noteVault.ts:
 * random data key wrapped by Passkey WebAuthn PRF and/or a lock password).
 * Plaintext note state exists only in page memory while the vault is
 * unlocked; every mutation re-encrypts and persists asynchronously (see
 * flushVaultPersist for the critical-path await). Legacy plaintext keys
 * (unnamed.notes.v1 etc. from the Phase 1 reference frontend) are migrated
 * into the encrypted vault on setup and then deleted — never written again.
 * Losing the notes or the per-address originSalt = losing the funds. Export
 * an encrypted backup after every operation that mints new notes.
 */
import {
  lockedNoteCommitment,
  merkleHash,
  noteCommitment,
  originCommit,
  originSecret,
  originTag,
  ownerId,
  randomField,
} from '@/lib/poseidon2';
import {
  addVaultWrap,
  b64decode,
  b64encode,
  createVault,
  passkeyPrfMaybeSupported,
  persistVaultState,
  readVaultEnvelope,
  unlockVaultWithPasskey,
  unlockVaultWithPassword,
  type UnlockedVault,
  type VaultWrap,
} from './noteVault';
import { DEFAULT_SHIELD_ROUTER_ADDRESS, getRuntimeConfig } from './config';
import { commitmentOfFields, type ShieldNote, type ShieldPendingOp } from '@/lib/shield-notes';

/** Notes without a pool tag belong to the ShieldRouter pool. */
export const normalizePoolAddress = (a?: string | null): string => {
  if (a) return a.toLowerCase();
  try {
    return getRuntimeConfig().poolAddress.toLowerCase();
  } catch {
    return DEFAULT_SHIELD_ROUTER_ADDRESS.toLowerCase();
  }
};

export const DEPTH = 20;
/** Legacy plaintext keys (pre-encryption). Read once for migration, then deleted. */
const LS_NOTES = 'unnamed.notes.v1';
const LS_SALTS = 'unnamed.originSalts.v1';
const LS_PENDING = 'unnamed.pendingOps.v1';

export interface Note {
  id: string;
  /** Pool contract this note lives in (lowercase). Asset 2 means that
   *  pool's coin; notes from different pools must never be mixed. */
  poolAddress: string;
  asset: 1 | 2;
  /** Voluntary-lock note (domain-20 commitment): not sellable; release
   *  via unlockNote at/after unlockTime into a fresh normal note. */
  locked?: boolean;
  unlockTime?: number | null; // unix seconds, locked notes only
  amount: string; // wei, decimal
  ownerSecret: string;
  blinding: string;
  originType: 0 | 1;
  origin: string; // originTag (type 0) or rerandomized originCommit (type 1)
  originBlinding: string | null; // type 1 only
  depositAddress: string;
  index: number | null;
  commitment: string;
  status: 'pending' | 'unspent' | 'spent';
  createdAt: number;
  source: string;
}

/**
 * A swap/withdraw whose proof was submitted (or about to be) but whose
 * output note amount is not yet known. Persisted (encrypted) BEFORE relaying
 * so the output/change secrets survive a tab crash; included in backups.
 */
export interface PendingOp {
  id: string;
  kind: 'swap' | 'withdraw' | 'dividend' | 'lock' | 'unlock';
  /** Pool the operation was submitted to (lowercase). */
  poolAddress: string;
  createdAt: number;
  spentNoteId: string;
  changeNote: Note | null;
  /** Lock/unlock output note (amount known up front), created before
   *  submitting; discarded only on a definite rejection. */
  outputNote?: Note | null;
  /** Swap output template: amount filled from the Trade event after relay. */
  outTemplate: {
    asset: 1 | 2;
    ownerSecret: string;
    blinding: string;
    origin: string;
    originBlinding: string;
    depositAddress: string;
    source: string;
  } | null;
  txHash: string | null;
}

const newId = (): string =>
  Date.now().toString(36) + '-' + Math.random().toString(16).slice(2, 10);

// ---- encrypted vault state --------------------------------------------------
export interface CreatorSecret {
  /** Owner secret whose ownerId was registered at coin creation. */
  ownerSecret: string;
  ownerId: string;
  creatorAddress: string;
  /** Note blinding registered at creation (flap presale creator fee
   *  note); absent for curve coins. */
  blinding?: string;
}

interface NoteState {
  notes: Note[];
  originSalts: Record<string, string>;
  pendingOps: PendingOp[];
  /** ShieldRouter multi-asset notes (website + TG Bot trading). */
  shieldNotes: ShieldNote[];
  shieldPending: ShieldPendingOp[];
  /** Creator tax note secrets by pool address (lowercase). */
  creatorSecrets: Record<string, CreatorSecret>;
}

export type VaultStatus = 'uninitialized' | 'legacy-plaintext' | 'locked' | 'unlocked';

let mem: NoteState | null = null; // non-null only while unlocked
let unlocked: UnlockedVault | null = null;
let persistChain: Promise<void> = Promise.resolve();
let persistError: string | null = null;
const vaultListeners = new Set<() => void>();

export function subscribeVault(fn: () => void): () => void {
  vaultListeners.add(fn);
  return () => vaultListeners.delete(fn);
}
function notifyVault(): void {
  for (const fn of vaultListeners) fn();
}

function legacyRaw(): { notes: string | null; salts: string | null; pending: string | null } {
  try {
    return {
      notes: localStorage.getItem(LS_NOTES),
      salts: localStorage.getItem(LS_SALTS),
      pending: localStorage.getItem(LS_PENDING),
    };
  } catch {
    return { notes: null, salts: null, pending: null };
  }
}
function hasLegacyPlaintext(): boolean {
  const l = legacyRaw();
  return l.notes != null || l.salts != null || l.pending != null;
}
function readLegacyState(): NoteState {
  const l = legacyRaw();
  const parse = <T,>(raw: string | null, fallback: T): T => {
    try {
      return raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    notes: parse<Note[]>(l.notes, []),
    originSalts: parse<Record<string, string>>(l.salts, {}),
    pendingOps: parse<PendingOp[]>(l.pending, []),
    shieldNotes: [],
    shieldPending: [],
    creatorSecrets: {},
  };
}
function deleteLegacyPlaintext(): void {
  try {
    localStorage.removeItem(LS_NOTES);
    localStorage.removeItem(LS_SALTS);
    localStorage.removeItem(LS_PENDING);
  } catch {
    /* storage unavailable */
  }
}

export function getVaultStatus(): VaultStatus {
  if (mem && unlocked) return 'unlocked';
  if (readVaultEnvelope()) return 'locked';
  if (hasLegacyPlaintext()) return 'legacy-plaintext';
  return 'uninitialized';
}
export function isVaultUnlocked(): boolean {
  return !!(mem && unlocked);
}
export function getVaultWraps(): VaultWrap[] {
  return unlocked?.wraps ?? readVaultEnvelope()?.wraps ?? [];
}
export function getVaultPersistError(): string | null {
  return persistError;
}
export { passkeyPrfMaybeSupported };

/** Merge legacy plaintext (if any) into state; used after unlock/migration. */
function mergeLegacyInto(state: NoteState): boolean {
  if (!hasLegacyPlaintext()) return false;
  const legacy = normalizeState(readLegacyState());
  const known = new Set(state.notes.map((n) => n.commitment));
  for (const n of legacy.notes) if (!known.has(n.commitment)) state.notes.push(n);
  state.originSalts = { ...legacy.originSalts, ...state.originSalts };
  const pendingIds = new Set(state.pendingOps.map((o) => o.id));
  for (const op of legacy.pendingOps) if (!pendingIds.has(op.id)) state.pendingOps.push(op);
  return true;
}

/** Pre-X-Layer shield notes have no chainId: they are BSC (56) notes.
 *  Stamp them once so every later filter can require an exact chain
 *  match (router address is identical on BSC and X Layer). */
export const shieldNoteChainId = (n: { chainId?: number }): number => n.chainId ?? 56;

function normalizeState(state: NoteState): NoteState {
  for (const n of state.shieldNotes) if (n.chainId == null) n.chainId = 56;
  for (const op of state.shieldPending) {
    if (op.chainId == null) op.chainId = op.changeNote?.chainId ?? 56;
    if (op.changeNote && op.changeNote.chainId == null) op.changeNote.chainId = op.chainId;
    if (op.outTemplate && op.outTemplate.chainId == null) op.outTemplate.chainId = op.chainId;
  }
  for (const n of state.notes) {
    n.poolAddress = normalizePoolAddress(n.poolAddress);
    if (n.locked == null) n.locked = false;
  }
  for (const op of state.pendingOps) {
    op.poolAddress = normalizePoolAddress(op.poolAddress);
    if (op.changeNote) op.changeNote.poolAddress = normalizePoolAddress(op.changeNote.poolAddress);
    if (op.outputNote) op.outputNote.poolAddress = normalizePoolAddress(op.outputNote.poolAddress);
  }
  return state;
}

function adoptUnlocked(vault: UnlockedVault): void {
  const parsed = JSON.parse(vault.stateJson) as Partial<NoteState>;
  mem = normalizeState({
    notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    originSalts: parsed.originSalts || {},
    pendingOps: Array.isArray(parsed.pendingOps) ? parsed.pendingOps : [],
    shieldNotes: Array.isArray(parsed.shieldNotes) ? parsed.shieldNotes : [],
    shieldPending: Array.isArray(parsed.shieldPending) ? parsed.shieldPending : [],
    creatorSecrets: parsed.creatorSecrets || {},
  });
  unlocked = vault;
  persistError = null;
  // Interrupted migration (envelope written, plaintext not yet deleted) or a
  // backup imported by an old version: fold plaintext in, persist encrypted,
  // then delete the plaintext copy.
  if (mergeLegacyInto(mem)) {
    schedulePersist();
    void flushVaultPersist()
      .then(() => deleteLegacyPlaintext())
      .catch(() => {
        /* keep plaintext until encrypted copy is safely stored */
      });
  }
  notifyVault();
}

/**
 * First-time setup (also the legacy-plaintext migration): creates the
 * encrypted vault around the current legacy state (or empty state), verifies
 * the stored ciphertext decrypts (inside createVault), and only then deletes
 * any plaintext keys. Passkey is attempted first when requested; a password
 * wrap is added when provided (recovery). Throws without touching plaintext
 * when no wrap could be created.
 */
export async function setupNoteVault(opts: {
  usePasskey: boolean;
  password?: string;
}): Promise<{ migratedNotes: number; wraps: VaultWrap[] }> {
  if (readVaultEnvelope()) throw new Error('Note vault already exists — unlock it instead');
  const state = normalizeState(readLegacyState());
  const vault = await createVault(JSON.stringify(state), opts);
  mem = state;
  unlocked = vault;
  persistError = null;
  deleteLegacyPlaintext();
  notifyVault();
  return { migratedNotes: state.notes.length, wraps: vault.wraps };
}

export async function unlockNoteVaultWithPassword(password: string): Promise<void> {
  adoptUnlocked(await unlockVaultWithPassword(password));
}
export async function unlockNoteVaultWithPasskey(): Promise<void> {
  adoptUnlocked(await unlockVaultWithPasskey());
}

/** Drop plaintext state + data key from memory (best effort). */
export function lockNoteVault(): void {
  if (unlocked) unlocked.dekRaw.fill(0);
  mem = null;
  unlocked = null;
  notifyVault();
}

/** Add/replace an unlock method on the unlocked vault and persist it. */
export async function addNoteVaultUnlockMethod(
  kind: 'passkey' | 'password',
  password?: string
): Promise<VaultWrap[]> {
  if (!mem || !unlocked) throw new Error('Unlock the note vault first');
  unlocked.wraps = await addVaultWrap(unlocked.dekRaw, unlocked.wraps, kind, password);
  schedulePersist();
  await flushVaultPersist();
  notifyVault();
  return unlocked.wraps;
}

function schedulePersist(): void {
  if (!mem || !unlocked) return;
  // Snapshot synchronously: later mutations must not leak into this write,
  // and writes are serialized so an older snapshot can never overwrite a
  // newer one.
  const snapshot = JSON.stringify(mem);
  const { dek, wraps } = unlocked;
  persistChain = persistChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await persistVaultState(dek, wraps, snapshot);
        if (persistError) {
          persistError = null;
          notifyVault();
        }
      } catch (e) {
        persistError = (e as Error).message || 'Encrypted note storage write failed';
        notifyVault();
        throw e;
      }
    });
}

/**
 * Await until every scheduled encrypted persist has landed. Critical flows
 * (deposit before sending, swap/withdraw before relaying) must await this so
 * a crash cannot lose freshly minted note secrets. Rejects on storage
 * failure — callers must not proceed to send funds in that case.
 */
export async function flushVaultPersist(): Promise<void> {
  await persistChain;
  if (persistError) throw new Error(persistError);
}

function requireUnlocked(action: string): NoteState {
  if (!mem || !unlocked)
    throw new Error(`Note vault is locked — unlock it before ${action}`);
  return mem;
}

// ---- note accessors (in-memory; locked vault reads as empty) ----------------
export function loadNotes(): Note[] {
  return mem ? mem.notes : [];
}
export function saveNotes(notes: Note[]): void {
  requireUnlocked('saving notes').notes = notes;
  schedulePersist();
}
export function loadSalts(): Record<string, string> {
  return mem ? mem.originSalts : {};
}
function saveSalts(s: Record<string, string>): void {
  requireUnlocked('saving origin salts').originSalts = s;
  schedulePersist();
}
export function loadPendingOps(): PendingOp[] {
  return mem ? mem.pendingOps : [];
}
export function savePendingOps(ops: PendingOp[]): void {
  requireUnlocked('saving pending operations').pendingOps = ops;
  schedulePersist();
}

export function loadCreatorSecrets(): Record<string, CreatorSecret> {
  return mem ? mem.creatorSecrets : {};
}
export function saveCreatorSecret(poolAddress: string, secret: CreatorSecret): void {
  requireUnlocked('saving creator tax secret').creatorSecrets[
    normalizePoolAddress(poolAddress)
  ] = secret;
  schedulePersist();
}

export function loadShieldNotes(): ShieldNote[] {
  return mem ? mem.shieldNotes : [];
}
export function saveShieldNotes(notes: ShieldNote[]): void {
  requireUnlocked('saving shield notes').shieldNotes = notes;
  schedulePersist();
}
export function loadShieldPending(): ShieldPendingOp[] {
  return mem ? mem.shieldPending : [];
}
export function saveShieldPending(ops: ShieldPendingOp[]): void {
  requireUnlocked('saving shield pending operations').shieldPending = ops;
  schedulePersist();
}

/** originSalt: one per (chain, deposit address), generated on first
 *  use, must be backed up. Per-chain keys keep the same wallet's BSC
 *  and X Layer origin secrets unlinkable. Legacy unprefixed keys are
 *  the BSC (56) salt and keep working for old notes. */
export function getOrCreateSalt(address: string, chainId = 56): bigint {
  requireUnlocked('creating an origin salt');
  const salts = loadSalts();
  const key = `${chainId}:${address.toLowerCase()}`;
  if (!salts[key]) {
    salts[key] =
      chainId === 56 && salts[address.toLowerCase()]
        ? salts[address.toLowerCase()]
        : randomField().toString();
    saveSalts(salts);
  }
  return BigInt(salts[key]);
}
export function getSalt(address: string, chainId = 56): bigint | null {
  const salts = loadSalts();
  const s =
    salts[`${chainId}:${String(address).toLowerCase()}`] ??
    (chainId === 56 ? salts[String(address).toLowerCase()] : undefined);
  return s ? BigInt(s) : null;
}

/** originSecret for a note's deposit address; throws when the salt is missing. */
export function originSecretFor(depositAddress: string): bigint {
  const salt = getSalt(depositAddress);
  if (salt == null)
    throw new Error('Missing originSalt for this note deposit address (backup not imported?)');
  return originSecret(originTag(depositAddress), salt);
}

/** Fresh rerandomized Origin commitment for display (new blinding each call). */
export function freshOriginCommitment(address: string): string {
  // Display-only commitment: reuse the stored salt when unlocked; otherwise
  // use an ephemeral salt so connecting a wallet never persists a secret
  // outside the encrypted vault. The binding salt is created at deposit time.
  const salt = getSalt(address) ?? randomField();
  const secret = originSecret(originTag(address), salt);
  return '0x' + originCommit(secret, randomField()).toString(16);
}

// ---- note construction ---------------------------------------------------
export interface MakeNoteFields {
  poolAddress?: string;
  locked?: boolean;
  unlockTime?: number | null;
  asset: 1 | 2;
  amount: bigint;
  ownerSecret?: bigint;
  blinding?: bigint;
  originType: 0 | 1;
  origin: bigint;
  originBlinding?: bigint | null;
  depositAddress: string;
  index?: number | null;
  status?: Note['status'];
  source?: string;
}

export function makeNote(fields: MakeNoteFields): Note {
  const ownerSecret = fields.ownerSecret ?? randomField();
  const blinding = fields.blinding ?? randomField();
  const commitment = (fields.locked ? lockedNoteCommitment : noteCommitment)(
    BigInt(fields.asset),
    fields.amount,
    ownerId(ownerSecret),
    blinding,
    fields.origin
  );
  return {
    id: newId(),
    poolAddress: normalizePoolAddress(fields.poolAddress),
    locked: !!fields.locked,
    unlockTime: fields.unlockTime ?? null,
    asset: fields.asset,
    amount: fields.amount.toString(),
    ownerSecret: ownerSecret.toString(),
    blinding: blinding.toString(),
    originType: fields.originType,
    origin: fields.origin.toString(),
    originBlinding: fields.originBlinding != null ? fields.originBlinding.toString() : null,
    depositAddress: fields.depositAddress.toLowerCase(),
    index: fields.index ?? null,
    commitment: commitment.toString(),
    status: fields.status || 'pending',
    createdAt: Date.now(),
    source: fields.source || '',
  };
}

export function unspentNotes(asset: 1 | 2, poolAddress?: string): Note[] {
  const pool = poolAddress ? normalizePoolAddress(poolAddress) : null;
  return loadNotes().filter(
    (n) =>
      n.asset === asset &&
      !n.locked &&
      n.status === 'unspent' &&
      n.index != null &&
      (!pool || normalizePoolAddress(n.poolAddress) === pool)
  );
}
export function balanceWei(asset: 1 | 2, poolAddress?: string): bigint {
  return unspentNotes(asset, poolAddress).reduce((s, n) => s + BigInt(n.amount), 0n);
}
/** MVP single-input spend: smallest unspent note covering amountX. */
export function pickNote(asset: 1 | 2, amountX: bigint, poolAddress?: string): Note | null {
  const cands = unspentNotes(asset, poolAddress)
    .filter((n) => BigInt(n.amount) >= amountX)
    .sort((a, b) => (BigInt(a.amount) < BigInt(b.amount) ? -1 : 1));
  return cands[0] || null;
}
export function markSpent(noteId: string): void {
  const notes = loadNotes();
  const n = notes.find((x) => x.id === noteId);
  if (n) {
    n.status = 'spent';
    saveNotes(notes);
  }
}
export function addNotes(newNotes: (Note | null)[]): void {
  const notes = loadNotes();
  const known = new Set(notes.map((n) => n.commitment));
  for (const n of newNotes) {
    if (n && !known.has(n.commitment)) notes.push(n);
  }
  saveNotes(notes);
}
export function removeNote(noteId: string): void {
  saveNotes(loadNotes().filter((n) => n.id !== noteId));
}

/** Assign leaf indices to local notes by matching commitments. */
export function reconcileNoteIndices(leaves: string[], poolAddress?: string): boolean {
  if (!leaves.length) return false;
  const pool = poolAddress ? normalizePoolAddress(poolAddress) : null;
  const byCommitment = new Map(leaves.map((c, i) => [c, i]));
  const notes = loadNotes();
  let changed = false;
  for (const n of notes) {
    if (pool && normalizePoolAddress(n.poolAddress) !== pool) continue;
    if (n.index == null && byCommitment.has(n.commitment)) {
      n.index = byCommitment.get(n.commitment) as number;
      if (n.status === 'pending') n.status = 'unspent';
      changed = true;
    }
  }
  if (changed) saveNotes(notes);
  return changed;
}

// ---- Merkle tree, depth 20 ------------------------------------------------
const zeros: bigint[] = [0n];
for (let i = 0; i < DEPTH; i++) zeros.push(merkleHash(zeros[i], zeros[i]));
export const MERKLE_ZEROS = zeros;

export class MerkleTree {
  private levels: bigint[][] = Array.from({ length: DEPTH + 1 }, () => []);

  get size(): number {
    return this.levels[0].length;
  }

  appendMany(leaves: (bigint | string)[]): void {
    const batch = leaves.map(BigInt);
    if (this.size === 0 || batch.length > this.size) {
      const all = this.levels[0].concat(batch);
      this.levels = Array.from({ length: DEPTH + 1 }, () => []);
      this.levels[0] = all;
      for (let k = 0; k < DEPTH; k++) {
        const cur = this.levels[k];
        const next = this.levels[k + 1];
        for (let i = 0; i < cur.length; i += 2)
          next.push(merkleHash(cur[i], cur[i + 1] ?? zeros[k]));
      }
    } else {
      for (const leaf of batch) this.append(leaf);
    }
  }

  append(leaf: bigint): void {
    let idx = this.levels[0].length;
    this.levels[0].push(leaf);
    for (let k = 0; k < DEPTH; k++) {
      const parentIdx = idx >> 1;
      const left = this.levels[k][parentIdx * 2] ?? zeros[k];
      const right = this.levels[k][parentIdx * 2 + 1] ?? zeros[k];
      this.levels[k + 1][parentIdx] = merkleHash(left, right);
      idx = parentIdx;
    }
  }

  root(): bigint {
    return this.levels[DEPTH][0] ?? zeros[DEPTH];
  }

  path(index: number): { pathElements: string[]; pathIndices: string[]; root: string } {
    if (index < 0 || index >= this.size) throw new Error('leaf index out of range: ' + index);
    const pathElements: string[] = [];
    const pathIndices: string[] = [];
    let idx = index;
    for (let k = 0; k < DEPTH; k++) {
      const bit = idx & 1;
      pathIndices.push(String(bit));
      pathElements.push((this.levels[k][idx ^ 1] ?? zeros[k]).toString());
      idx >>= 1;
    }
    return { pathElements, pathIndices, root: this.root().toString() };
  }
}

// ---- encrypted backup (PBKDF2-SHA256 + AES-256-GCM) -----------------------
interface BackupPlain {
  app: 'unnamed-privacy-launchpad'; // backup-format identifier — kept verbatim so existing backups/vaults still import
  version: 1;
  exportedAt: string;
  poolAddress: string;
  chainId: number;
  notes: Note[];
  originSalts: Record<string, string>;
  pendingOps: PendingOp[];
  shieldNotes?: ShieldNote[];
  shieldPending?: ShieldPendingOp[];
  creatorSecrets?: Record<string, CreatorSecret>;
}

export interface EncryptedBackupFile {
  app: 'unnamed-privacy-launchpad';
  kind: 'encrypted-note-backup';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  salt: string; // base64
  iv: string; // base64
  ciphertext: string; // base64
}

const PBKDF2_ITERATIONS = 310_000;


async function deriveBackupKey(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackup(
  password: string,
  poolAddress: string,
  chainId: number
): Promise<EncryptedBackupFile> {
  if (!password || password.length < 8)
    throw new Error('Backup password must be at least 8 characters');
  requireUnlocked('exporting a backup');
  await flushVaultPersist();
  const plain: BackupPlain = {
    app: 'unnamed-privacy-launchpad',
    version: 1,
    exportedAt: new Date().toISOString(),
    poolAddress,
    chainId,
    notes: loadNotes(),
    originSalts: loadSalts(),
    pendingOps: loadPendingOps(),
    shieldNotes: loadShieldNotes(),
    shieldPending: loadShieldPending(),
    creatorSecrets: loadCreatorSecrets(),
  };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt, PBKDF2_ITERATIONS);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(JSON.stringify(plain))
  );
  return {
    app: 'unnamed-privacy-launchpad',
    kind: 'encrypted-note-backup',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    salt: b64encode(salt),
    iv: b64encode(iv),
    ciphertext: b64encode(ciphertext),
  };
}

export async function decryptAndImportBackup(
  fileText: string,
  password: string
): Promise<{ added: number; total: number }> {
  requireUnlocked('importing a backup (set up / unlock the note lock first)');
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileText);
  } catch {
    throw new Error('Backup file is not valid JSON');
  }
  const f = parsed as Partial<EncryptedBackupFile>;
  if (
    f.app !== 'unnamed-privacy-launchpad' ||
    f.kind !== 'encrypted-note-backup' ||
    !f.salt ||
    !f.iv ||
    !f.ciphertext
  ) {
    throw new Error(
      'Not an encrypted UNNAMED backup (plaintext backups are refused — re-export with a password)'
    );
  }
  const key = await deriveBackupKey(
    password,
    b64decode(f.salt),
    Number(f.iterations) || PBKDF2_ITERATIONS
  );
  let plainText: string;
  try {
    const buf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64decode(f.iv) as BufferSource },
      key,
      b64decode(f.ciphertext) as BufferSource
    );
    plainText = new TextDecoder().decode(buf);
  } catch {
    throw new Error('Decryption failed — wrong password or corrupted backup file');
  }
  const plain = JSON.parse(plainText) as BackupPlain;
  if (plain.app !== 'unnamed-privacy-launchpad' || !Array.isArray(plain.notes))
    throw new Error('Decrypted backup has an unexpected shape');

  const existing = loadNotes();
  const byCommitment = new Map(existing.map((n) => [n.commitment, n]));
  let added = 0;
  for (const n of plain.notes) {
    if (!n.commitment || !n.ownerSecret || !n.blinding) continue;
    // Recompute the commitment from secrets; drop tampered/corrupt entries.
    n.poolAddress = normalizePoolAddress(n.poolAddress);
    const c = (n.locked ? lockedNoteCommitment : noteCommitment)(
      BigInt(n.asset),
      BigInt(n.amount),
      ownerId(BigInt(n.ownerSecret)),
      BigInt(n.blinding),
      BigInt(n.origin)
    );
    if (c.toString() !== String(n.commitment)) continue;
    if (!byCommitment.has(n.commitment)) {
      byCommitment.set(n.commitment, n);
      added++;
    }
  }
  saveNotes([...byCommitment.values()]);
  saveSalts({ ...loadSalts(), ...(plain.originSalts || {}) });
  const pending = loadPendingOps();
  const pendingIds = new Set(pending.map((p) => p.id));
  for (const op of plain.pendingOps || []) {
    op.poolAddress = normalizePoolAddress(op.poolAddress);
    if (!pendingIds.has(op.id)) pending.push(op);
  }
  savePendingOps(pending);
  if (Array.isArray(plain.shieldNotes)) {
    const cur = loadShieldNotes();
    const known = new Set(cur.map((n) => `${shieldNoteChainId(n)}:${n.commitment}`));
    for (const n of plain.shieldNotes) {
      if (!n.commitment || !n.ownerSecret) continue;
      // Notes exported before X Layer carry no chainId; the backup's
      // own chainId (BSC 56 for every pre-X-Layer export) applies.
      if (n.chainId == null) n.chainId = plain.chainId || 56;
      const k = `${n.chainId}:${n.commitment}`;
      if (!known.has(k)) {
        cur.push(n);
        known.add(k);
      }
    }
    saveShieldNotes(cur);
  }
  if (Array.isArray(plain.shieldPending)) {
    const cur = loadShieldPending();
    const known = new Set(cur.map((o) => o.id));
    for (const op of plain.shieldPending) {
      if (op.chainId == null) op.chainId = plain.chainId || 56;
      if (!known.has(op.id)) cur.push(op);
    }
    saveShieldPending(cur);
  }
  if (plain.creatorSecrets && mem) {
    mem.creatorSecrets = { ...plain.creatorSecrets, ...mem.creatorSecrets };
    schedulePersist();
  }
  await flushVaultPersist();
  return { added, total: byCommitment.size };
}


// ---- TG custody credential import -------------------------------------------
// The TG bot's /export credential is base64(JSON) {kind:'unnamed-credential',
// router, chainId, depositAddress, depositKey, notes:[{token, amount, index,
// secret}]} where secret is the serialized multi-asset note (note-multi.js).
// Importing converts each secret into a ShieldNote in the encrypted vault so
// the website trade panel can withdraw/trade it without the bot. The
// depositKey is NOT stored (website never needs the TG deposit key).
export interface TgCredentialImportResult {
  added: number;
  skipped: number;
  total: number;
  bnbWei: string;
  tokenNotes: number;
  router: string;
  chainId: number | null;
}

export async function importTgCredential(text: string): Promise<TgCredentialImportResult> {
  requireUnlocked('importing a TG credential (set up / unlock the note lock first)');
  const cleaned = (text || '').replace(/\s+/g, '');
  if (!cleaned) throw new Error('凭证是空的，把 bot 发的那一长串完整粘贴进来');
  let payload: any;
  try {
    payload = cleaned.startsWith('{')
      ? JSON.parse(cleaned)
      : JSON.parse(new TextDecoder().decode(b64decode(cleaned)));
  } catch {
    throw new Error('凭证解析失败：复制不完整或混入了别的文字，请只粘贴 bot 发的那一长串');
  }
  if (!payload || payload.kind !== 'unnamed-credential' || !Array.isArray(payload.notes))
    throw new Error('这不是 UNNAMED 的 TG 凭证（在 bot 里发 /export 拿到的那一长串）');
  const router = String(payload.router || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(router)) throw new Error('凭证里没有有效的隐私池地址');
  // The router address is identical on BSC and X Layer — the
  // credential's chainId decides which pool these notes belong to.
  // Old TG credentials (BSC only) may omit it.
  const credChainId = payload.chainId == null ? 56 : Number(payload.chainId);
  if (credChainId !== 56 && credChainId !== 196)
    throw new Error(`凭证是链 ${credChainId} 的，网站目前只支持 BSC（56）和 X Layer（196）隐私池`);
  const cur = loadShieldNotes();
  const known = new Set(cur.map((n) => `${shieldNoteChainId(n)}:${n.commitment}`));
  let added = 0, skipped = 0, tokenNotes = 0;
  let bnbWei = 0n;
  for (const entry of payload.notes) {
    const sec = entry?.secret;
    if (!sec || sec.ownerSecret == null || sec.blinding == null || sec.origin == null) { skipped++; continue; }
    const token = (sec.token ?? entry.token ?? null) as string | null;
    const amount = BigInt(sec.amount ?? entry.amount ?? 0);
    // Recompute the commitment from secrets; drop tampered/corrupt entries.
    const commitment = commitmentOfFields(
      token ? token.toLowerCase() : null, amount,
      BigInt(sec.ownerSecret), BigInt(sec.blinding), BigInt(sec.origin)
    ).toString();
    if (sec.commitment != null && String(sec.commitment) !== commitment) { skipped++; continue; }
    if (known.has(`${credChainId}:${commitment}`)) { skipped++; continue; }
    const index = entry.index ?? sec.index ?? null;
    cur.push({
      id: newId(),
      chainId: credChainId,
      routerAddress: router,
      token: token ? token.toLowerCase() : null,
      amount: amount.toString(),
      ownerSecret: String(sec.ownerSecret),
      blinding: String(sec.blinding),
      originType: sec.originType === 1 ? 1 : 0,
      origin: String(sec.origin),
      originBlinding: sec.originBlinding == null ? null : String(sec.originBlinding),
      originSecret: sec.originSecret == null ? null : String(sec.originSecret),
      originSalt: String(sec.originSalt ?? '0'),
      depositAddress: String(payload.depositAddress || '').toLowerCase(),
      index: index == null ? null : Number(index),
      commitment,
      status: index == null ? 'pending' : 'unspent',
      createdAt: Date.now(),
      source: 'tg-credential',
    });
    known.add(`${credChainId}:${commitment}`);
    added++;
    if (token) tokenNotes++; else bnbWei += amount;
  }
  if (added > 0) saveShieldNotes(cur);
  await flushVaultPersist();
  return {
    added, skipped, total: cur.length, bnbWei: bnbWei.toString(), tokenNotes,
    router, chainId: credChainId,
  };
}
