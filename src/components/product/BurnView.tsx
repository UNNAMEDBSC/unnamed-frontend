import React, { useCallback, useEffect, useState } from 'react';
import { Contract, formatUnits } from 'ethers';
import { useI18n } from '@/i18n/useI18n';
import { APP_CONFIG, getRuntimeConfig } from '@/adapters/config';
import { getProvider } from '@/adapters/chain';
import { quoteShieldTrade } from '@/adapters/shieldRouter';
import { fmtPrice } from '@/lib/crypto';
import { plainErrorMessage } from '@/lib/plainError';

/**
 * Public burn dashboard (BSC mainnet, read-only).
 * One number only: total UNN burned = UNN balanceOf the DEAD address,
 * which includes team burns, protocol buyback burns and any other sends.
 * No wallet needed, no simulated or hardcoded figures.
 */
const DEAD_ADDRESS = '0x000000000000000000000000000000000000dEaD';
const TOKEN_ABI = ['function balanceOf(address) view returns (uint256)'] as const;
// Pancake V2 WBNB/USDT pair (token0 = USDT, token1 = WBNB) — same
// live BNB/USD source LaunchView uses. UNN has no Pancake V2 WBNB
// pair (flap launch, multi-hop route), so its BNB price comes from
// the existing best-route quote: sell 1,000,000 UNN, gross BNB out
// (before our 1% fee) divided by 1,000,000.
const WBNB_USDT_PAIR = '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae';
const PAIR_ABI = ['function getReserves() view returns (uint112, uint112, uint32)'] as const;
const QUOTE_UNN = 1_000_000n * 10n ** 18n;

interface BurnStats {
  unnBurned: bigint;
  priceUsd: number | null;
  block: number;
  readAt: number;
}

const fmtUnn = (wei: bigint): string =>
  Number(formatUnits(wei, 18)).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

export const BurnView: React.FC = () => {
  const { t, locale } = useI18n();
  const [stats, setStats] = useState<BurnStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // Always BSC mainnet: UNN lives there, whichever privacy pool
      // chain the header switch is on.
      const cfg = getRuntimeConfig(56);
      const provider = getProvider(cfg);
      const token = new Contract(APP_CONFIG.tokenAddress, TOKEN_ABI as unknown as string[], provider);
      const pair = new Contract(WBNB_USDT_PAIR, PAIR_ABI as unknown as string[], provider);
      const [unnBurned, block, priceUsd] = await Promise.all([
        token.balanceOf(DEAD_ADDRESS) as Promise<bigint>,
        provider.getBlockNumber(),
        (async (): Promise<number | null> => {
          try {
            const [quote, reserves] = await Promise.all([
              quoteShieldTrade({
                token: APP_CONFIG.tokenAddress,
                isBuy: false,
                amountIn: QUOTE_UNN,
                cfg,
              }),
              pair.getReserves() as Promise<[bigint, bigint, bigint]>,
            ]);
            const [usdt, wbnb] = reserves;
            if (quote.grossOut <= 0n || wbnb <= 0n) return null;
            const unnBnb = Number(formatUnits(quote.grossOut, 18)) / 1_000_000;
            const bnbUsd = Number(usdt) / Number(wbnb);
            const usd = unnBnb * bnbUsd;
            return Number.isFinite(usd) && usd > 0 ? usd : null;
          } catch {
            return null; // price only: burn total still shows
          }
        })(),
      ]);
      setStats({ unnBurned, priceUsd, block, readAt: Date.now() });
      setError(null);
    } catch (e) {
      setError(plainErrorMessage(e, locale));
    } finally {
      setLoading(false);
    }
  }, [locale]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  const deadHoldingsUrl = `https://bscscan.com/token/${APP_CONFIG.tokenAddress}?a=${DEAD_ADDRESS}`;

  return (
    <main className="max-w-[1280px] mx-auto w-full px-3 sm:px-4 md:px-6 py-6 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+2rem)] xl:pb-12">
      <div className="border border-line bg-surface p-5 md:p-6 darkroom-crosshairs">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          08 / {t.nav.burn}
        </div>
        <h1 className="mt-2 text-2xl md:text-4xl font-bold tracking-[-0.02em]">{t.burn.title}</h1>
        <p className="mt-2 text-sm md:text-base leading-relaxed text-muted max-w-[760px]">
          {t.burn.mechanism}
        </p>
      </div>

      {error && !stats ? (
        <div className="border-x border-b border-line bg-bg p-5 md:p-7">
          <p className="text-sm md:text-base font-semibold">{t.burn.loadFailed}</p>
          <p className="mt-1.5 text-[12px] font-mono text-muted break-words">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 px-5 py-3 min-h-[48px] text-[12px] font-mono font-semibold tracking-[0.050em] uppercase"
            style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
          >
            {t.burn.retry}
          </button>
        </div>
      ) : (
        <div className="border-x border-b border-line bg-bg">
          <section className="p-5 md:p-8">
            <div className="font-mono text-[12px] font-semibold tracking-[0.070em] uppercase text-muted">
              {t.burn.unnBurnedLabel}
            </div>
            <div className="mt-3 font-mono font-bold tnum leading-none text-[40px] sm:text-5xl md:text-6xl break-words">
              {stats ? fmtUnn(stats.unnBurned) : '—'}
              <span className="ml-2 text-lg md:text-2xl font-semibold">UNN</span>
            </div>
            <a
              href={deadHoldingsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block mt-4 text-[12px] font-mono font-semibold tracking-[0.040em] uppercase underline underline-offset-4"
            >
              {t.burn.verifyToken} ↗
            </a>
          </section>
          <section className="p-5 md:p-8 border-t border-line">
            <div className="font-mono text-[12px] font-semibold tracking-[0.070em] uppercase text-muted">
              {t.burn.burnedValueLabel}
            </div>
            <div className="mt-3 font-mono font-bold tnum leading-none text-[32px] sm:text-4xl md:text-5xl break-words">
              {stats?.priceUsd != null
                ? `$${(Number(formatUnits(stats.unnBurned, 18)) * stats.priceUsd).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
                : '—'}
            </div>
            {stats?.priceUsd != null ? (
              <p className="mt-2 text-[12px] font-mono text-muted">
                {t.burn.priceNote} ${fmtPrice(stats.priceUsd)}
              </p>
            ) : stats ? (
              <p className="mt-2 text-[12px] font-mono text-accent">{t.burn.priceFailed}</p>
            ) : null}
            <p className="mt-2 text-[12px] leading-relaxed text-muted max-w-[760px]">
              {t.burn.priceMethod}
            </p>
          </section>
        </div>
      )}

      <div className="border-x border-b border-line bg-surface px-5 md:px-8 py-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        <span className="text-[12px] font-mono text-muted">
          {loading && !stats
            ? t.burn.loading
            : stats
              ? `${t.burn.readAt} · BSC #${stats.block.toLocaleString()} · ${new Date(stats.readAt).toLocaleTimeString()}`
              : ''}
        </span>
        {error && stats && (
          <span className="text-[12px] font-mono text-accent">{t.burn.stale}</span>
        )}
        <button
          type="button"
          onClick={() => void load()}
          className="text-[12px] font-mono font-semibold tracking-[0.040em] uppercase underline underline-offset-4 min-h-[44px]"
        >
          {t.burn.refresh}
        </button>
      </div>
    </main>
  );
};
