/**
 * Tier-1 privacy hardening for launch redemption (2026-12-22 定版):
 * split the redemption into several unequal tranches and spread them
 * over random delays, so a redemption amount/time does not line up
 * 1:1 with the public subscription amount/time.
 *
 * This only weakens amount/timing correlation. It does not hide the
 * total, the launch time, or any single tranche amount — see
 * 隐私加强两档结合方案-20261222.md. Tier 2 (ZK share redemption with
 * the amount hidden inside the note) is a separate contract/circuit
 * project and is NOT implemented here.
 */
export type RedeemDelayWindow = 'short' | 'standard' | 'long';
export interface RedeemTranche {
  sharesWei: string;
  delaySec: number;
  status: 'pending' | 'done' | 'failed';
}

export interface RedeemSplitOptions {
  /** Default true. False = one tranche for the whole amount. */
  split: boolean;
  /** Default true. False = every tranche due immediately, in order. */
  randomDelay: boolean;
  delayWindow: RedeemDelayWindow;
  /** Injectable for tests; defaults to crypto randomness in [0,1). */
  rand?: () => number;
}

export interface RedeemSplitPlan {
  tranches: RedeemTranche[];
  /** True when the amount is too small to split usefully (see below). */
  tooSmallToSplit: boolean;
  /** Seconds from start until the last tranche is due. */
  totalSpanSec: number;
}

const BNB = 10n ** 18n;
/** User decision 2026-12-23: minimum subscription 0.01 BNB, note
 *  denomination cap 1.0 BNB. The cap applies to redemption tranches
 *  too: no single tranche (the note it mints) exceeds 1.0 BNB of
 *  shares, even when the user turns splitting off. */
export const MIN_SUBSCRIBE_WEI = BNB / 100n; // 0.01 BNB
export const NOTE_CAP_WEI = BNB; // 1.0 BNB
/** Below this, splitting makes tiny distinctive tranches and each one
 *  still costs a proof + relayed transaction, so we keep one tranche
 *  and say so in the UI instead of pretending it helps. */
export const MIN_SPLIT_SHARES_WEI = (9n * BNB) / 100n; // 0.09 BNB of shares
const MAX_TRANCHES = 8;
const MIN_TRANCHES = 3;
/** Aim for tranches around this size before clamping to [3, 8]. */
const TARGET_TRANCHE_WEI = (35n * BNB) / 100n; // 0.35 BNB

/** [firstDelayMin, firstDelayMax, gapMin, gapMax] in seconds. The first
 *  tranche is delayed too: redeeming the second the launch lands (or
 *  the second you click) is itself a timing fingerprint. */
const DELAY_RANGES: Record<RedeemDelayWindow, [number, number, number, number]> = {
  short: [60, 600, 300, 1800], // first 1–10m, then every 5–30m
  standard: [300, 3600, 1800, 21600], // first 5m–1h, then every 30m–6h
  long: [3600, 43200, 21600, 172800], // first 1–12h, then every 6–48h
};

const cryptoRand = (): number => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
};

function trancheCount(sharesWei: bigint): number {
  const bySize = Number((sharesWei + TARGET_TRANCHE_WEI - 1n) / TARGET_TRANCHE_WEI);
  // Never split into tranches averaging under 0.03 BNB.
  const byFloor = Number(sharesWei / ((3n * BNB) / 100n));
  const preferred = Math.max(MIN_TRANCHES, Math.min(MAX_TRANCHES, bySize, Math.max(MIN_TRANCHES, byFloor)));
  // The 1.0 BNB note cap is a floor on tranche count and overrides the
  // preferred maximum of 8 for large positions.
  const byCap = Number((sharesWei + NOTE_CAP_WEI - 1n) / NOTE_CAP_WEI);
  return Math.max(preferred, byCap);
}

/** Enforce the note cap on unequal amounts: cap any tranche over
 *  NOTE_CAP_WEI and redistribute the excess to uncapped tranches
 *  proportionally, wei-exact. Requires amounts.length >=
 *  ceil(total / cap), which trancheCount guarantees. */
function applyNoteCap(amounts: bigint[]): bigint[] {
  const out = [...amounts];
  for (let guard = 0; guard < 64; guard++) {
    let excess = 0n;
    for (let i = 0; i < out.length; i++) {
      if (out[i] > NOTE_CAP_WEI) { excess += out[i] - NOTE_CAP_WEI; out[i] = NOTE_CAP_WEI; }
    }
    if (excess === 0n) return out;
    const open = out.map((a, i) => (a < NOTE_CAP_WEI ? i : -1)).filter((i) => i >= 0);
    if (open.length === 0) return out; // unreachable given trancheCount
    const openSum = open.reduce((a, i) => a + out[i], 0n);
    let given = 0n;
    open.forEach((i, k) => {
      const add = k === open.length - 1
        ? excess - given
        : (excess * out[i]) / (openSum > 0n ? openSum : 1n);
      out[i] += add; given += add;
    });
  }
  return out;
}

export function planRedeemSplit(sharesWei: bigint, opts: RedeemSplitOptions): RedeemSplitPlan {
  const rand = opts.rand ?? cryptoRand;
  const tooSmallToSplit = sharesWei < MIN_SPLIT_SHARES_WEI;
  // Split off still respects the 1.0 BNB note cap: a position over the
  // cap redeems in ceil(total / cap) tranches, never one oversized note.
  const capTranches = sharesWei > NOTE_CAP_WEI
    ? Number((sharesWei + NOTE_CAP_WEI - 1n) / NOTE_CAP_WEI) : 1;
  const n = sharesWei <= 0n ? 1
    : !opts.split || tooSmallToSplit ? capTranches
    : trancheCount(sharesWei);

  // Unequal weights (ratio at most ~3.3:1) so no tranche equals the
  // subscription amount or another tranche by construction. Wei-exact:
  // floors plus the remainder on the largest tranche sum to sharesWei.
  const weights = Array.from({ length: n }, () => 0.6 + rand() * 1.4);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const amounts = weights.map((w) => (sharesWei * BigInt(Math.round((w / weightSum) * 1e9))) / 1000000000n);
  let assigned = amounts.reduce((a, b) => a + b, 0n);
  if (n > 0 && assigned !== sharesWei) {
    const largest = amounts.indexOf(amounts.reduce((a, b) => (b > a ? b : a), 0n));
    amounts[largest] += sharesWei - assigned;
    assigned = sharesWei;
  }
  const capped = applyNoteCap(amounts);
  amounts.splice(0, amounts.length, ...capped);
  // Shuffle execution order so tranche sizes have no monotone pattern.
  for (let i = amounts.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [amounts[i], amounts[j]] = [amounts[j], amounts[i]];
  }

  const [firstMin, firstMax, gapMin, gapMax] = DELAY_RANGES[opts.delayWindow];
  let dueInSec = 0;
  const tranches: RedeemTranche[] = amounts.map((amount, i) => {
    if (opts.randomDelay) {
      const [lo, hi] = i === 0 ? [firstMin, firstMax] : [gapMin, gapMax];
      dueInSec += Math.round(lo + rand() * (hi - lo));
    }
    return { sharesWei: amount.toString(), delaySec: dueInSec, status: 'pending' as const };
  });

  return { tranches, tooSmallToSplit, totalSpanSec: dueInSec };
}

export const fmtDelay = (sec: number, locale: string): string => {
  if (sec <= 0) return locale === 'zh' ? '立即' : 'now';
  const m = Math.round(sec / 60);
  if (m < 60) return locale === 'zh' ? `约 ${m} 分钟后` : `in ~${m}m`;
  const h = sec / 3600;
  if (h < 48) {
    const v = Math.round(h * 10) / 10;
    return locale === 'zh' ? `约 ${v} 小时后` : `in ~${v}h`;
  }
  const d = Math.round((sec / 86400) * 10) / 10;
  return locale === 'zh' ? `约 ${d} 天后` : `in ~${d}d`;
};
