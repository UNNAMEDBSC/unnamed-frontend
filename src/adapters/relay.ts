/**
 * Multi-relayer failover client — TypeScript port of the reference
 * implementation in phase1/services/relay-client.js (interface contract:
 * 补齐报告B §1.3–1.4). Keep the two in sync.
 *
 * Contract:
 *   POST {base}/relay/swap     {proof:{a,b,c}, publicSignals[9|7],
 *                               assetOut, minAmountOut, outOwnerId,
 *                               outBlinding, poolAddress}
 *   POST {base}/relay/withdraw {proof, publicSignals[5], recipient,
 *                               amountW, poolAddress}
 *   GET  {base}/health         -> {ok, instanceId, chainId, pool, sender,
 *                                  balanceBnb, queueDepth, ...}
 *   200 -> {txHash, blockNumber, gasUsed, instanceId}
 *   err -> {error, code, retryable, instanceId, txHash?}
 *
 * Failover rules:
 * - Try relayers in configured order (health-probe first: healthy ones
 *   first, configured order preserved within each group).
 * - Deterministic failures (retryable:false — bad proof, stale root,
 *   used nullifier, slippage) stop immediately; another relayer would
 *   get the identical result. Caller rebuilds the proof instead.
 * - Safe-to-retry failures (503 RELAYER_NOT_READY /
 *   SENDER_OR_RPC_UNAVAILABLE — nothing broadcast) fail over at once.
 * - Ambiguous failures (timeout, network drop, 502 SUBMIT_AMBIGUOUS,
 *   unknown 5xx): the tx may already be on chain. Before resubmitting
 *   the same proof elsewhere, poll nullifierCheck(publicSignals[1])
 *   (nullifierHash is index 1 in every circuit here). If used, throw
 *   code ALREADY_SUBMITTED — reconcile via leaves/receipt, do not resend.
 */

export interface RelayAttempt {
  url: string;
  outcome: 'success' | 'deterministic-error' | 'retryable-error' | 'network-error' | 'timeout';
  status?: number;
  code?: string;
  latencyMs: number;
  instanceId?: string | null;
  error?: string;
}

export interface RelaySubmitResult {
  txHash: string;
  blockNumber?: number;
  gasUsed?: string;
  instanceId?: string;
  relayerUrl: string;
  attempts: RelayAttempt[];
}

export interface RelayerHealth {
  url: string;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  body: {
    ok?: boolean;
    instanceId?: string;
    chainId?: number;
    pool?: string;
    factory?: string;
    sender?: string | null;
    balanceBnb?: string | null;
    queueDepth?: number;
    [k: string]: unknown;
  } | null;
  error?: string;
}

export class RelayClientError extends Error {
  code: string;
  status: number | null;
  attempts: RelayAttempt[];
  /** True when the tx definitely did NOT land (safe to discard pending
   *  state and rebuild). False when it may have landed. */
  definite: boolean;
  txHash?: string;
  constructor(
    message: string,
    opts: { code?: string; status?: number | null; attempts?: RelayAttempt[]; txHash?: string } = {}
  ) {
    super(message);
    this.name = 'RelayClientError';
    this.code = opts.code || 'RELAY_FAILED';
    this.status = opts.status ?? null;
    this.attempts = opts.attempts || [];
    this.txHash = opts.txHash;
    this.definite =
      this.code === 'INVALID_REQUEST' ||
      this.code === 'SIMULATION_FAILED' ||
      this.code === 'TX_REVERTED' ||
      (this.attempts.length > 0 &&
        this.attempts.every(
          (a) => a.code === 'RELAYER_NOT_READY' || a.code === 'SENDER_OR_RPC_UNAVAILABLE'
        ));
  }
}

export interface RelayClientOptions {
  relayers: string[];
  healthTimeoutMs?: number;
  submitTimeoutMs?: number;
  probeHealthFirst?: boolean;
  /** async (nullifierHash decimal string) => used on chain? */
  nullifierCheck?: ((hash: string) => Promise<boolean>) | null;
  nullifierPollMs?: number;
  nullifierPollTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Called as each attempt starts/finishes (UI progress). */
  onAttempt?: (attempt: RelayAttempt | { url: string; outcome: 'trying' }) => void;
}

export interface RelayClient {
  relayers: string[];
  health: () => Promise<RelayerHealth[]>;
  submit: (path: string, payload: Record<string, unknown>) => Promise<RelaySubmitResult>;
  submitSwap: (payload: Record<string, unknown>) => Promise<RelaySubmitResult>;
  submitWithdraw: (payload: Record<string, unknown>) => Promise<RelaySubmitResult>;
}

export function createRelayClient(opts: RelayClientOptions): RelayClient {
  const relayers = (opts.relayers || []).map((u) => String(u).replace(/\/+$/, '')).filter(Boolean);
  if (!relayers.length) throw new Error('createRelayClient: relayers[] required');
  const healthTimeoutMs = opts.healthTimeoutMs ?? 2500;
  const submitTimeoutMs = opts.submitTimeoutMs ?? 90000; // relayer waits for receipt
  const probeHealthFirst = opts.probeHealthFirst ?? true;
  const nullifierCheck = opts.nullifierCheck || null;
  const nullifierPollMs = opts.nullifierPollMs ?? 3000;
  const nullifierPollTimeoutMs = opts.nullifierPollTimeoutMs ?? 30000;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!fetchImpl) throw new Error('createRelayClient: no fetch available');

  async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /** Probe every relayer's /health in parallel. Never throws. */
  async function health(): Promise<RelayerHealth[]> {
    return Promise.all(
      relayers.map(async (url) => {
        const t0 = Date.now();
        try {
          const r = await fetchWithTimeout(url + '/health', {}, healthTimeoutMs);
          const body = (await r.json().catch(() => null)) as RelayerHealth['body'];
          return {
            url,
            ok: r.status === 200 && !!(body && body.ok),
            status: r.status,
            latencyMs: Date.now() - t0,
            body,
          };
        } catch (e) {
          const err = e as Error;
          return {
            url,
            ok: false,
            status: null,
            latencyMs: Date.now() - t0,
            body: null,
            error: err.name === 'AbortError' ? 'timeout' : err.message,
          };
        }
      })
    );
  }

  async function orderedRelayers(): Promise<string[]> {
    if (!probeHealthFirst || relayers.length === 1) return relayers.slice();
    const probes = await health();
    const healthy = probes.filter((p) => p.ok).map((p) => p.url);
    const rest = probes.filter((p) => !p.ok).map((p) => p.url);
    return healthy.length ? [...healthy, ...rest] : relayers.slice();
  }

  async function waitNullifierUsed(nullifierHash: string | null): Promise<boolean> {
    if (!nullifierCheck || !nullifierHash) return false;
    const deadline = Date.now() + nullifierPollTimeoutMs;
    for (;;) {
      try {
        if (await nullifierCheck(nullifierHash)) return true;
      } catch {
        /* RPC hiccup: keep polling until deadline */
      }
      if (Date.now() >= deadline) return false;
      await new Promise((r) => setTimeout(r, nullifierPollMs));
    }
  }

  async function submit(
    path: string,
    payload: Record<string, unknown>
  ): Promise<RelaySubmitResult> {
    const attempts: RelayAttempt[] = [];
    const signals = payload?.publicSignals;
    const nullifierHash = Array.isArray(signals) ? String(signals[1]) : null;
    const order = await orderedRelayers();
    let lastError: RelayClientError | null = null;
    for (const url of order) {
      opts.onAttempt?.({ url, outcome: 'trying' });
      const t0 = Date.now();
      let res: Response;
      let body: Record<string, unknown> | null;
      try {
        res = await fetchWithTimeout(
          url + path,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          },
          submitTimeoutMs
        );
        body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      } catch (e) {
        const err = e as Error & { cause?: { code?: string } };
        const outcome = err.name === 'AbortError' ? 'timeout' : 'network-error';
        const attempt: RelayAttempt = {
          url,
          outcome,
          latencyMs: Date.now() - t0,
          error: err.message,
        };
        attempts.push(attempt);
        opts.onAttempt?.(attempt);
        lastError = new RelayClientError(`${outcome} via ${url}: ${err.message}`, {
          code: outcome === 'timeout' ? 'SUBMIT_TIMEOUT' : 'NETWORK_ERROR',
          attempts,
        });
        const causeCode = err.cause?.code;
        const neverReached = causeCode === 'ECONNREFUSED' || causeCode === 'ENOTFOUND';
        if (!neverReached && (await waitNullifierUsed(nullifierHash)))
          throw new RelayClientError(
            'nullifier already used after ambiguous failure — tx likely landed; reconcile via indexer/RPC leaves, do not resubmit',
            { code: 'ALREADY_SUBMITTED', attempts }
          );
        continue;
      }
      const latencyMs = Date.now() - t0;
      if (res.status === 200 && body && typeof body.txHash === 'string') {
        const attempt: RelayAttempt = {
          url,
          outcome: 'success',
          status: 200,
          latencyMs,
          instanceId: (body.instanceId as string) || null,
        };
        attempts.push(attempt);
        opts.onAttempt?.(attempt);
        return {
          txHash: body.txHash,
          blockNumber: body.blockNumber as number | undefined,
          gasUsed: body.gasUsed as string | undefined,
          instanceId: body.instanceId as string | undefined,
          relayerUrl: url,
          attempts,
        };
      }
      const code = (body?.code as string) || 'HTTP_' + res.status;
      // A non-JSON body means a proxy/CDN answered, not the relayer
      // (e.g. Cloudflare error 1003 from the Pages Worker) — that is
      // infra failure on this route, so fail over instead of treating
      // it as a deterministic rejection.
      const retryable =
        body && typeof body.retryable === 'boolean'
          ? body.retryable
          : !body || res.status === 408 || res.status === 429 || res.status >= 500;
      const attempt: RelayAttempt = {
        url,
        outcome: retryable ? 'retryable-error' : 'deterministic-error',
        status: res.status,
        code,
        latencyMs,
        error: body?.error as string | undefined,
      };
      attempts.push(attempt);
      opts.onAttempt?.(attempt);
      lastError = new RelayClientError(`${code} via ${url}: ${(body?.error as string) || res.status}`, {
        code,
        status: res.status,
        attempts,
        txHash: body?.txHash as string | undefined,
      });
      if (!retryable) throw lastError; // identical on every relayer
      const definitelyNotSubmitted =
        !body || code === 'RELAYER_NOT_READY' || code === 'SENDER_OR_RPC_UNAVAILABLE';
      if (!definitelyNotSubmitted && (await waitNullifierUsed(nullifierHash)))
        throw new RelayClientError(
          'nullifier already used after ambiguous failure — tx likely landed; reconcile via indexer/RPC leaves, do not resubmit',
          { code: 'ALREADY_SUBMITTED', attempts }
        );
    }
    throw lastError || new RelayClientError('all relayers failed', { attempts });
  }

  return {
    relayers: relayers.slice(),
    health,
    submit,
    submitSwap: (payload) => submit('/relay/swap', payload),
    submitWithdraw: (payload) => submit('/relay/withdraw', payload),
  };
}
