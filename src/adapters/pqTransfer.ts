/**
 * PQ transfer vault (ML-DSA-65) — BSC mainnet.
 * Deposit BNB credited to an ML-DSA-65 key hash; transferring out
 * requires an ML-DSA-65 signature binding recipient, amount, nonce
 * and expiry. Verification: Hooke precompile 0x71 once activated;
 * until then pure-Solidity software verification (~9.7M gas).
 * Scope: the authorization signature layer is post-quantum. This
 * does NOT make the chain, wallets, or Groth16 proofs quantum-
 * resistant. Deposit/transfer amounts and addresses are public —
 * this is authorization hardening, not privacy. UNAUDITED.
 */
import { BrowserProvider, Contract, formatEther, getBytes, hexlify, keccak256, parseEther } from 'ethers';
import { getProvider } from '@/adapters/chain';
import { getRuntimeConfig, DEFAULT_POOL_CHAIN_ID } from '@/adapters/config';
import type { Eip1193Provider } from '@/types/protocol';

export const PQ_TRANSFER_VAULT_ADDRESS = '0x6539cE9c80fc83AC0fbdE4b18D255C59F68faEC3'; // BSC mainnet, 2026-12-29
export const PQ_TRANSFER_ABI = [
  'function deposit(bytes publicKey) payable',
  'function transferPQ(address recipient, uint256 amount, bytes publicKey, bytes signature, uint256 nonce, uint256 expiry)',
  'function balanceOf(bytes32 keyHash) view returns (uint256)',
  'function nextNonce(bytes32 keyHash) view returns (uint256)',
  'function keyHashOf(bytes publicKey) pure returns (bytes32)',
  'function transferDigest(address recipient, uint256 amount, bytes32 keyHash, uint256 nonce, uint256 expiry) view returns (bytes32)',
  'error Expired()',
  'error ExpiryTooFar()',
  'error BadNonce(uint256 expected)',
  'error PQInvalidSignature()',
  'error InsufficientBalance()',
  'error ZeroRecipient()',
  'error TransferFailed()',
];

const KEY_STORE = 'unnamed-pq-transfer-key-v1';
/** Software ML-DSA verify measured 9,745,819 gas on mainnet. */
export const PQ_TRANSFER_GAS_LIMIT = 12_000_000n;

export interface PqTransferKey { publicKey: string; secretKey: string; keyHash: string }

export function loadPqTransferKey(): PqTransferKey | null {
  try {
    const raw = localStorage.getItem(KEY_STORE);
    if (!raw) return null;
    const k = JSON.parse(raw) as { publicKey: string; secretKey: string };
    if (!k.publicKey || !k.secretKey) return null;
    return { ...k, keyHash: keccak256(k.publicKey) };
  } catch {
    return null;
  }
}

/** Generate a fresh ML-DSA-65 key and store it locally. Caller must
 *  warn: overwriting a key strands any balance under the old key. */
export async function createPqTransferKey(): Promise<PqTransferKey> {
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const { publicKey, secretKey } = ml_dsa65.keygen();
  const k = { publicKey: hexlify(publicKey), secretKey: hexlify(secretKey) };
  localStorage.setItem(KEY_STORE, JSON.stringify(k));
  return { ...k, keyHash: keccak256(k.publicKey) };
}

/** Parse + validate an imported key WITHOUT storing it, so the UI
 *  can confirm overwrite (and check the old key's balance) first.
 *  ML-DSA-65 sizes: publicKey 1952 bytes, secretKey 4032 bytes. */
export function parsePqTransferKey(json: string): PqTransferKey {
  let parsed: { publicKey?: string; secretKey?: string };
  try {
    parsed = JSON.parse(json) as { publicKey?: string; secretKey?: string };
  } catch {
    throw new Error('Invalid key backup');
  }
  if (!parsed.publicKey || !parsed.secretKey) throw new Error('Invalid key backup');
  let pubLen = 0;
  let secLen = 0;
  try {
    pubLen = getBytes(parsed.publicKey).length;
    secLen = getBytes(parsed.secretKey).length;
  } catch {
    throw new Error('Invalid key backup');
  }
  if (pubLen !== 1952) throw new Error('Invalid ML-DSA-65 public key length');
  if (secLen !== 4032) throw new Error('Invalid key backup');
  const k = { publicKey: parsed.publicKey, secretKey: parsed.secretKey };
  return { ...k, keyHash: keccak256(k.publicKey) };
}

export function storePqTransferKey(k: PqTransferKey): PqTransferKey {
  localStorage.setItem(
    KEY_STORE,
    JSON.stringify({ publicKey: k.publicKey, secretKey: k.secretKey })
  );
  return k;
}

export function importPqTransferKey(json: string): PqTransferKey {
  return storePqTransferKey(parsePqTransferKey(json));
}

export function pqTransferKeyBackupJson(k: PqTransferKey): string {
  return JSON.stringify({ type: 'unnamed-pq-transfer-key', version: 1, ...k }, null, 2);
}

function readContract(): Contract {
  const cfg = getRuntimeConfig(DEFAULT_POOL_CHAIN_ID);
  return new Contract(PQ_TRANSFER_VAULT_ADDRESS, PQ_TRANSFER_ABI, getProvider(cfg));
}

export async function pqTransferBalance(keyHash: string): Promise<{ balanceWei: bigint; nonce: bigint }> {
  const c = readContract();
  const [balanceWei, nonce] = await Promise.all([c.balanceOf(keyHash), c.nextNonce(keyHash)]);
  return { balanceWei: BigInt(balanceWei), nonce: BigInt(nonce) };
}

async function walletContract(walletProvider: Eip1193Provider): Promise<Contract> {
  const provider = new BrowserProvider(walletProvider as never);
  const walletChainId = Number((await provider.getNetwork()).chainId);
  if (walletChainId !== 56)
    throw new Error(`Wallet is on chain ${walletChainId}; switch it to BSC (56) first`);
  const signer = await provider.getSigner();
  return new Contract(PQ_TRANSFER_VAULT_ADDRESS, PQ_TRANSFER_ABI, signer);
}

export async function pqTransferDeposit(args: {
  walletProvider: Eip1193Provider;
  key: PqTransferKey;
  amountBnb: string;
}): Promise<{ txHash: string }> {
  const value = parseEther(args.amountBnb.trim());
  if (value <= 0n) throw new Error('Invalid amount');
  const c = await walletContract(args.walletProvider);
  const tx = await c.deposit(args.key.publicKey, { value });
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Deposit reverted on-chain');
  return { txHash: tx.hash as string };
}

/** Sign the transfer digest locally with the ML-DSA key, then submit
 *  with the connected wallet (anyone may submit; authorization comes
 *  from the PQ signature, not msg.sender). */
export async function pqTransferSend(args: {
  walletProvider: Eip1193Provider;
  key: PqTransferKey;
  recipient: string;
  amountBnb: string;
}): Promise<{ txHash: string; gasUsed: bigint }> {
  const amount = parseEther(args.amountBnb.trim());
  if (amount <= 0n) throw new Error('Invalid amount');
  const read = readContract();
  const [balanceWei, nonce] = await Promise.all([
    read.balanceOf(args.key.keyHash),
    read.nextNonce(args.key.keyHash),
  ]);
  if (BigInt(balanceWei) < amount)
    throw new Error(`Insufficient vault balance: ${formatEther(BigInt(balanceWei))} BNB`);
  const expiry = Math.floor(Date.now() / 1000) + 3600;
  const digest: string = await read.transferDigest(
    args.recipient, amount, args.key.keyHash, nonce, expiry
  );
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const sig = ml_dsa65.sign(getBytes(digest), getBytes(args.key.secretKey));
  const c = await walletContract(args.walletProvider);
  const tx = await c.transferPQ(
    args.recipient, amount, args.key.publicKey, hexlify(sig), nonce, expiry,
    { gasLimit: PQ_TRANSFER_GAS_LIMIT }
  );
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Transfer reverted on-chain');
  return { txHash: tx.hash as string, gasUsed: BigInt(receipt.gasUsed) };
}
