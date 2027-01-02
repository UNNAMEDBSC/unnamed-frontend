/** Slippage input validation shared by trade/launch panels.
 *  Bounds: >0% and <=50% (the quote API clamps at 5000 bps; above
 *  that min-out protection is meaningless). Returns bps. */
export const SLIPPAGE_MIN_PCT = 0.01;
export const SLIPPAGE_MAX_PCT = 50;

export function parseSlippageBps(raw: string, locale: 'zh' | 'en'): number {
  const pct = Number(String(raw).trim());
  if (!Number.isFinite(pct) || pct < SLIPPAGE_MIN_PCT || pct > SLIPPAGE_MAX_PCT)
    throw new Error(
      locale === 'zh'
        ? `滑点要在 ${SLIPPAGE_MIN_PCT}%–${SLIPPAGE_MAX_PCT}% 之间，改好再报价。钱没动。`
        : `Slippage must be between ${SLIPPAGE_MIN_PCT}% and ${SLIPPAGE_MAX_PCT}% — fix it and re-quote. No money moved.`
    );
  return Math.round(pct * 100);
}

export function slippageHint(locale: 'zh' | 'en'): string {
  return locale === 'zh'
    ? `滑点范围 ${SLIPPAGE_MIN_PCT}%–${SLIPPAGE_MAX_PCT}%。滑点越大越容易成交、到账下限越低。`
    : `Slippage range ${SLIPPAGE_MIN_PCT}%–${SLIPPAGE_MAX_PCT}%. Higher slippage fills more easily but lowers your minimum received.`;
}
