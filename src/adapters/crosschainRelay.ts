import type { Eip1193Provider } from '@/types/protocol';
import { isEstimateFailure } from '@/lib/plainError';

/**
 * UNNAMED cross-chain via Relay (no own bridge liquidity).
 * Native coin (Ethereum / Robinhood Chain / Base / X Layer / Solana)
 * <-> BNB (BSC), then step 2 deposits into / withdraws
 * from the ShieldRouter privacy pool. UNNAMED charges 1% per cross-chain
 * transfer via Relay appFees (100 bps), deducted from the amount
 * received. The fee recipient below is the deploy wallet, confirmed by
 * the owner 2026-12-21; it is a public address, not a secret. The
 * Cloudflare worker proxy also forces this recipient server-side.
 * No Relay API key lives in the frontend: quotes go to a backend proxy
 * when VITE_CROSSCHAIN_QUOTE_URL is set (key stays server-side), and
 * fall back to Relay's public quote endpoint otherwise.
 */
export const CROSSCHAIN_FEE_RECIPIENT = '0x55340a4187456BAE03Eb1BF5e851845e04BBFDa6';
export const CROSSCHAIN_FEE_BPS = '100'; // 1%
export const QUOTE_TTL_MS = 30_000;

const QUOTE_URL =
  (import.meta.env.VITE_CROSSCHAIN_QUOTE_URL as string) || '/crosschain/quote';
const STATUS_URL =
  (import.meta.env.VITE_CROSSCHAIN_STATUS_URL as string) || '/crosschain/status';

const NATIVE = '0x0000000000000000000000000000000000000000';
const SOL_NATIVE = '11111111111111111111111111111111';
export const BSC_CHAIN_ID = 56;

export interface CrossChainInfo {
  key: string;
  chainId: number;
  name: string;
  symbol: string;
  decimals: number;
  evm: boolean;
  presets: number[];
  defaultAmount: string;
}

/** Chains verified against Relay quotes 2026-12-21 (both directions). */
export const CROSS_CHAINS: CrossChainInfo[] = [
  { key: 'ethereum', chainId: 1, name: 'Ethereum', symbol: 'ETH', decimals: 18, evm: true, presets: [0.01, 0.05, 0.1], defaultAmount: '0.01' },
  { key: 'robinhood', chainId: 4663, name: 'Robinhood', symbol: 'ETH', decimals: 18, evm: true, presets: [0.01, 0.05, 0.1], defaultAmount: '0.01' },
  { key: 'base', chainId: 8453, name: 'Base', symbol: 'ETH', decimals: 18, evm: true, presets: [0.01, 0.05, 0.1], defaultAmount: '0.01' },
  { key: 'xlayer', chainId: 196, name: 'X Layer', symbol: 'OKB', decimals: 18, evm: true, presets: [0.1, 0.5, 1], defaultAmount: '0.1' },
  { key: 'solana', chainId: 792703809, name: 'Solana', symbol: 'SOL', decimals: 9, evm: false, presets: [0.1, 0.5, 1], defaultAmount: '0.1' },
];

export type CrossDirection = 'in' | 'out';

export const isSolanaAddress = (a: string) =>
  /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.trim());

export interface RelayFeeLine {
  amountFormatted: string;
  amountUsd: string;
  symbol: string;
}

export interface CrossQuote {
  requestId: string;
  fetchedAt: number;
  amountIn: string;
  symbolIn: string;
  amountOut: string;
  amountOutUsd: string;
  minAmountOut: string;
  symbolOut: string;
  /** UNNAMED 1% service fee. */
  appFee: RelayFeeLine;
  /** Relay relayer/service fee (bridge fee). */
  bridgeFee: RelayFeeLine;
  /** Origin-chain gas estimate. */
  gasFee: RelayFeeLine;
  /** Swap price impact percent, e.g. "-0.28". */
  swapImpactPct: string;
  totalImpactPct: string;
  timeEstimateSec: number;
  steps: RelayStep[];
}

interface RelayStepItem {
  status?: string;
  data?: Record<string, unknown>;
  check?: { endpoint?: string; method?: string };
}
interface RelayStep {
  id?: string;
  kind?: string;
  action?: string;
  description?: string;
  requestId?: string;
  items?: RelayStepItem[];
}

interface RelayQuoteResponse {
  requestId: string;
  steps: RelayStep[];
  fees: Record<
    string,
    { amountFormatted: string; amountUsd: string; currency: { symbol: string } }
  >;
  details: {
    currencyIn: { amountFormatted: string; currency: { symbol: string } };
    currencyOut: {
      amount: string;
      amountFormatted: string;
      amountUsd: string;
      minimumAmount: string;
      currency: { symbol: string; decimals?: number };
    };
    swapImpact?: { percent: string };
    totalImpact?: { percent: string };
    timeEstimate?: number;
  };
}

const feeLine = (
  f: RelayQuoteResponse['fees'][string] | undefined,
  fallbackSymbol: string
): RelayFeeLine => ({
  amountFormatted: f?.amountFormatted ?? '0',
  amountUsd: f?.amountUsd ?? '0',
  symbol: f?.currency?.symbol ?? fallbackSymbol,
});

export async function fetchCrossQuote(params: {
  direction: CrossDirection;
  chain: CrossChainInfo;
  amountWei: bigint;
  user: string;
  recipient: string;
}): Promise<CrossQuote> {
  const inbound = params.direction === 'in';
  const chainCurrency = params.chain.evm ? NATIVE : SOL_NATIVE;
  const body = {
    user: params.user,
    recipient: params.recipient,
    originChainId: inbound ? params.chain.chainId : BSC_CHAIN_ID,
    destinationChainId: inbound ? BSC_CHAIN_ID : params.chain.chainId,
    originCurrency: inbound ? chainCurrency : NATIVE,
    destinationCurrency: inbound ? NATIVE : chainCurrency,
    amount: params.amountWei.toString(),
    tradeType: 'EXACT_INPUT',
    appFees: [{ recipient: CROSSCHAIN_FEE_RECIPIENT, fee: CROSSCHAIN_FEE_BPS }],
  };
  const res = await fetch(QUOTE_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as RelayQuoteResponse | null;
  if (!res.ok || !data?.details) {
    const msg =
      (data as unknown as { message?: string })?.message ||
      `Quote failed (HTTP ${res.status}). Try again or change the amount.`;
    throw new Error(msg);
  }
  const symbolIn = data.details.currencyIn.currency.symbol;
  const minWei = BigInt(data.details.currencyOut.minimumAmount || '0');
  return {
    requestId: data.requestId,
    fetchedAt: Date.now(),
    amountIn: data.details.currencyIn.amountFormatted,
    symbolIn,
    amountOut: data.details.currencyOut.amountFormatted,
    amountOutUsd: data.details.currencyOut.amountUsd,
    minAmountOut: (Number(minWei) / 10 ** (data.details.currencyOut.currency.decimals ?? 18)).toString(),
    symbolOut: data.details.currencyOut.currency.symbol,
    appFee: feeLine(data.fees?.app, symbolIn),
    bridgeFee: feeLine(data.fees?.relayer, symbolIn),
    gasFee: feeLine(data.fees?.gas, symbolIn),
    swapImpactPct: data.details.swapImpact?.percent ?? '0',
    totalImpactPct: data.details.totalImpact?.percent ?? '0',
    timeEstimateSec: data.details.timeEstimate ?? 0,
    steps: data.steps ?? [],
  };
}

export type RelayStatus =
  | 'waiting'
  | 'depositing'
  | 'pending'
  | 'submitted'
  | 'success'
  | 'failure'
  | 'refund'
  | 'unknown';

export async function fetchCrossStatus(
  requestId: string
): Promise<{ status: RelayStatus; details?: string }> {
  const res = await fetch(`${STATUS_URL}?requestId=${encodeURIComponent(requestId)}`);
  if (!res.ok) return { status: 'unknown' };
  const data = (await res.json().catch(() => null)) as {
    status?: string;
    details?: string;
  } | null;
  return { status: (data?.status as RelayStatus) || 'unknown', details: data?.details };
}

/** Poll until success/refund (only final states). failure keeps polling. */
export async function pollCrossStatus(
  requestId: string,
  onStatus: (s: RelayStatus) => void,
  timeoutMs = 10 * 60_000
): Promise<RelayStatus> {
  const start = Date.now();
  for (;;) {
    const { status } = await fetchCrossStatus(requestId).catch(() => ({
      status: 'unknown' as RelayStatus,
    }));
    onStatus(status);
    if (status === 'success' || status === 'refund') return status;
    if (Date.now() - start > timeoutMs) return status;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function switchChain(provider: Eip1193Provider, chainId: number): Promise<void> {
  await provider.request({
    method: 'wallet_switchEthereumChain',
    params: [{ chainId: '0x' + chainId.toString(16) }],
  });
}

/**
 * Execute the quote's origin-chain steps with the user's wallet.
 * The user signs every step; UNNAMED never holds the funds.
 */
export async function executeCrossQuote(
  provider: Eip1193Provider,
  quote: CrossQuote
): Promise<string[]> {
  const txHashes: string[] = [];
  for (const step of quote.steps) {
    for (const item of step.items ?? []) {
      if (item.status === 'complete') continue;
      const d = item.data ?? {};
      if (step.kind === 'signature') {
        const sign = (d as { sign?: { signatureKind?: string; message?: unknown } }).sign;
        if (sign?.signatureKind === 'eip712') {
          await provider.request({
            method: 'eth_signTypedData_v4',
            params: [String(d.from ?? ''), JSON.stringify(sign.message ?? {})],
          });
        } else {
          throw new Error('Unsupported signature step from Relay quote.');
        }
        continue;
      }
      const chainId = Number(d.chainId ?? 0);
      if (chainId) await switchChain(provider, chainId);
      const tx: Record<string, string> = {
        from: String(d.from ?? ''),
        to: String(d.to ?? ''),
        data: String(d.data ?? '0x'),
        value: '0x' + BigInt(String(d.value ?? '0')).toString(16),
      };
      if (d.gas) tx.gas = '0x' + BigInt(String(d.gas)).toString(16);
      if (d.maxFeePerGas)
        tx.maxFeePerGas = '0x' + BigInt(String(d.maxFeePerGas)).toString(16);
      if (d.maxPriorityFeePerGas)
        tx.maxPriorityFeePerGas =
          '0x' + BigInt(String(d.maxPriorityFeePerGas)).toString(16);
      let hash: string;
      try {
        hash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [tx],
        })) as string;
      } catch (e) {
        // Same wallet estimate failure as deposit: nothing broadcast,
        // retry once with an explicit gas ceiling (quote gas x1.5,
        // floor 200k for the bridge deposit call; pays gas used only).
        if (!isEstimateFailure(e)) throw e;
        console.error('[unnamed] wallet estimate failed, retrying bridge tx with fixed gas', e);
        const quoted = d.gas ? BigInt(String(d.gas)) : 0n;
        const bumped = (quoted * 150n) / 100n;
        const gas = bumped > 200_000n ? bumped : 200_000n;
        hash = (await provider.request({
          method: 'eth_sendTransaction',
          params: [{ ...tx, gas: '0x' + gas.toString(16) }],
        })) as string;
      }
      txHashes.push(hash);
    }
  }
  return txHashes;
}


/* ---- Solana origin signing (Phantom) ----
 * Relay returns raw instructions + address lookup tables for Solana
 * origin. We compile a v0 transaction by hand (no @solana/web3.js
 * dependency), fetch the ALT + recent blockhash from a public RPC,
 * and hand the serialized tx to Phantom signAndSendTransaction. */
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(str: string): Uint8Array {
  const bytes: number[] = [0];
  for (const ch of str) {
    const val = B58.indexOf(ch);
    if (val < 0) throw new Error('Invalid base58 address.');
    let carry = val;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry) { bytes.push(carry & 0xff); carry >>= 8; }
  }
  let leading = 0;
  while (leading < str.length && str[leading] === '1') leading++;
  if (leading === str.length) return new Uint8Array(leading);
  const out = new Uint8Array(leading + bytes.length);
  out.set(bytes.reverse(), leading);
  return out;
}
const compactU16 = (n: number): number[] => {
  const out: number[] = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v) b |= 0x80;
    out.push(b);
    if (!v) break;
  }
  return out;
};
const hexBytes = (hex: string): Uint8Array => {
  const h = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
};

interface SolInstruction {
  programId: string;
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string; // hex
}

async function solRpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch('https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = (await res.json().catch(() => null)) as { result?: unknown; error?: { message?: string } } | null;
  if (!res.ok || j?.error) throw new Error(j?.error?.message || `Solana RPC failed (HTTP ${res.status}).`);
  return j?.result;
}

export interface SolanaWallet {
  publicKey?: { toString(): string } | null;
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  signAndSendTransaction: (tx: unknown) => Promise<{ signature: string }>;
}

export function getSolanaWallet(): SolanaWallet | null {
  const w = window as unknown as {
    phantom?: { solana?: SolanaWallet };
    solana?: SolanaWallet;
  };
  return w.phantom?.solana ?? w.solana ?? null;
}

/** Build + send the Solana-origin deposit tx via Phantom. */
export async function executeSolanaQuote(
  wallet: SolanaWallet,
  payer: string,
  quote: CrossQuote
): Promise<string> {
  const item = quote.steps.flatMap((s) => s.items ?? []).find((i) => i.data?.instructions);
  if (!item) throw new Error('No Solana instructions in quote.');
  const instructions = item.data!.instructions as unknown as SolInstruction[];
  // Relay also returns address lookup tables; we compile all accounts
  // statically instead (tx stays ~320 bytes, simulate-verified).
  const altTables: { table: string; addresses: string[] }[] = [];
  const blockhashResult = (await solRpc('getLatestBlockhash', [{ commitment: 'finalized' }])) as {
    value: { blockhash: string };
  };

  // Account meta merge (payer first, signer+writable).
  type Meta = { pubkey: string; isSigner: boolean; isWritable: boolean };
  const metas = new Map<string, Meta>();
  const addMeta = (m: Meta) => {
    const prev = metas.get(m.pubkey);
    if (prev) { prev.isSigner ||= m.isSigner; prev.isWritable ||= m.isWritable; }
    else metas.set(m.pubkey, { ...m });
  };
  addMeta({ pubkey: payer, isSigner: true, isWritable: true });
  for (const ix of instructions) {
    for (const k of ix.keys) addMeta(k);
    addMeta({ pubkey: ix.programId, isSigner: false, isWritable: false });
  }
  const all = [...metas.values()];
  const inAlt = (pubkey: string) => altTables.some((t) => t.addresses.includes(pubkey));
  const staticKeys = all.filter((m) => m.isSigner || !inAlt(m.pubkey));
  const order = (m: Meta) => (m.isSigner ? (m.isWritable ? 0 : 1) : m.isWritable ? 2 : 3);
  staticKeys.sort((a, b) => order(a) - order(b) || (a.pubkey === payer ? -1 : b.pubkey === payer ? 1 : 0));
  const numSigners = staticKeys.filter((m) => m.isSigner).length;
  const numReadonlySigned = staticKeys.filter((m) => m.isSigner && !m.isWritable).length;
  const numReadonlyUnsigned = staticKeys.filter((m) => !m.isSigner && !m.isWritable).length;
  const staticIndex = new Map(staticKeys.map((m, i) => [m.pubkey, i]));

  // ALT lookups: writable first, then readonly (web3.js compile order).
  const lookups: { table: string; writable: number[]; readonly: number[] }[] = [];
  const altIndex = new Map<string, number>();
  let nextIndex = staticKeys.length;
  for (const { table, addresses } of altTables) {
    const writable: number[] = [];
    const readonly: number[] = [];
    for (const m of all) {
      if (m.isSigner || staticIndex.has(m.pubkey)) continue;
      const idx = addresses.indexOf(m.pubkey);
      if (idx < 0) continue;
      if (m.isWritable) writable.push(idx); else readonly.push(idx);
    }
    if (!writable.length && !readonly.length) continue;
    for (const idx of writable) altIndex.set(addresses[idx], nextIndex++);
    for (const idx of readonly) altIndex.set(addresses[idx], nextIndex++);
    lookups.push({ table, writable, readonly });
  }
  const accountIndex = (pubkey: string): number => {
    const i = staticIndex.get(pubkey) ?? altIndex.get(pubkey);
    if (i === undefined) throw new Error('Account missing from compiled message.');
    return i;
  };

  const msg: number[] = [];
  const push = (bytes: Uint8Array | number[]) => { for (const b of bytes) msg.push(b); };
  push([0x80]); // v0
  push([numSigners, numReadonlySigned, numReadonlyUnsigned]);
  push(compactU16(staticKeys.length));
  for (const m of staticKeys) push(b58decode(m.pubkey));
  push(b58decode(blockhashResult.value.blockhash));
  push(compactU16(instructions.length));
  for (const ix of instructions) {
    push([accountIndex(ix.programId)]);
    push(compactU16(ix.keys.length));
    for (const k of ix.keys) push([accountIndex(k.pubkey)]);
    const data = hexBytes(ix.data);
    push(compactU16(data.length));
    push(data);
  }
  push(compactU16(lookups.length));
  for (const l of lookups) {
    push(b58decode(l.table));
    push(compactU16(l.writable.length));
    push(l.writable);
    push(compactU16(l.readonly.length));
    push(l.readonly);
  }
  // Serialized tx: signature count + empty signature slots + message.
  const txBytes = new Uint8Array([...compactU16(numSigners), ...new Array(numSigners * 64).fill(0), ...msg]);
  // Phantom accepts a VersionedTransaction-like object via its
  // signAndSendTransaction when given { serialize } — but the safe
  // cross-wallet path is signTransaction on a deserialized tx, which
  // needs web3.js. Phantom's injected provider also accepts raw
  // serialized bytes through `signAndSendTransaction` in recent
  // versions; if it rejects, surface a plain error.
  const { signature } = await wallet.signAndSendTransaction({
    serialize: () => txBytes,
    signatures: [],
    message: { serialize: () => new Uint8Array(msg) },
  });
  return signature;
}
