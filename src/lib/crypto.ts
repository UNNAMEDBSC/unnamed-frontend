/** Small display helpers. Key material lives in adapters/notes.ts. */

export function shortenHex(hex: string, head = 6, tail = 4): string {
  if (!hex || hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}...${hex.slice(-tail)}`;
}

/** Format a nullable number; null/NaN render as an em dash (never a fake 0). */
export function fmtNum(
  v: number | null | undefined,
  digits = 2,
  opts?: { sign?: boolean }
): string {
  if (v == null || !isFinite(v)) return '—';
  const s = v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return opts?.sign && v > 0 ? '+' + s : s;
}

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';

/**
 * Spot price (BNB per coin) is ~6.25e-9. Never scientific notation in the
 * UI: tiny prices use subscript-zero counting (0.0₈625 = 0.00000000625,
 * the subscript counts the zeros after the decimal point), the format
 * Meme traders already read on DexScreener-style terminals.
 */
export function fmtPrice(v: number | null | undefined): string {
  if (v == null || !isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs >= 0.0001) {
    return v.toLocaleString('en-US', { maximumFractionDigits: 8 });
  }
  const sign = v < 0 ? '-' : '';
  let exponent = Math.floor(Math.log10(abs)); // e.g. 6.25e-9 -> -9
  let mantissa = abs * 10 ** -exponent;
  if (mantissa >= 9.9995) {
    // Rounding to 4 sig digits would carry into the next decade.
    exponent += 1;
    mantissa = abs * 10 ** -exponent;
  }
  const zeros = -exponent - 1; // zeros between '.' and first significant digit
  // 4 significant digits, trailing zeros trimmed: 6.250 -> "625"
  const digits = mantissa.toFixed(3).replace('.', '').replace(/0+$/, '');
  if (zeros >= 4) {
    const sub = String(zeros)
      .split('')
      .map((d) => SUBSCRIPT_DIGITS[Number(d)])
      .join('');
    return `${sign}0.0${sub}${digits}`;
  }
  return `${sign}0.${'0'.repeat(zeros)}${digits}`;
}

export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
