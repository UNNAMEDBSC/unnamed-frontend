/**
 * PQ launch authorization (ML-DSA-65) for the own privacy curve.
 * Creator signs exact launch params; PQLaunchAuthorizer verifies via
 * Hooke precompile 0x71 and records provenance. Fail-closed until
 * Hooke activates on BSC mainnet (expected mid-to-late Jan 2027):
 * createTokenPQ reverts PQUnavailable before that. PQ authorizes the
 * launch only — it does not make the token/pool quantum-resistant.
 */
import { Contract, getBytes, hexlify, keccak256 } from 'ethers';
import { getProvider } from '@/adapters/chain';
import { getRuntimeConfig, DEFAULT_POOL_CHAIN_ID, type ProtocolRuntimeConfig } from '@/adapters/config';

export const PQ_AUTHORIZER_ADDRESS = '0xce5E19E29082538B7803C72432d24661b7dBbdB2'; // BSC mainnet, 2026-12-27
export const PQ_ABI = [
  'function createTokenPQ(bytes extraData, bytes publicKey, bytes signature, uint256 nonce, uint256 expiry) returns (address)',
  'function launchDigest(bytes extraData, bytes32 keyHash, uint256 nonce, uint256 expiry) view returns (bytes32)',
  'function nextNonce(bytes32 keyHash) view returns (uint256)',
  'function verifyToken(address token) view returns (bool pqLaunched, bytes32 keyHash, address creator, bool official, uint64 launchedAt)',
  'function officialKey(bytes32 keyHash) view returns (bool)',
  'function paused() view returns (bool)',
  'error PQUnavailable()',
  'error PQInvalidSignature()',
];

const KEY_STORE = 'unnamed-pq-launch-key-v1';

export interface PqKey { publicKey: string; secretKey: string; keyHash: string }

/** Load or generate the creator ML-DSA-65 key (local only). */
export async function loadOrCreatePqKey(): Promise<PqKey> {
  const raw = localStorage.getItem(KEY_STORE);
  if (raw) {
    const k = JSON.parse(raw) as { publicKey: string; secretKey: string };
    return { ...k, keyHash: keccak256(k.publicKey) };
  }
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const k = { publicKey: hexlify(publicKey), secretKey: hexlify(secretKey) };
  localStorage.setItem(KEY_STORE, JSON.stringify(k));
  return { ...k, keyHash: keccak256(k.publicKey) };
}

export function pqKeyBackupJson(k: PqKey): string {
  return JSON.stringify({ type: 'unnamed-pq-launch-key', version: 1, ...k }, null, 2);
}

/** Sign digest and submit createTokenPQ with the connected wallet. */
export async function submitPqLaunch(args: {
  signer: unknown;
  extraData: string;
  cfg?: ProtocolRuntimeConfig;
}): Promise<{ txHash: string; keyHash: string }> {
  const cfg = args.cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const key = await loadOrCreatePqKey();
  const read = new Contract(PQ_AUTHORIZER_ADDRESS, PQ_ABI, getProvider(cfg));
  const nonce: bigint = await read.nextNonce(key.keyHash);
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const digest: string = await read.launchDigest(args.extraData, key.keyHash, nonce, expiry);
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const sig = ml_dsa65.sign(getBytes(digest), getBytes(key.secretKey));
  const auth = new Contract(PQ_AUTHORIZER_ADDRESS, PQ_ABI, args.signer as never);
  try {
    await auth.createTokenPQ.staticCall(args.extraData, key.publicKey, hexlify(sig), nonce, expiry);
  } catch (e) {
    const data = (e as { data?: string }).data ?? '';
    // PQUnavailable selector: Hooke not yet active on mainnet
    if (data.startsWith('0x9522bb7b'))
      throw new Error('PQ 发行尚未激活：BSC 主网 Hooke 抗量子预编译预计 2027 年 1 月中下旬上线，激活后自动可用。普通创建不受影响。/ PQ launch not active yet: Hooke precompile expected mid-to-late Jan 2027.');
    throw e;
  }
  const tx = await auth.createTokenPQ(args.extraData, key.publicKey, hexlify(sig), nonce, expiry);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('PQ 创建交易失败');
  return { txHash: tx.hash as string, keyHash: key.keyHash };
}

export interface PqVerifyResult {
  pqLaunched: boolean; keyHash: string; creator: string; official: boolean; launchedAt: number;
}

export async function verifyPqToken(token: string, cfg?: ProtocolRuntimeConfig): Promise<PqVerifyResult> {
  const c = cfg ?? getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  const read = new Contract(PQ_AUTHORIZER_ADDRESS, PQ_ABI, getProvider(c));
  const [pqLaunched, keyHash, creator, official, launchedAt] = await read.verifyToken(token);
  return { pqLaunched, keyHash, creator, official, launchedAt: Number(launchedAt) };
}
