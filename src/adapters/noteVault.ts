/**
 * Encrypted-at-rest note vault (browser storage).
 *
 * Notes / origin salts / pending ops are NEVER written to localStorage as
 * plaintext. The whole note state is JSON-encrypted with a random 256-bit
 * data key (AES-256-GCM); the data key itself is wrapped by one or more
 * key-encryption keys:
 *   1. Passkey WebAuthn PRF (preferred when the platform supports it) —
 *      PRF output -> HKDF-SHA256 -> AES-256-GCM KEK.
 *   2. Password (fallback, always available) — PBKDF2-SHA256 310k ->
 *      AES-256-GCM KEK (same parameters as the encrypted backup file).
 * Either wrap can unlock; users are nudged to keep both (passkey for daily
 * use, password as recovery if the passkey device is lost).
 *
 * This module is deliberately storage/crypto only: it encrypts an opaque
 * JSON string. State ownership lives in adapters/notes.ts.
 *
 * Honest limits: while unlocked, plaintext notes and the data key live in
 * page memory (any XSS in this origin could read them — encryption at rest
 * protects the stored copy, e.g. a copied browser profile / storage dump,
 * not a compromised page). WebAuthn PRF support varies by browser/device
 * and is only known after a create/get ceremony; every failure path here
 * falls back to the password wrap.
 */

export const VAULT_STORAGE_KEY = 'unnamed.vault.v2';
const PBKDF2_ITERATIONS = 310_000;
const PRF_INFO = 'unnamed-note-vault-kek-v2';

export type VaultWrap =
  | {
      method: 'passkey-prf';
      credentialId: string; // base64url
      prfSalt: string; // base64
      iv: string; // base64
      wrappedKey: string; // base64, AES-GCM(KEK, raw DEK)
    }
  | {
      method: 'password';
      kdf: 'PBKDF2-SHA256';
      iterations: number;
      salt: string; // base64
      iv: string; // base64
      wrappedKey: string; // base64
    };

export interface VaultEnvelope {
  app: 'unnamed-privacy-launchpad'; // backup-format identifier — kept verbatim so existing backups/vaults still import
  kind: 'encrypted-note-vault';
  version: 2;
  wraps: VaultWrap[];
  dataIv: string; // base64, fresh per persist
  ciphertext: string; // base64, AES-256-GCM(DEK, JSON note state)
  updatedAt: string;
}

// ---- base64 helpers ---------------------------------------------------------
export const b64encode = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
export const b64decode = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const b64urlEncode = (buf: ArrayBuffer | Uint8Array): string =>
  b64encode(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64urlDecode = (s: string): Uint8Array =>
  b64decode(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));

const randomBytes = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

export function webCryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle;
}

// ---- envelope storage -------------------------------------------------------
export function readVaultEnvelope(): VaultEnvelope | null {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VaultEnvelope>;
    if (
      parsed.app !== 'unnamed-privacy-launchpad' ||
      parsed.kind !== 'encrypted-note-vault' ||
      !Array.isArray(parsed.wraps) ||
      !parsed.ciphertext ||
      !parsed.dataIv
    )
      return null;
    return parsed as VaultEnvelope;
  } catch {
    return null;
  }
}

function writeVaultEnvelope(env: VaultEnvelope): void {
  localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(env));
}

// ---- key derivation ---------------------------------------------------------
async function importDek(raw: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

async function passwordKek(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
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

async function prfKek(prfOutput: Uint8Array, prfSalt: Uint8Array): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', prfOutput as BufferSource, 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: prfSalt as BufferSource,
      info: new TextEncoder().encode(PRF_INFO),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function wrapDek(kek: CryptoKey, dekRaw: Uint8Array): Promise<{ iv: string; wrappedKey: string }> {
  const iv = randomBytes(12);
  const wrapped = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    kek,
    dekRaw as BufferSource
  );
  return { iv: b64encode(iv), wrappedKey: b64encode(wrapped) };
}

async function unwrapDek(kek: CryptoKey, ivB64: string, wrappedB64: string): Promise<Uint8Array> {
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(ivB64) as BufferSource },
    kek,
    b64decode(wrappedB64) as BufferSource
  );
  return new Uint8Array(raw);
}

// ---- data encryption --------------------------------------------------------
async function encryptState(dek: CryptoKey, stateJson: string): Promise<{ dataIv: string; ciphertext: string }> {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    dek,
    new TextEncoder().encode(stateJson)
  );
  return { dataIv: b64encode(iv), ciphertext: b64encode(ct) };
}

async function decryptState(dek: CryptoKey, env: VaultEnvelope): Promise<string> {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64decode(env.dataIv) as BufferSource },
    dek,
    b64decode(env.ciphertext) as BufferSource
  );
  return new TextDecoder().decode(pt);
}

// ---- WebAuthn PRF -----------------------------------------------------------
interface PrfExtensionResults {
  prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } };
}

export function passkeyPrfMaybeSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    !!navigator.credentials &&
    typeof navigator.credentials.create === 'function' &&
    typeof navigator.credentials.get === 'function'
  );
}

async function prfEval(
  credentialId: Uint8Array | null,
  prfSalt: Uint8Array
): Promise<Uint8Array> {
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      timeout: 60_000,
      userVerification: 'preferred',
      allowCredentials: credentialId
        ? [{ id: credentialId as BufferSource, type: 'public-key' as const }]
        : [],
      extensions: { prf: { eval: { first: prfSalt as BufferSource } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!assertion) throw new Error('Passkey ceremony was cancelled');
  const ext = assertion.getClientExtensionResults() as PrfExtensionResults;
  const first = ext.prf?.results?.first;
  if (!first) throw new Error('This passkey/authenticator does not return a PRF secret');
  return new Uint8Array(first);
}

/**
 * Create a new passkey and obtain its PRF output. Some authenticators only
 * return PRF results on get(), not create(), so fall back to an immediate
 * get() ceremony. Throws when PRF is unsupported — caller offers password.
 */
async function createPasskeyPrf(
  prfSalt: Uint8Array
): Promise<{ credentialId: Uint8Array; prfOutput: Uint8Array }> {
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(32) as BufferSource,
      rp: { name: 'UNNAMED' },
      user: {
        id: randomBytes(16) as BufferSource,
        name: 'unnamed-notes',
        displayName: 'UNNAMED notes',
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      timeout: 60_000,
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      extensions: { prf: { eval: { first: prfSalt as BufferSource } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!credential) throw new Error('Passkey creation was cancelled');
  const credentialId = new Uint8Array(credential.rawId);
  const ext = credential.getClientExtensionResults() as PrfExtensionResults;
  const first = ext.prf?.results?.first;
  if (first) return { credentialId, prfOutput: new Uint8Array(first) };
  if (ext.prf?.enabled === false)
    throw new Error('This authenticator does not support the PRF extension');
  // PRF enabled (or unknown) but no output on create: ask via get().
  const prfOutput = await prfEval(credentialId, prfSalt);
  return { credentialId, prfOutput };
}

// ---- public vault operations ------------------------------------------------
export interface UnlockedVault {
  dekRaw: Uint8Array;
  dek: CryptoKey;
  wraps: VaultWrap[];
  stateJson: string;
}

async function buildWrapWithPassword(password: string, dekRaw: Uint8Array): Promise<VaultWrap> {
  if (!password || password.length < 8)
    throw new Error('Note lock password must be at least 8 characters');
  const salt = randomBytes(16);
  const kek = await passwordKek(password, salt, PBKDF2_ITERATIONS);
  const { iv, wrappedKey } = await wrapDek(kek, dekRaw);
  return {
    method: 'password',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: b64encode(salt),
    iv,
    wrappedKey,
  };
}

async function buildWrapWithNewPasskey(dekRaw: Uint8Array): Promise<VaultWrap> {
  if (!passkeyPrfMaybeSupported())
    throw new Error('Passkey is not available in this browser/environment');
  const prfSalt = randomBytes(32);
  const { credentialId, prfOutput } = await createPasskeyPrf(prfSalt);
  const kek = await prfKek(prfOutput, prfSalt);
  const { iv, wrappedKey } = await wrapDek(kek, dekRaw);
  return {
    method: 'passkey-prf',
    credentialId: b64urlEncode(credentialId),
    prfSalt: b64encode(prfSalt),
    iv,
    wrappedKey,
  };
}

/**
 * Create a fresh vault (new DEK) around `stateJson`. At least one wrap is
 * created; passkey is attempted first when requested, and a recovery
 * password wrap is added when provided. If passkey creation fails and no
 * password was provided, this throws and nothing is stored.
 */
export async function createVault(
  stateJson: string,
  opts: { usePasskey: boolean; password?: string }
): Promise<UnlockedVault> {
  if (!webCryptoAvailable())
    throw new Error('WebCrypto is unavailable (needs https or localhost) — cannot encrypt notes');
  const dekRaw = randomBytes(32);
  const dek = await importDek(dekRaw);
  const wraps: VaultWrap[] = [];
  let passkeyError: Error | null = null;
  if (opts.usePasskey) {
    try {
      wraps.push(await buildWrapWithNewPasskey(dekRaw));
    } catch (e) {
      passkeyError = e as Error;
    }
  }
  if (opts.password) wraps.push(await buildWrapWithPassword(opts.password, dekRaw));
  if (wraps.length === 0)
    throw passkeyError || new Error('No unlock method was set up');
  const { dataIv, ciphertext } = await encryptState(dek, stateJson);
  writeVaultEnvelope({
    app: 'unnamed-privacy-launchpad',
    kind: 'encrypted-note-vault',
    version: 2,
    wraps,
    dataIv,
    ciphertext,
    updatedAt: new Date().toISOString(),
  });
  // Verify the stored copy actually decrypts before the caller deletes any
  // plaintext source (legacy migration depends on this).
  const stored = readVaultEnvelope();
  if (!stored || (await decryptState(dek, stored)) !== stateJson)
    throw new Error('Encrypted vault verification failed — plaintext was kept');
  return { dekRaw, dek, wraps, stateJson };
}

/** Re-encrypt state under the existing DEK/wraps (every note mutation). */
export async function persistVaultState(
  dek: CryptoKey,
  wraps: VaultWrap[],
  stateJson: string
): Promise<void> {
  const { dataIv, ciphertext } = await encryptState(dek, stateJson);
  writeVaultEnvelope({
    app: 'unnamed-privacy-launchpad',
    kind: 'encrypted-note-vault',
    version: 2,
    wraps,
    dataIv,
    ciphertext,
    updatedAt: new Date().toISOString(),
  });
}

async function finishUnlock(env: VaultEnvelope, dekRaw: Uint8Array): Promise<UnlockedVault> {
  const dek = await importDek(dekRaw);
  let stateJson: string;
  try {
    stateJson = await decryptState(dek, env);
  } catch {
    throw new Error('Vault data failed integrity check (corrupted storage?)');
  }
  return { dekRaw, dek, wraps: env.wraps, stateJson };
}

export async function unlockVaultWithPassword(password: string): Promise<UnlockedVault> {
  const env = readVaultEnvelope();
  if (!env) throw new Error('No encrypted note vault in this browser yet');
  const wrap = env.wraps.find((w) => w.method === 'password');
  if (!wrap || wrap.method !== 'password')
    throw new Error('This vault has no password unlock — use the passkey, or restore a backup');
  const kek = await passwordKek(password, b64decode(wrap.salt), wrap.iterations || PBKDF2_ITERATIONS);
  let dekRaw: Uint8Array;
  try {
    dekRaw = await unwrapDek(kek, wrap.iv, wrap.wrappedKey);
  } catch {
    throw new Error('Wrong note lock password');
  }
  return finishUnlock(env, dekRaw);
}

export async function unlockVaultWithPasskey(): Promise<UnlockedVault> {
  const env = readVaultEnvelope();
  if (!env) throw new Error('No encrypted note vault in this browser yet');
  const wrap = env.wraps.find((w) => w.method === 'passkey-prf');
  if (!wrap || wrap.method !== 'passkey-prf')
    throw new Error('This vault has no passkey unlock — use the password');
  if (!passkeyPrfMaybeSupported())
    throw new Error('Passkey is not available in this browser/environment');
  const prfSalt = b64decode(wrap.prfSalt);
  const prfOutput = await prfEval(b64urlDecode(wrap.credentialId), prfSalt);
  const kek = await prfKek(prfOutput, prfSalt);
  let dekRaw: Uint8Array;
  try {
    dekRaw = await unwrapDek(kek, wrap.iv, wrap.wrappedKey);
  } catch {
    throw new Error('Passkey did not unlock this vault (wrong passkey?)');
  }
  return finishUnlock(env, dekRaw);
}

/** Add/replace a wrap on an unlocked vault; returns the new wrap list. */
export async function addVaultWrap(
  dekRaw: Uint8Array,
  currentWraps: VaultWrap[],
  kind: 'passkey' | 'password',
  password?: string
): Promise<VaultWrap[]> {
  const wrap =
    kind === 'passkey'
      ? await buildWrapWithNewPasskey(dekRaw)
      : await buildWrapWithPassword(password || '', dekRaw);
  // One wrap per method: adding again replaces the old credential/password.
  return [...currentWraps.filter((w) => w.method !== wrap.method), wrap];
}
