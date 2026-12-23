import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  fetchLaunchCandles,
  type LaunchCandle,
  type LaunchCoin,
} from '@/adapters/launchCurve';
import type { ProtocolRuntimeConfig } from '@/adapters/config';

const INTERVALS = [
  { sec: 60, zh: '1分', en: '1m' },
  { sec: 300, zh: '5分', en: '5m' },
  { sec: 900, zh: '15分', en: '15m' },
  { sec: 3600, zh: '1时', en: '1h' },
] as const;

/**
 * Coin K-line (market-cap candles) from on-chain CurveBuy/Sell
 * events (+ Pancake swaps after graduation). Empty coin = empty
 * state, never simulated candles. Polls every 20s while mounted.
 */
export const LaunchChart: React.FC<{
  coin: LaunchCoin;
  cfg: ProtocolRuntimeConfig;
  zh: boolean;
  bnbUsd: number | null;
}> = ({ coin, cfg, zh, bnbUsd }) => {
  const [intervalSec, setIntervalSec] = useState<number>(300);
  const [candles, setCandles] = useState<LaunchCandle[] | null>(null);
  const [error, setError] = useState(false);
  const [tick, setTick] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  useEffect(() => {
    let dead = false;
    setCandles(null);
    setError(false);
    const load = async () => {
      try {
        const data = await fetchLaunchCandles({
          token: coin.token,
          pair: coin.pair,
          graduated: coin.graduated,
          intervalSec,
          cfg,
        });
        if (!dead) {
          setCandles(data);
          setError(false);
        }
      } catch {
        if (!dead) setError(true);
      }
    };
    void load();
    const t = setInterval(load, 20_000);
    return () => {
      dead = true;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coin.token, coin.graduated, intervalSec, tick]);

  useEffect(() => {
    if (!boxRef.current || !candles?.length) return;
    const dark = document.documentElement.dataset.theme === 'dark';
    const chart = createChart(boxRef.current, {
      height: 320,
      autoSize: true,
      layout: {
        background: { color: 'transparent' },
        textColor: dark ? '#b8b2a6' : '#5c574d',
        fontFamily: 'monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: dark ? 'rgba(255,255,255,0.06)' : 'rgba(17,17,17,0.08)' },
        horzLines: { color: dark ? 'rgba(255,255,255,0.06)' : 'rgba(17,17,17,0.08)' },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    });
    const scale = bnbUsd ?? 1;
    const series = chart.addCandlestickSeries({
      upColor: '#1a9e54',
      downColor: '#c82e22',
      borderUpColor: '#1a9e54',
      borderDownColor: '#c82e22',
      wickUpColor: '#1a9e54',
      wickDownColor: '#c82e22',
      priceFormat: { type: 'price', precision: bnbUsd ? 0 : 3, minMove: bnbUsd ? 1 : 0.001 },
    });
    series.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open * scale,
        high: c.high * scale,
        low: c.low * scale,
        close: c.close * scale,
      }))
    );
    chart.timeScale().fitContent();
    chartRef.current = chart;
    seriesRef.current = series;
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [candles, bnbUsd]);

  const last = candles?.length ? candles[candles.length - 1] : null;
  const first = candles?.length ? candles[0] : null;
  const changePct =
    last && first && first.open > 0
      ? ((last.close - first.open) / first.open) * 100
      : null;
  const totalVol = candles?.reduce((s, c) => s + c.volumeBnb, 0) ?? 0;
  const totalTrades = candles?.reduce((s, c) => s + c.trades, 0) ?? 0;

  return (
    <div className="mt-4 border border-line bg-bg p-4">
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-sm">{zh ? 'K线 · 市值' : 'Chart · Market cap'}</b>
        <span className="font-mono text-[12px] text-muted">
          {bnbUsd ? 'USD' : 'BNB'}
        </span>
        {last && (
          <span className="text-sm">
            <b>
              {bnbUsd
                ? `$${Math.round(last.close * bnbUsd).toLocaleString()}`
                : `${last.close.toFixed(3)} BNB`}
            </b>
            {changePct !== null && (
              <span
                className="ml-2 font-mono text-[12px]"
                style={{ color: changePct >= 0 ? '#1a9e54' : '#c82e22' }}
              >
                {changePct >= 0 ? '+' : ''}
                {changePct.toFixed(1)}%
              </span>
            )}
            <span className="ml-2 font-mono text-[12px] text-muted">
              {zh ? `成交 ${totalTrades} 笔 · 量 ${totalVol.toFixed(3)} BNB` : `${totalTrades} trades · ${totalVol.toFixed(3)} BNB vol`}
            </span>
          </span>
        )}
        <span className="ml-auto flex gap-1">
          {INTERVALS.map((iv) => (
            <button
              key={iv.sec}
              type="button"
              onClick={() => setIntervalSec(iv.sec)}
              className={`min-h-[36px] px-3 border font-mono text-[12px] font-semibold ${
                intervalSec === iv.sec ? 'border-accent bg-recessed' : 'border-line'
              }`}
            >
              {zh ? iv.zh : iv.en}
            </button>
          ))}
        </span>
      </div>
      {candles === null && !error && (
        <p className="py-10 text-center text-sm text-muted">
          {zh ? '读取链上成交中…' : 'Loading on-chain trades…'}
        </p>
      )}
      {error && (
        <div className="py-10 text-center">
          <p className="text-sm text-muted">
            {zh ? 'K线读取失败（节点繁忙）' : 'Chart failed to load (RPC busy)'}
          </p>
          <button
            type="button"
            onClick={() => setTick((x) => x + 1)}
            className="mt-3 min-h-[40px] px-4 border border-line font-mono text-sm font-semibold"
          >
            {zh ? '重试' : 'Retry'}
          </button>
        </div>
      )}
      {candles !== null && candles.length === 0 && !error && (
        <p className="py-10 text-center text-sm text-muted">
          {zh
            ? '暂无成交，第一笔购入后这里会出现K线。'
            : 'No trades yet — the chart appears after the first buy.'}
        </p>
      )}
      {candles !== null && candles.length > 0 && (
        <div ref={boxRef} className="mt-2 w-full" style={{ height: 320 }} />
      )}
      <p className="mt-2 font-mono text-[11px] text-muted">
        {zh
          ? '数据来自链上成交事件，约20秒刷新。'
          : 'From on-chain trade events, refreshes ~20s.'}{' '}
        <a
          href="https://www.tradingview.com/"
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          Charts by TradingView
        </a>
      </p>
    </div>
  );
};
