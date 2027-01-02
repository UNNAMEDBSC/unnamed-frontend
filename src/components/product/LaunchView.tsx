import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatEther, formatUnits, parseEther, parseUnits } from 'ethers';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { DEFAULT_POOL_CHAIN_ID, getRuntimeConfig } from '@/adapters/config';
import {
  fetchShieldLeaves,
  quoteShieldTrade,
  reconcileShieldIndices,
  shieldBalances,
  shieldConfig,
  shieldTrade,
} from '@/adapters/shieldRouter';
import {
  CURVE_ADDRESS,
  CURVE_CHANNEL,
  GRADUATION_TIERS_BNB,
  claimCreatorFees,
  createCoin,
  fetchCreatorClaimable,
  fetchCreatorTokens,
  fetchLaunchCoins,
  fetchPublicTokenBalance,
  publicBuyCoin,
  publicSellCoin,
  quoteCurveShield,
  quotePublicTrade,
  type GraduationTierBnb,
  type LaunchCoin,
} from '@/adapters/launchCurve';
import { GhostBtn, PrimaryBtn } from './shared';
import { plainErrorMessage } from '@/lib/plainError';
import { parseSlippageBps, slippageHint } from '@/lib/slippage';
import { LaunchChart } from './LaunchChart';
import { FlapPresaleView } from './FlapPresaleView';
import { DIVIDEND_ASSETS, dividendAssetEnabled } from '@/adapters/dividendAssets';
import { ipfsToGateway, uploadAvatarToIpfs } from '@/adapters/ipfs';
import { PQ_AUTHORIZER_ADDRESS, loadOrCreatePqKey, pqKeyBackupJson, verifyPqToken, type PqVerifyResult } from '@/adapters/pqLaunch';

const inputCls =
  'w-full bg-recessed border border-line px-3 py-3 text-base min-h-[48px] outline-none focus:border-accent';
const labelCls =
  'block text-[12px] font-mono font-semibold tracking-[0.080em] uppercase text-muted mt-4 mb-1.5';
const RED = '#e5484d';

function fmt(amount: bigint, decimals = 18, maxFrac = 6): string {
  const s = formatUnits(amount, decimals);
  const [i, f = ''] = s.split('.');
  const frac = f.slice(0, maxFrac).replace(/0+$/, '');
  return frac ? `${i}.${frac}` : i;
}

/** Grouped display for token quantities: 76,933,031.08 */
function fmtGrouped(amount: bigint, decimals = 18, maxFrac = 2): string {
  const s = fmt(amount, decimals, maxFrac);
  const [i, f] = s.split('.');
  const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return f ? `${grouped}.${f}` : grouped;
}

/** Exact amount -> input string (full precision, no exponent). */
function amountToInput(amount: bigint, decimals = 18): string {
  const s = formatUnits(amount, decimals);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/**
 * Privacy Launch page (top-nav 03), open: create / unnamed buy-sell /
 * public buy-sell / creator claim on the dual-tier (4 / 8 BNB)
 * Privacy Curve. Coin list is read straight from chain
 * (launchedTokens enumeration + curve state), no placeholder data.
 * The Flap Presale tab is wired to the mainnet FlapPrivacyPresale
 * (channel 12) in FlapPresaleView.
 *
 * Creation is wallet-signed: the sending address is visible on-chain
 * and the create form says so before the button. Unnamed trades go
 * through the privacy pool on the forced curve channel; public
 * direct trades carry a red warning plus an acknowledgement tick.
 */
export const LaunchView: React.FC = () => {
  const {
    account,
    walletProvider,
    setWalletModalOpen,
    vaultStatus,
    setVaultGateOpen,
    pushToast,
    relayerUrls,
    shieldDeposit,
  } = useAppStore();
  const { locale } = useI18n();
  const zh = locale === 'zh';
  const cfg = useMemo(() => ({ ...getRuntimeConfig(DEFAULT_POOL_CHAIN_ID), relayerUrls }), [relayerUrls]);
  const sc = useMemo(() => {
    try {
      return shieldConfig(cfg);
    } catch {
      return null;
    }
  }, [cfg]);

  const [tab, setTab] = useState<'curve' | 'flap'>('curve');
  const [section, setSection] = useState<'list' | 'create' | 'holdings' | 'verify' | 'docs'>('list');
  const [pqLaunch, setPqLaunch] = useState(false);
  const [pqKeyHash, setPqKeyHash] = useState('');
  const [verifyAddr, setVerifyAddr] = useState('');
  const [verifyRes, setVerifyRes] = useState<PqVerifyResult | null>(null);
  const [verifyErr, setVerifyErr] = useState('');
  const [coins, setCoins] = useState<LaunchCoin[]>([]);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string>('');
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [balTick, setBalTick] = useState(0);

  // create form; graduation tier 4 / 8 BNB, default 8 (deeper pool)
  const [tier, setTier] = useState<GraduationTierBnb>(8);
  const [cName, setCName] = useState('');
  const [cSymbol, setCSymbol] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cImage, setCImage] = useState('');
  const [cBuyTax, setCBuyTax] = useState(0);
  const [cSellTax, setCSellTax] = useState(0);
  const [cAlloc, setCAlloc] = useState({ div: 40, burn: 20, mkt: 20, liq: 20 });
  const [avatarPreview, setAvatarPreview] = useState('');
  const [avatarBlob, setAvatarBlob] = useState<Blob | null>(null);
  const [avatarCids, setAvatarCids] = useState<{ metadataCid: string; imageCid: string; desc: string } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarErr, setAvatarErr] = useState('');
  const [cDivAsset, setCDivAsset] = useState('BNB');
  const [cMinHold, setCMinHold] = useState('100000');
  const [cMktWallet, setCMktWallet] = useState('');
  // create-form foldable sections: basic + tier open by default
  const [openSec, setOpenSec] = useState({ basic: true, tier: true, tax: false });

  // trade form
  const [mode, setMode] = useState<'unnamed' | 'public'>('unnamed');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [tradeAmt, setTradeAmt] = useState('0.01');
  const [slippage, setSlippage] = useState('5');
  const [quoteOut, setQuoteOut] = useState<bigint | null>(null);
  const [quoteImpact, setQuoteImpact] = useState<number | null>(null);
  const [publicAck, setPublicAck] = useState(false);
  const [depositAmt, setDepositAmt] = useState('0.05');

  // holdings inline sell panel
  const [sellToken, setSellToken] = useState('');
  const [sellAmt, setSellAmt] = useState('');
  const [sellQuote, setSellQuote] = useState<bigint | null>(null);
  const [sellQuoteErr, setSellQuoteErr] = useState('');
  const [quoteErr, setQuoteErr] = useState('');

  const [bnbUsd, setBnbUsd] = useState<number | null>(null);
  const [claimable, setClaimable] = useState<Record<string, bigint>>({});
  const [publicBals, setPublicBals] = useState<Record<string, bigint>>({});

  const coin = coins.find((c) => c.token === selected) ?? coins[0] ?? null;

  const balances = useMemo(
    () => (sc && vaultStatus === 'unlocked' ? shieldBalances(sc.routerAddress, sc.chainId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sc, vaultStatus, balTick]
  );

  const shieldedCoinBal = (token: string): bigint =>
    balances?.tokens.find((t) => t.token.toLowerCase() === token.toLowerCase())?.amount ?? 0n;

  const coinFor = (token: string): LaunchCoin | null =>
    coins.find((c) => c.token.toLowerCase() === token.toLowerCase()) ?? null;

  /** Spot valuation in BNB wei for launch-curve coins; null when the
   *  token is not on the current curve (no honest price to show). */
  const holdingValueBnbWei = (token: string, amount: bigint): bigint | null => {
    const c = coinFor(token);
    if (!c || c.spotPriceX18 <= 0n) return null;
    return (amount * c.spotPriceX18) / 10n ** 18n;
  };

  const valueLine = (token: string, amount: bigint): string => {
    const v = holdingValueBnbWei(token, amount);
    if (v === null) return zh ? '暂无估值（不在当前曲线）' : 'No valuation (not on current curve)';
    const usdPart = bnbUsd
      ? ` · $${(Number(formatEther(v)) * bnbUsd).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
      : '';
    return `≈ ${fmt(v, 18, 6)} BNB${usdPart}`;
  };

  const pctAmount = (holding: bigint, pct: number): bigint =>
    pct >= 100 ? holding : (holding * BigInt(pct)) / 100n;

  const amountIn = (): bigint =>
    side === 'buy' ? parseEther(tradeAmt || '0') : parseUnits(tradeAmt || '0', 18);

  /** Quote for the list trade panel; returns net out + channel label. */
  const fetchTradeQuote = async (amt: bigint): Promise<{ netOut: bigint; label: string; impact: number | null }> => {
    if (!coin) throw new Error('no coin');
    const slipBps = parseSlippageBps(slippage, locale);
    if (mode === 'unnamed' && !coin.graduated) {
      const q = await quoteCurveShield({ token: coin.token, isBuy: side === 'buy', amountIn: amt, cfg });
      return { netOut: q.netOut, label: q.channelLabel, impact: null };
    }
    if (mode === 'unnamed') {
      const q = await quoteShieldTrade({
        token: coin.token, isBuy: side === 'buy', amountIn: amt, slippageBps: slipBps, cfg, withImpact: true,
      });
      return { netOut: q.netOut, label: q.channelLabel, impact: q.priceImpactPct ?? null };
    }
    const out = await quotePublicTrade({
      token: coin.token, isBuy: side === 'buy', amountIn: amt, graduated: coin.graduated, cfg,
    });
    return { netOut: out, label: zh ? '公开报价' : 'Public quote', impact: null };
  };

  /** Unnamed sell quote for any held token: curve channel while the
   *  coin is pre-graduation, generic privacy-pool routing otherwise. */
  const fetchHoldingsSellQuote = async (token: string, amt: bigint): Promise<bigint> => {
    const c = coinFor(token);
    const slipBps = parseSlippageBps(slippage, locale);
    const q = c && !c.graduated
      ? await quoteCurveShield({ token, isBuy: false, amountIn: amt, cfg })
      : await quoteShieldTrade({ token, isBuy: false, amountIn: amt, slippageBps: slipBps, cfg });
    return q.netOut;
  };

  const refreshCoins = useCallback(async () => {
    setLoading(true);
    try {
      const list = await fetchLaunchCoins(cfg);
      setCoins(list);
      setListError('');
      if (list.length && !selected) setSelected(list[0].token);
    } catch {
      // Human message, never raw RPC errors; keep any coins already
      // loaded so the buy entry stays usable.
      setListError(
        zh
          ? '币列表读取失败（链上节点繁忙），已加载的币仍可购入。点重试再读一次。'
          : 'Coin list failed to load (RPC busy). Loaded coins stay tradable — tap retry.'
      );
    } finally {
      setLoading(false);
    }
  }, [cfg, selected, zh]);

  const refreshBalances = useCallback(async () => {
    try {
      const leaves = await fetchShieldLeaves(cfg);
      reconcileShieldIndices(leaves, cfg.chainId, sc?.routerAddress);
    } catch {
      /* keep local view */
    }
    setBalTick((x) => x + 1);
  }, [cfg]);


  // Live BNB/USD from the Pancake V2 WBNB/USDT pair reserves
  // (token0 = USDT, token1 = WBNB). No price -> USD figures are
  // simply not shown; never a made-up rate.
  useEffect(() => {
    let dead = false;
    const load = async () => {
      try {
        const r = await fetch('https://bsc-dataseed.binance.org', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0', id: 1, method: 'eth_call',
            params: [{ to: '0x16b9a82891338f9ba80e2d6970fdda79d1eb0dae', data: '0x0902f1ac' }, 'latest'],
          }),
        });
        const j = (await r.json()) as { result?: string };
        if (!j.result || j.result.length < 130) return;
        const usdt = BigInt('0x' + j.result.slice(2, 66));
        const wbnb = BigInt('0x' + j.result.slice(66, 130));
        if (wbnb > 0n && !dead) setBnbUsd(Number(usdt) / Number(wbnb));
      } catch { /* keep previous / none */ }
    };
    void load();
    const t = setInterval(load, 60000);
    return () => { dead = true; clearInterval(t); };
  }, []);

  useEffect(() => {
    void refreshCoins();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (vaultStatus === 'unlocked') void refreshBalances();
  }, [vaultStatus, refreshBalances]);
  // Auto-quote the trade panel (debounced) so 预估到账 is always
  // visible without tapping 报价 first. Failures show a plain reason.
  useEffect(() => {
    setQuoteOut(null);
    setQuoteErr('');
    if (!coin || section !== 'list') return;
    let amt: bigint;
    try {
      amt = amountIn();
    } catch {
      return;
    }
    if (amt <= 0n) return;
    let dead = false;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const q = await fetchTradeQuote(amt);
          if (!dead) { setQuoteOut(q.netOut); setQuoteImpact(q.impact); }
        } catch (e) {
          if (!dead) setQuoteErr(plainErrorMessage(e, locale, 'quote'));
        }
      })();
    }, 700);
    return () => {
      dead = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, mode, side, tradeAmt, section, coins]);

  // Auto-quote the holdings inline sell panel the same way.
  useEffect(() => {
    setSellQuote(null);
    setSellQuoteErr('');
    if (!sellToken || section !== 'holdings') return;
    let amt: bigint;
    try {
      amt = parseUnits(sellAmt || '0', 18);
    } catch {
      return;
    }
    if (amt <= 0n) return;
    let dead = false;
    const t = setTimeout(() => {
      void (async () => {
        try {
          const out = await fetchHoldingsSellQuote(sellToken, amt);
          if (!dead) setSellQuote(out);
        } catch (e) {
          if (!dead) setSellQuoteErr(plainErrorMessage(e, locale, 'quote'));
        }
      })();
    }, 700);
    return () => {
      dead = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sellToken, sellAmt, section, coins]);

  // creator claimable + public balances for holdings section
  useEffect(() => {
    if (!account) return;
    let cancelled = false;
    (async () => {
      try {
        const mine = await fetchCreatorTokens(account.publicAddress, cfg);
        const entries: Record<string, bigint> = {};
        for (const t of mine) {
          const c = await fetchCreatorClaimable(t, cfg);
          entries[t] = c.baseAmount + c.rebateBnbAmount;
        }
        if (!cancelled) setClaimable(entries);
      } catch {
        /* RPC hiccup: keep previous */
      }
      try {
        const entries: Record<string, bigint> = {};
        for (const c of coins) {
          entries[c.token] = await fetchPublicTokenBalance(c.token, account.publicAddress, cfg);
        }
        if (!cancelled) setPublicBals(entries);
      } catch {
        /* keep previous */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [account, cfg, coins, balTick]);

  const requireReady = (): boolean => {
    if (!account || !walletProvider) {
      setWalletModalOpen(true);
      return false;
    }
    if (vaultStatus !== 'unlocked') {
      setVaultGateOpen(true);
      return false;
    }
    return true;
  };

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setProgress('');
    try {
      const detail = await fn();
      pushToast('success', zh ? '完成' : 'Done', detail);
      await refreshCoins();
      await refreshBalances();
    } catch (e) {
      pushToast('error', zh ? '失败' : 'Failed', plainErrorMessage(e, locale));
    } finally {
      setBusy('');
      setProgress('');
    }
  };


  // Avatar, same as flap: pick/drag -> center-crop square -> 256px
  // JPEG (PNG fallback, never forced WebP) -> image + metadata JSON
  // pinned on IPFS via flap's public upload API; only CIDs go
  // on-chain (imageURI/metadataURI = ipfs://<CID>). Uploaded on
  // pick for feedback and re-uploaded at create if the description
  // changed since. The link input stays as a fallback.
  const onAvatarFile = async (file: File | undefined) => {
    if (!file) return;
    setAvatarErr('');
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      setAvatarErr(zh ? '只支持 JPG / PNG / WebP / GIF 图片' : 'Only JPG / PNG / WebP / GIF images');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setAvatarErr(zh ? '图片太大，换一张 8MB 以内的' : 'Image too large — keep it under 8MB');
      return;
    }
    setAvatarBusy(true);
    try {
      const bmp = await createImageBitmap(file).catch(() => null);
      const img = bmp ?? (await new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = URL.createObjectURL(file);
      }));
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img as CanvasImageSource, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85))
        ?? await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (!blob) throw new Error('encode');
      setAvatarPreview(URL.createObjectURL(blob));
      setAvatarBlob(blob);
      const desc = cDesc.trim();
      const cids = await uploadAvatarToIpfs(blob, desc, account?.publicAddress || '');
      setAvatarCids({ ...cids, desc });
      setCImage(`ipfs://${cids.imageCid}`);
    } catch {
      setAvatarErr(
        zh
          ? '头像上传 IPFS 没成功，可以重试，或在下面直接填头像链接。'
          : 'Avatar IPFS upload failed — retry, or paste an avatar URL below.'
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  const onCreate = () =>
    requireReady() &&
    run('create', async () => {
      if (!cName.trim() || !cSymbol.trim())
        throw new Error(zh ? '先填币名和符号' : 'Fill in name and symbol first');
      let image = cImage.trim();
      let metadataURI = '';
      if (avatarBlob) {
        // final description/creator go into the pinned metadata
        const desc = cDesc.trim();
        const cids =
          avatarCids && avatarCids.desc === desc
            ? avatarCids
            : await uploadAvatarToIpfs(avatarBlob, desc, account!.publicAddress);
        image = `ipfs://${cids.imageCid}`;
        metadataURI = `ipfs://${cids.metadataCid}`;
      }
      if (image && !/^(https?:\/\/|ipfs:\/\/)/i.test(image))
        throw new Error(
          zh ? '头像链接要以 https:// 或 ipfs:// 开头' : 'Avatar URL must start with https:// or ipfs://'
        );
      const buyTaxBps = Math.round(cBuyTax * 100);
      const sellTaxBps = Math.round(cSellTax * 100);
      const taxed = buyTaxBps > 0 || sellTaxBps > 0;
      const alloc = taxed
        ? {
            allocDividendBps: Math.round(cAlloc.div * 100),
            allocBuybackBps: Math.round(cAlloc.burn * 100),
            allocMarketingBps: Math.round(cAlloc.mkt * 100),
            allocLiquidityBps: Math.round(cAlloc.liq * 100),
          }
        : {
            allocDividendBps: 0,
            allocBuybackBps: 0,
            allocMarketingBps: 0,
            allocLiquidityBps: 0,
          };
      const sum =
        alloc.allocDividendBps + alloc.allocBuybackBps +
        alloc.allocMarketingBps + alloc.allocLiquidityBps;
      if (taxed && sum !== 10000)
        throw new Error(zh ? '四分配必须凑满 100%' : 'Allocations must sum to 100%');
      if (buyTaxBps > 1000 || sellTaxBps > 1000)
        throw new Error(zh ? '买税/卖税各最高 10%' : 'Tax cap is 10% each');
      const res = await createCoin({
        walletProvider: walletProvider!,
        account: account!.publicAddress,
        cfg,
        pq: pqLaunch,
        params: {
          graduationTierBnb: tier,
          name: cName.trim(),
          symbol: cSymbol.trim(),
          description: cDesc.trim(),
          imageURI: image,
          metadataURI,
          buyTaxBps,
          sellTaxBps,
          ...alloc,
          dividendAsset: DIVIDEND_ASSETS.find((a) => a.symbol === cDivAsset)?.address ?? '0x0000000000000000000000000000000000000000',
          dividendMinHold: taxed ? parseUnits(cMinHold || '0', 18) : 0n,
          marketingWallet: cMktWallet.trim(),
        },
      });
      setSelected(res.token);
      setSection('list');
      return `${res.token.slice(0, 10)}… · ${res.txHash.slice(0, 10)}…`;
    });

  const onQuote = () =>
    coin &&
    run('quote', async () => {
      const q = await fetchTradeQuote(amountIn());
      setQuoteOut(q.netOut);
      setQuoteErr('');
      return q.label;
    });

  const onTrade = () =>
    coin &&
    requireReady() &&
    run('trade', async () => {
      const slipBps = parseSlippageBps(slippage, locale);
      const amt = amountIn();
      if (amt <= 0n) throw new Error(zh ? '先填金额' : 'Enter an amount first');
      if (mode === 'public') {
        if (!publicAck)
          throw new Error(
            zh ? '先勾选公开直买/直卖确认' : 'Tick the public-trade acknowledgement first'
          );
        if (side === 'sell' && amt > (publicBals[coin.token] ?? 0n))
          throw new Error(
            zh ? '卖出数量超过公开钱包持仓' : 'Sell amount exceeds your public wallet balance'
          );
        const quoted = await quotePublicTrade({
          token: coin.token, isBuy: side === 'buy', amountIn: amt,
          graduated: coin.graduated, cfg,
        });
        const minOut = (quoted * BigInt(10000 - slipBps)) / 10000n;
        const res =
          side === 'buy'
            ? await publicBuyCoin({
                walletProvider: walletProvider!, account: account!.publicAddress,
                token: coin.token, amountBnbWei: amt, minOut,
                graduated: coin.graduated,
              })
            : await publicSellCoin({
                walletProvider: walletProvider!, account: account!.publicAddress,
                token: coin.token, amountIn: amt, minOut,
                graduated: coin.graduated, onProgress: setProgress,
              });
        return `${res.txHash.slice(0, 10)}…`;
      }
      // unnamed via privacy pool; pre-graduation forced onto the curve
      // channel so the quote can never reroute to Pancake/flap.
      if (side === 'buy' && balances && amt > balances.bnbWei)
        throw new Error(
          zh ? '隐私 BNB 不够，先在下面存款' : 'Not enough Shielded BNB — deposit below first'
        );
      if (side === 'sell' && amt > shieldedCoinBal(coin.token))
        throw new Error(zh ? '卖出数量超过无名持仓' : 'Sell amount exceeds your unnamed position');
      const quote = coin.graduated
        ? await quoteShieldTrade({
            token: coin.token, isBuy: side === 'buy', amountIn: amt,
            slippageBps: slipBps, cfg,
          })
        : await quoteCurveShield({
            token: coin.token, isBuy: side === 'buy', amountIn: amt, cfg,
          });
      setQuoteOut(quote.netOut);
      const res = await shieldTrade({
        token: coin.token,
        tokenSymbol: coin.symbol,
        tokenDecimals: 18,
        isBuy: side === 'buy',
        amountIn: amt,
        quote,
        slippageBps: slipBps,
        selfSubmitProvider: null,
        cfg,
        onProgress: setProgress,
        requote: coin.graduated
          ? undefined
          : (amount) =>
              quoteCurveShield({ token: coin.token, isBuy: side === 'buy', amountIn: amount, cfg }),
      });
      const out =
        side === 'buy'
          ? `+${fmt(res.amountY, 18, 2)} ${coin.symbol}`
          : `+${fmt(res.amountY, 18)} ${zh ? '隐私 BNB' : 'Shielded BNB'}`;
      return `${out} · ${res.txHash.slice(0, 10)}…`;
    });

  const onDeposit = () =>
    requireReady() &&
    run('deposit', async () => {
      const res = await shieldDeposit(depositAmt);
      return `+${depositAmt} ${zh ? '隐私 BNB' : 'Shielded BNB'} · ${res.txHash.slice(0, 10)}…`;
    });

  const onClaim = (token: string) =>
    requireReady() &&
    run('claim', async () => {
      const res = await claimCreatorFees({ walletProvider: walletProvider!, token });
      return res.txHash.slice(0, 10) + '…';
    });

  const onHoldingsSell = (token: string, symbol: string, decimals: number, holding: bigint) =>
    requireReady() &&
    run('holdingsSell', async () => {
      const amt = parseUnits(sellAmt || '0', decimals);
      if (amt <= 0n) throw new Error(zh ? '先选卖出数量' : 'Pick a sell amount first');
      if (amt > holding)
        throw new Error(zh ? '卖出数量超过无名持仓' : 'Sell amount exceeds your unnamed position');
      const slipBps = parseSlippageBps(slippage, locale);
      const c = coinFor(token);
      const quote = c && !c.graduated
        ? await quoteCurveShield({ token, isBuy: false, amountIn: amt, cfg })
        : await quoteShieldTrade({ token, isBuy: false, amountIn: amt, slippageBps: slipBps, cfg });
      setSellQuote(quote.netOut);
      const res = await shieldTrade({
        token,
        tokenSymbol: symbol,
        tokenDecimals: decimals,
        isBuy: false,
        amountIn: amt,
        quote,
        slippageBps: slipBps,
        selfSubmitProvider: null,
        cfg,
        onProgress: setProgress,
        requote: c && !c.graduated
          ? (amount) => quoteCurveShield({ token, isBuy: false, amountIn: amount, cfg })
          : undefined,
      });
      setSellAmt('');
      return `+${fmt(res.amountY, 18)} ${zh ? '隐私 BNB' : 'Shielded BNB'} · ${res.txHash.slice(0, 10)}…`;
    });

  const tabBtn = (active: boolean) =>
    `px-4 py-2 font-mono text-sm font-semibold border border-line ${
      active ? 'bg-[var(--bg-inverse)] text-[var(--text-inverse)]' : 'text-muted'
    }`;
  const secBtn = (active: boolean) =>
    `px-3 py-1.5 font-mono text-[13px] font-semibold border border-line ${
      active ? 'text-accent border-accent' : 'text-muted'
    }`;


  const allocSum = cAlloc.div + cAlloc.burn + cAlloc.mkt + cAlloc.liq;
  const foldHead = (key: 'basic' | 'tier' | 'tax', title: string, summary: string) => (
    <button
      type="button"
      aria-expanded={openSec[key]}
      onClick={() => setOpenSec({ ...openSec, [key]: !openSec[key] })}
      className="mt-4 flex w-full min-h-[48px] items-center justify-between gap-3 border border-line bg-recessed px-3 py-2.5 text-left"
    >
      <span className="text-sm font-semibold">{title}</span>
      <span className="flex items-center gap-2 text-[13px] text-muted">
        <span>{summary}</span>
        <span aria-hidden>{openSec[key] ? '▾' : '▸'}</span>
      </span>
    </button>
  );
  const sliderRow = (
    label: string, value: number, min: number, max: number, step: number,
    onChange: (v: number) => void, suffix = '%'
  ) => (
    <div>
      <label className={labelCls}>
        {label} · <span className="text-accent">{value}{suffix}</span>
      </label>
      <input
        type="range" min={min} max={max} step={step} value={value}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full min-h-[48px] accent-[var(--accent,#c82e22)] cursor-pointer"
      />
      <div className="flex justify-between font-mono text-[12px] text-muted -mt-1">
        <span>{min}{suffix}</span><span>{max}{suffix}</span>
      </div>
    </div>
  );

  const tradeSellHolding: bigint = coin
    ? mode === 'unnamed'
      ? shieldedCoinBal(coin.token)
      : publicBals[coin.token] ?? 0n
    : 0n;
  let tradeSellAmtWei = 0n;
  try {
    tradeSellAmtWei = side === 'sell' ? parseUnits(tradeAmt || '0', 18) : 0n;
  } catch {
    tradeSellAmtWei = 0n;
  }

  const tierLabel = (c: LaunchCoin): string =>
    `${fmt(c.target, 18, 2)} BNB ${zh ? '档' : 'tier'}`;


  const TIER_META: Record<number, { openBnb: number; gradBnb: number; virtualBnb: number }> = {
    4: { openBnb: 1.3865, gradBnb: 20, virtualBnb: 1.535 },
    8: { openBnb: 2.773, gradBnb: 40, virtualBnb: 3.07 },
  };
  const usd = (bnb: number): string =>
    bnbUsd ? '$' + Math.round(bnb * bnbUsd).toLocaleString('en-US') : '';
  const mcapLine = (bnb: number): string =>
    bnbUsd ? `${usd(bnb)} · ${bnb} BNB` : `${bnb} BNB`;

  const feeRows: Array<[string, string]> = zh
    ? [
        ['内盘总费率', '1%'],
        ['创建者', '0.3%'],
        ['协议', '0.7%（运营 0.3 / 中继 0.1 / 回购销毁 UNN 0.3）'],
        ['创建 / 存款 / 提现', '免费'],
        ['毕业档位', '创建时任选 4 / 8 BNB（默认 8）：开盘市值约 1.3865 / 2.773 BNB，毕业市值 20 / 40 BNB，两档费率相同'],
        ['毕业后', '走隐私池买卖协议 1%，税币再加自设税'],
      ]
    : [
        ['Curve total', '1%'],
        ['Creator', '0.3%'],
        ['Protocol', '0.7% (operations 0.3 / relayer 0.1 / UNN buyback-burn 0.3)'],
        ['Create / deposit / withdraw', 'Free'],
        ['Graduation tier', '4 / 8 BNB chosen at creation (8 by default): opening mkt cap ≈1.3865 / 2.773 BNB, graduation 20 / 40 BNB, same fees either way'],
        ['After graduation', '1% protocol via the privacy pool, plus token tax if set'],
      ];
  const mech: string[] = zh
    ? [
        '总量 10 亿，80% 内盘曲线销售，20% 预留毕业加池、LP 锁死。',
        '毕业门槛创建时任选 4 BNB 或 8 BNB（默认 8 BNB，定死不可改），募集满所选档位毕业进 Pancake 池；超额购入同笔转外盘继续买。',
        '4 BNB 档：开盘市值约 1.3865 BNB、毕业市值 20 BNB（虚拟储备 1.535 BNB）；8 BNB 档：开盘市值约 2.773 BNB、毕业市值 40 BNB（虚拟储备 3.07 BNB）。美元市值按实时 BNB 价换算显示，两档等比例缩放。',
        '买税/卖税各 0–10% 创建时定死；分红/回购销毁/营销/加流动性四分配凑满 100%。',
        '价格、储备、单笔金额与创建发送地址公开；谁购入、谁持有不公开。无名购入走隐私池，持仓无名。',
        '公开直买/直卖是例外：币进自己钱包，地址与成交公开，页面红字警告并需勾选确认。',
        '创建者费 0.3% 认准创建时绑定的地址，连接钱包在「我的持仓」领取，BNB 直付。领取会在链上暴露该地址与币的关联，不想暴露可以不领。',
      ]
    : [
        '1B supply: 80% sold on the curve, 20% reserved for the graduation pool, LP locked.',
        'Graduation threshold chosen at creation — 4 BNB or 8 BNB (8 BNB by default, fixed once created); at the chosen tier it graduates into a Pancake pool, and overshoot continues on the outer pool in the same trade.',
        '4 BNB tier: opening market cap ≈1.3865 BNB, graduation market cap 20 BNB (virtual reserve 1.535 BNB). 8 BNB tier: opening ≈2.773 BNB, graduation 40 BNB (virtual reserve 3.07 BNB). USD market caps convert at the live BNB price; both tiers scale proportionally.',
        'Buy/sell tax 0-10% each, fixed at creation; dividends / buyback-burn / marketing / liquidity split sums to 100%.',
        'Price, reserves, trade size and the creation sender are public; who bought or holds is not. Unnamed buys go through the privacy pool — positions stay unnamed.',
        'Public direct buy/sell is the exception: tokens land in your wallet and the trade is public. The page warns in red and asks for an explicit tick.',
        'The 0.3% creator fee accrues to the address bound at creation; connect that wallet under My Positions to claim in BNB. Claiming reveals the link between that address and the coin on-chain — simply do not claim if you prefer not to.',
      ];

  return (
    <main className="max-w-[1280px] mx-auto w-full px-3 sm:px-4 md:px-6 py-6 pb-[calc(var(--mobile-nav-h)+env(safe-area-inset-bottom,0px)+2rem)] xl:pb-12">
      <div className="border border-line bg-surface p-5 md:p-6">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          {zh ? '03 / 隐私发射' : '03 / PRIVACY LAUNCH'}
        </div>
        <h1 className="mt-2 text-2xl md:text-4xl font-bold leading-tight">
          {zh ? '购入的人无名，持仓无名。' : 'Buyers unnamed. Positions unnamed.'}
        </h1>
        <p className="mt-2 text-sm md:text-base text-muted">
          {zh
            ? '隐私曲线：无名购入、持仓无名，毕业档位 4 / 8 BNB 任选（默认 8）。创建由你的钱包签名发送，发送地址链上可见。'
            : 'Privacy Curve: buy and hold unnamed, graduates at 4 / 8 BNB — creator’s choice (8 by default). Creation is signed and sent by your wallet, so the sender address is visible on-chain.'}
        </p>
        <p className="mt-2 font-mono text-[12px] text-muted break-all">
          {zh ? '曲线合约' : 'Curve'}: {CURVE_ADDRESS} ·{' '}
          {zh
            ? `隐私池通道 ${CURVE_CHANNEL} · 内盘总费率 1%（创建者 0.3 / 运营 0.3 / 中继 0.1 / 回购销毁 UNN 0.3）`
            : `Privacy-pool channel ${CURVE_CHANNEL} · 1% total on the curve (creator 0.3 / ops 0.3 / relayer 0.1 / UNN buyback-burn 0.3)`}
        </p>
        <div className="mt-4 flex gap-2">
          <button type="button" className={tabBtn(tab === 'curve')} onClick={() => setTab('curve')}>
            {zh ? '隐私曲线' : 'Privacy Curve'}
          </button>
          <button type="button" className={tabBtn(tab === 'flap')} onClick={() => setTab('flap')}>
            {zh ? 'flap 认购' : 'Flap Presale'}
          </button>
        </div>
        {tab === 'curve' && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {!account ? (
              <PrimaryBtn onClick={() => setWalletModalOpen(true)}>
                {zh ? '连接钱包' : 'Connect wallet'}
              </PrimaryBtn>
            ) : (
              <span className="text-sm">
                {zh ? '钱包' : 'Wallet'}:{' '}
                <span className="font-mono break-all">{account.publicAddress}</span>
              </span>
            )}
            {account && vaultStatus !== 'unlocked' && (
              <GhostBtn onClick={() => setVaultGateOpen(true)}>
                {zh ? '解锁票据库' : 'Unlock note vault'}
              </GhostBtn>
            )}
            <GhostBtn onClick={() => void refreshCoins()}>{zh ? '刷新' : 'Refresh'}</GhostBtn>
            {balances && (
              <span className="text-sm">
                {zh ? '隐私 BNB' : 'Shielded BNB'}: <b>{fmt(balances.bnbWei)}</b>
              </span>
            )}
          </div>
        )}
      </div>

      {tab === 'flap' ? (
        <FlapPresaleView />
      ) : (
        <div className="border-x border-b border-line bg-bg p-4 sm:p-5 md:p-7">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['list', zh ? '币列表' : 'Coins'],
                ['create', zh ? '创建新币' : 'Create'],
                ['holdings', zh ? '我的持仓' : 'My Positions'],
                ['verify', zh ? 'PQ 验真' : 'PQ Verify'],
                ['docs', zh ? '机制说明' : 'Mechanism'],
              ] as const
            ).map(([s, label]) => (
              <button key={s} type="button" className={secBtn(section === s)} onClick={() => setSection(s)}>
                {label}
              </button>
            ))}
          </div>

          {section === 'list' && (
            <div className="mt-6">
              {loading && <p className="text-sm text-muted">{zh ? '读取币列表中…' : 'Loading coins…'}</p>}
              {listError && (
                <div className="mb-4 border border-accent p-4">
                  <p className="text-sm text-accent">{listError}</p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <GhostBtn onClick={() => void refreshCoins()}>
                      {loading ? '…' : zh ? '重试读取' : 'Retry'}
                    </GhostBtn>
                    <GhostBtn onClick={() => setSection('create')}>
                      {zh ? '去创建新币' : 'Create a coin'}
                    </GhostBtn>
                  </div>
                </div>
              )}
              {!loading && !listError && coins.length === 0 && (
                <div className="border border-dashed border-line p-8 text-center">
                  <p className="text-sm text-muted">
                    {zh
                      ? '还没有币。去「创建新币」发第一个，创建后就能在这里无名购入；每个币的毕业进度按它创建时选的 4 / 8 BNB 档位算。'
                      : 'No coins yet. Create the first one, then buy it unnamed here; each coin’s graduation progress is measured against the 4 / 8 BNB tier chosen at creation.'}
                  </p>
                  <div className="mt-4">
                    <PrimaryBtn onClick={() => setSection('create')}>
                      {zh ? '创建新币' : 'Create'}
                    </PrimaryBtn>
                  </div>
                </div>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                {coins.map((c) => (
                  <button
                    key={c.token}
                    type="button"
                    onClick={() => setSelected(c.token)}
                    className={`text-left border p-4 ${coin?.token === c.token ? 'border-accent' : 'border-line'}`}
                  >
                    <div className="flex items-center gap-3">
                      {ipfsToGateway(c.imageURI) && (
                        <img src={ipfsToGateway(c.imageURI)} alt="" className="w-11 h-11 object-cover border border-line" />
                      )}
                      <div className="min-w-0">
                        <b>{c.name}</b> <span className="text-muted">${c.symbol}</span>
                        <span className="ml-2 font-mono text-[12px] text-accent">{tierLabel(c)}</span>
                        {(c.buyTaxBps > 0 || c.sellTaxBps > 0) && (
                          <span className="ml-2 font-mono text-[12px] text-accent">
                            {zh ? '买' : 'B'}{c.buyTaxBps / 100}% / {zh ? '卖' : 'S'}{c.sellTaxBps / 100}%
                          </span>
                        )}
                        <div className="font-mono text-[12px] text-muted break-all">{c.token}</div>
                      </div>
                    </div>
                    <div className="mt-3 h-2 bg-recessed border border-line">
                      <div
                        className="h-full bg-accent"
                        style={{ width: `${Math.min(100, c.progressBps / 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 text-sm">
                      {c.graduated
                        ? zh ? '已毕业 · Pancake 池' : 'Graduated · Pancake pool'
                        : `${zh ? '已累积' : 'Raised'} ${fmt(c.raised)} / ${fmt(c.target)} BNB · ${(c.progressBps / 100).toFixed(1)}%`}
                      <span className="block">
                        <b className="text-base">
                          {bnbUsd
                            ? usd(Number(formatUnits(c.spotPriceX18 * 1000000000n, 18)))
                            : `${fmt(c.spotPriceX18 * 1000000000n, 18, 4)} BNB`}
                        </b>{' '}
                        <span className="text-muted">
                          {zh ? '市值约' : 'mkt cap ≈'} {fmt(c.spotPriceX18 * 1000000000n, 18, 4)} BNB
                        </span>
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              {coin && (
                <div className="mt-6 border border-line bg-surface p-5">
                  <h2 className="text-lg font-semibold">
                    {coin.name} <span className="text-muted">${coin.symbol}</span>
                    <span className="ml-2 font-mono text-[12px] text-accent">{tierLabel(coin)}</span>
                  </h2>
                  <p className="mt-1 font-mono text-[12px] text-muted break-all">{coin.token}</p>
                  <p className="mt-2 text-sm text-muted">
                    {zh
                      ? `你持有：无名 ${fmtGrouped(shieldedCoinBal(coin.token))} ${coin.symbol}（${valueLine(coin.token, shieldedCoinBal(coin.token))}）· 公开钱包 ${fmtGrouped(publicBals[coin.token] ?? 0n)} ${coin.symbol}`
                      : `You hold: unnamed ${fmtGrouped(shieldedCoinBal(coin.token))} ${coin.symbol} (${valueLine(coin.token, shieldedCoinBal(coin.token))}) · public wallet ${fmtGrouped(publicBals[coin.token] ?? 0n)} ${coin.symbol}`}
                  </p>

                  <LaunchChart coin={coin} cfg={cfg} zh={zh} bnbUsd={bnbUsd} />

                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setMode('unnamed')}
                      className={`min-h-[48px] border text-sm font-semibold ${mode === 'unnamed' ? 'border-accent bg-recessed' : 'border-line'}`}
                    >
                      {zh ? '无名购入/卖出（隐私池）' : 'Unnamed buy/sell (privacy pool)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('public');
                        setPublicAck(false);
                      }}
                      className={`min-h-[48px] border text-sm font-semibold ${mode === 'public' ? 'border-accent bg-recessed' : 'border-line'}`}
                    >
                      {zh ? '公开直买/直卖（进自己钱包）' : 'Public direct (your wallet)'}
                    </button>
                  </div>
                  {mode === 'public' && (
                    <div className="mt-3 border p-4" style={{ borderColor: RED }}>
                      <p className="text-sm font-semibold" style={{ color: RED }}>
                        {zh
                          ? '警告：公开直买/直卖不是无名的。币直接进你的钱包，你的地址、成交金额和持仓全部链上公开，任何人都能看到。想无名就切回「无名购入/卖出（隐私池）」。'
                          : 'Warning: public direct trades are NOT unnamed. Tokens land in your wallet; your address, trade size and position are fully public on-chain for anyone to see. Switch back to “Unnamed buy/sell (privacy pool)” to stay unnamed.'}
                      </p>
                      <label className="mt-3 flex items-start gap-3 text-sm font-semibold cursor-pointer" style={{ color: RED }}>
                        <input
                          type="checkbox"
                          className="mt-1 w-5 h-5 shrink-0"
                          checked={publicAck}
                          onChange={(e) => setPublicAck(e.target.checked)}
                        />
                        <span>
                          {zh
                            ? '我知道公开直买/直卖地址和持仓全公开，不是无名的，仍要继续。'
                            : 'I understand public direct trades expose my address and position, and I still want to continue.'}
                        </span>
                      </label>
                    </div>
                  )}

                  <div className="mt-4 flex gap-2">
                    {(['buy', 'sell'] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSide(s)}
                        className={`flex-1 min-h-[48px] border text-sm font-semibold ${side === s ? 'border-accent bg-recessed' : 'border-line'}`}
                      >
                        {s === 'buy' ? (zh ? '购入' : 'Buy') : zh ? '卖出' : 'Sell'}
                      </button>
                    ))}
                  </div>
                  {side === 'sell' && (
                    <div className="mt-4 border border-line bg-recessed p-3">
                      <p className="text-sm">
                        {zh ? '你持有' : 'You hold'}{' '}
                        <b>{fmtGrouped(tradeSellHolding)} {coin.symbol}</b>
                        <span className="text-muted">
                          {' '}({mode === 'unnamed' ? (zh ? '无名持仓' : 'unnamed') : zh ? '公开钱包' : 'public wallet'}
                          {' · '}{valueLine(coin.token, tradeSellHolding)})
                        </span>
                      </p>
                      <div className="mt-2 grid grid-cols-4 gap-2">
                        {[25, 50, 75, 100].map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            disabled={tradeSellHolding <= 0n}
                            onClick={() => setTradeAmt(amountToInput(pctAmount(tradeSellHolding, pct)))}
                            className="min-h-[44px] border border-line text-sm font-semibold disabled:opacity-40"
                          >
                            {pct === 100 ? (zh ? '全部' : 'Max') : `${pct}%`}
                          </button>
                        ))}
                      </div>
                      {tradeSellAmtWei > tradeSellHolding && (
                        <p className="mt-2 text-sm font-semibold" style={{ color: RED }}>
                          {zh ? '卖出数量超过你持有的数量' : 'Sell amount exceeds what you hold'}
                        </p>
                      )}
                    </div>
                  )}
                  <label className={labelCls}>
                    {side === 'buy'
                      ? zh ? '购入金额（BNB）' : 'Buy amount (BNB)'
                      : zh ? `卖出数量（${coin.symbol}，可自定义）` : `Sell amount (${coin.symbol}, custom)`}
                  </label>
                  <input className={inputCls} inputMode="decimal" value={tradeAmt} onChange={(e) => setTradeAmt(e.target.value)} />
                  <label className={labelCls}>{zh ? '滑点 %' : 'Slippage %'}</label>
                  <input className={inputCls} inputMode="decimal" value={slippage} onChange={(e) => setSlippage(e.target.value)} />
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">{slippageHint(locale)}</p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    <GhostBtn onClick={onQuote}>{busy === 'quote' ? '…' : zh ? '报价' : 'Quote'}</GhostBtn>
                    <PrimaryBtn onClick={onTrade}>
                      {busy === 'trade' ? '…' : side === 'buy' ? (zh ? '购入' : 'Buy') : zh ? '卖出' : 'Sell'}
                    </PrimaryBtn>
                  </div>
                  {quoteOut !== null && (
                    <p className="mt-3 text-sm">
                      {zh ? '预估到账（税前）' : 'Est. received (pre-tax)'}:{' '}
                      <b>
                        {side === 'buy'
                          ? `${fmtGrouped(quoteOut)} ${coin.symbol}`
                          : `${fmt(quoteOut, 18, 6)} ${mode === 'unnamed' ? (zh ? '隐私 BNB' : 'Shielded BNB') : 'BNB'}`}
                      </b>
                      {side === 'sell' && bnbUsd && (
                        <span className="text-muted">
                          {' '}≈ ${(Number(formatEther(quoteOut)) * bnbUsd).toLocaleString('en-US', { maximumFractionDigits: 2 })}
                        </span>
                      )}
                      <span className="block text-muted">
                        {zh
                          ? '税前预估：代币自设税可能使实际到账更低，按链上余额差结算。总费率 1%，不叠加。超额购入同笔毕业转外盘。'
                          : 'Pre-tax estimate: token tax can make the credited amount lower (settled by on-chain balance difference). 1% total, never stacked. Overshoot graduates into the outer pool in the same trade.'}
                      </span>
                      <span className="block">
                        {zh ? '价格影响（估算）' : 'Price impact (est.)'}:{' '}
                        <b>{quoteImpact == null ? (zh ? '这条路由算不出' : 'unavailable for this route') : `${quoteImpact.toFixed(2)}%`}</b>
                        {' '}· {zh ? '最低到账（按滑点）' : 'Minimum received (at slippage)'}:{' '}
                        <b>
                          {(() => {
                            let bps = 500;
                            try { bps = parseSlippageBps(slippage, locale); } catch { /* display */ }
                            const minOut = (quoteOut * BigInt(10000 - bps)) / 10000n;
                            return side === 'buy'
                              ? `${fmtGrouped(minOut)} ${coin.symbol}`
                              : `${fmt(minOut, 18, 6)} ${mode === 'unnamed' ? (zh ? '隐私 BNB' : 'Shielded BNB') : 'BNB'}`;
                          })()}
                        </b>
                      </span>
                    </p>
                  )}
                  {quoteOut === null && quoteErr && (
                    <p className="mt-3 text-sm text-muted">
                      {zh ? '暂时报不出价：' : 'No quote right now: '}{quoteErr}
                    </p>
                  )}

                  {mode === 'unnamed' && (
                    <div className="mt-6 border-t border-line pt-4">
                      <label className={labelCls}>{zh ? '存 BNB 进隐私池' : 'Deposit BNB into privacy pool'}</label>
                      <input className={inputCls} inputMode="decimal" value={depositAmt} onChange={(e) => setDepositAmt(e.target.value)} />
                      <div className="mt-3">
                        <GhostBtn onClick={onDeposit}>{busy === 'deposit' ? '…' : zh ? '存款（免费）' : 'Deposit (free)'}</GhostBtn>
                      </div>
                      <p className="mt-2 text-sm text-muted">
                        {zh
                          ? '存款金额和时间链上可见，之后购入和持仓无名。凭证丢失资金不可恢复，先备份。'
                          : 'Deposit amount/time are public; buys and positions after that are unnamed. Lost credentials = unrecoverable funds; back up first.'}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {section === 'create' && (
            <div className="mt-6 grid gap-1 max-w-[560px]">
              <div
                className="border border-accent p-4 text-sm font-semibold"
                role="note"
              >
                {zh
                  ? '创建由你的钱包签名发送：发送地址链上可见，任何人都能看到这个币由该地址创建。创建者费 0.3% 也认准这个地址。购入和持仓走隐私池才是无名的。'
                  : 'Creation is signed and sent by your wallet: the sender address is visible on-chain and anyone can see this coin was created by that address. The 0.3% creator fee also binds to this address. Only buys and positions through the privacy pool are unnamed.'}
                {account && (
                  <span className="mt-2 block font-mono text-[12px] break-all">
                    {zh ? '将用这个地址创建' : 'Creating from'}: {account.publicAddress}
                  </span>
                )}
              </div>
              {foldHead('basic', zh ? '基本信息' : 'Basic info', [cName, cSymbol].filter(Boolean).join(' / ') || (zh ? '未填写' : 'empty'))}
              {openSec.basic && (<>
              <label className={labelCls}>{zh ? '币名' : 'Name'}</label>
              <input className={inputCls} value={cName} onChange={(e) => setCName(e.target.value)} />
              <label className={labelCls}>{zh ? '符号' : 'Symbol'}</label>
              <input className={inputCls} value={cSymbol} onChange={(e) => setCSymbol(e.target.value)} />
              <label className={labelCls}>{zh ? '简介' : 'Description'}</label>
              <textarea className={inputCls} rows={3} value={cDesc} onChange={(e) => setCDesc(e.target.value)} />
              <label className={labelCls}>{zh ? '头像（可选）' : 'Avatar (optional)'}</label>
              <label
                htmlFor="launch-avatar-file"
                className="flex items-center gap-4 border border-dashed border-line p-4 cursor-pointer min-h-[48px]"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); void onAvatarFile(e.dataTransfer.files?.[0]); }}
              >
                {(avatarPreview || ipfsToGateway(cImage)) ? (
                  <img src={avatarPreview || ipfsToGateway(cImage)} alt="" className="w-16 h-16 object-cover border border-line shrink-0" />
                ) : (
                  <span className="w-16 h-16 border border-line bg-recessed shrink-0 flex items-center justify-center font-mono text-[12px] text-muted">
                    {zh ? '无头像' : 'NONE'}
                  </span>
                )}
                <span className="text-sm">
                  <b>{avatarBusy ? (zh ? '上传中…' : 'Uploading…') : zh ? '点这里选择头像，或把图片拖进来' : 'Tap to choose an avatar, or drag an image here'}</b>
                  <span className="block text-muted mt-1">
                    {zh ? '自动裁成方形压缩，图片和简介存 IPFS、链上只记 CID，和 flap 一样。JPG / PNG / WebP / GIF，8MB 以内。' : 'Auto-cropped square and compressed; image + description pinned on IPFS, only CIDs on-chain, same as flap. JPG / PNG / WebP / GIF, under 8MB.'}
                  </span>
                </span>
              </label>
              <input
                id="launch-avatar-file"
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => { void onAvatarFile(e.target.files?.[0]); e.target.value = ''; }}
              />
              {avatarErr && <p className="mt-2 text-sm" style={{ color: RED }}>{avatarErr}</p>}
              <label className={labelCls}>{zh ? '或直接填头像链接（https:// 或 ipfs://）' : 'Or paste an avatar URL (https:// or ipfs://)'}</label>
              <input className={inputCls} value={cImage} onChange={(e) => { setCImage(e.target.value); setAvatarPreview(''); setAvatarBlob(null); setAvatarCids(null); }} placeholder="https://…" />

              </>)}
              {foldHead('tier', zh ? '毕业档位（创建时定死，不可改）' : 'Graduation tier (fixed at creation)', zh ? `${tier} BNB 毕业` : `graduates at ${tier} BNB`)}
              {openSec.tier && (
              <div className="mt-4">
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {GRADUATION_TIERS_BNB.map((v) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={tier === v}
                      onClick={() => setTier(v)}
                      className={`min-h-[48px] border px-3 py-2.5 text-left ${
                        tier === v ? 'border-accent text-accent bg-recessed' : 'border-line text-muted'
                      }`}
                    >
                      <span className="block text-sm font-semibold">
                        {v === 4
                          ? zh ? '4 BNB 毕业' : 'Graduates at 4 BNB'
                          : zh ? '8 BNB 毕业（默认）' : 'Graduates at 8 BNB (default)'}
                      </span>
                      <span className="mt-2 block">
                        <span className="block text-[13px] text-muted">{zh ? '开盘市值' : 'Opening market cap'}</span>
                        <span className="block text-xl font-bold leading-tight">
                          {bnbUsd ? usd(TIER_META[v].openBnb) : `${TIER_META[v].openBnb} BNB`}
                        </span>
                        <span className="block text-[12px] text-muted">{TIER_META[v].openBnb} BNB</span>
                        <span className="mt-2 block text-[13px] text-muted">{zh ? '毕业市值（外盘开盘）' : 'Graduation market cap (external open)'}</span>
                        <span className="block text-xl font-bold leading-tight">
                          {bnbUsd ? usd(TIER_META[v].gradBnb) : `${TIER_META[v].gradBnb} BNB`}
                        </span>
                        <span className="block text-[12px] text-muted">
                          {TIER_META[v].gradBnb} BNB · {zh ? '虚拟储备' : 'virtual reserve'} {TIER_META[v].virtualBnb} BNB
                          {bnbUsd ? ` · BNB ≈ $${Math.round(bnbUsd)}` : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[13px] text-muted">
                  {zh
                    ? '两档费率相同：内盘总共只收 1%（创建者 0.3% + 运营 0.3% + 中继 0.1% + 回购销毁 UNN 0.3%）。'
                    : 'Same fees either way: 1% total on the curve (0.3% creator + 0.3% operations + 0.1% relayer + 0.3% buyback-and-burn UNN).'}
                </p>
              </div>

              )}
              {foldHead('tax', zh ? '税收与分红' : 'Tax & dividends', (cBuyTax || cSellTax) ? (zh ? `买 ${cBuyTax}% / 卖 ${cSellTax}% · 分红 ${cDivAsset}` : `buy ${cBuyTax}% / sell ${cSellTax}% · ${cDivAsset}`) : (zh ? '无税' : 'no tax'))}
              {openSec.tax && (<>
              <div className="grid grid-cols-2 gap-3">
                {sliderRow(zh ? '买税' : 'Buy tax', cBuyTax, 0, 10, 0.5, setCBuyTax)}
                {sliderRow(zh ? '卖税' : 'Sell tax', cSellTax, 0, 10, 0.5, setCSellTax)}
              </div>
              {(cBuyTax > 0 || cSellTax > 0) && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {sliderRow(zh ? '分红' : 'Dividends', cAlloc.div, 0, 100, 1, (v) => setCAlloc({ ...cAlloc, div: v }))}
                    {sliderRow(zh ? '回购销毁' : 'Buyback-burn', cAlloc.burn, 0, 100, 1, (v) => setCAlloc({ ...cAlloc, burn: v }))}
                    {sliderRow(zh ? '营销' : 'Marketing', cAlloc.mkt, 0, 100, 1, (v) => setCAlloc({ ...cAlloc, mkt: v }))}
                    {sliderRow(zh ? '加流动性' : 'Liquidity', cAlloc.liq, 0, 100, 1, (v) => setCAlloc({ ...cAlloc, liq: v }))}
                  </div>
                  <p className="mt-2 text-sm font-semibold" style={allocSum === 100 ? undefined : { color: RED }}>
                    {allocSum === 100
                      ? zh ? '四分配已凑满 100%' : 'Allocations sum to 100%'
                      : zh
                        ? `四分配现在 ${allocSum}%，还差 ${100 - allocSum}%（${allocSum > 100 ? '超了' : '未分配'}），凑满 100% 才能创建`
                        : `Allocations now ${allocSum}%, ${100 - allocSum}% ${allocSum > 100 ? 'over' : 'unallocated'} — must sum to 100% to create`}
                  </p>
                  <label className={labelCls}>
                    {zh ? '分红资产（flap 全部可选资产）' : 'Dividend asset (full flap list)'}
                  </label>
                  <select
                    className={inputCls}
                    value={cDivAsset}
                    onChange={(e) => setCDivAsset(e.target.value)}
                  >
                    {(['crypto', 'RWA'] as const).map((cat) => (
                      <optgroup key={cat} label={cat === 'crypto' ? (zh ? '加密' : 'Crypto') : 'RWA'}>
                        {DIVIDEND_ASSETS.filter((a) => a.category === cat).map((a) => {
                          const enabled = dividendAssetEnabled(a);
                          const note = enabled
                            ? ''
                            : a.route === 'disabled'
                              ? zh ? '（池子流动性不足，暂不可选）' : ' (pool too thin)'
                              : zh ? '（暂不可选）' : ' (unavailable)';
                          return (
                            <option key={a.symbol} value={a.symbol} disabled={!enabled}>
                              {a.symbol}{note}
                            </option>
                          );
                        })}
                      </optgroup>
                    ))}
                  </select>
                  <p className="mt-2 text-[13px] text-muted">
                    {zh
                      ? '分红资产照 flap 可选清单全列。能选的都核实过 Pancake 池子能换到；标流动性不足的池子太浅换不了，共 36 个资产已开放可选（含 BNB / USDT 与币股）。'
                      : 'Full flap asset list. Selectable entries are verified swappable on Pancake; thin-pool entries cannot be swapped, 36 assets are open, including BNB / USDT and stock tokens.'}
                  </p>
                  <label className={labelCls}>{zh ? '分红最低持仓（枚）' : 'Dividend min hold (tokens)'}</label>
                  <input className={inputCls} inputMode="decimal" value={cMinHold} onChange={(e) => setCMinHold(e.target.value)} />
                  <label className={labelCls}>{zh ? '营销钱包（可空=隐私票据）' : 'Marketing wallet (empty = privacy note)'}</label>
                  <input className={inputCls + ' font-mono text-sm'} value={cMktWallet} onChange={(e) => setCMktWallet(e.target.value)} />
                </>
              )}
              </>)}
              <p className="mt-3 text-sm text-muted">
                {zh
                  ? `创建免费（只付 gas）。所选档位 ${tier} BNB 毕业，机制创建时定死不可改；创建者费 0.3% 认准发送地址，在「我的持仓」领取。`
                  : `Creation is free (gas only). This coin graduates at ${tier} BNB; the mechanism is fixed at creation. The 0.3% creator fee binds to the sender address and is claimed under My Positions.`}
              </p>
              <div className="mt-4 border border-line p-4">
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={pqLaunch}
                    onChange={(e) => {
                      setPqLaunch(e.target.checked);
                      if (e.target.checked)
                        void loadOrCreatePqKey().then((k) => setPqKeyHash(k.keyHash)).catch(() => setPqKeyHash(''));
                    }}
                  />
                  <span>
                    <span className="font-semibold">{zh ? 'PQ 签名发行（ML-DSA-65 后量子签名认证）' : 'PQ-signed launch (ML-DSA-65 post-quantum signature)'}</span>
                    <span className="mt-1 block text-muted">
                      {zh
                        ? '用你本地生成的抗量子密钥签发币参数，链上记录出处、防仿盘。只认证发行，不使代币抗量子。BSC 主网 Hooke 预编译预计 2027 年 1 月中下旬激活，激活前 PQ 创建会被合约拒绝，普通创建不受影响。丢 PQ 密钥 = 丢出处身份，不丢资金。'
                        : 'Sign launch params with a locally generated post-quantum key; provenance is recorded on-chain against copycats. It certifies the launch only. Hooke precompile expected mid-to-late Jan 2027; before activation PQ creation reverts, plain creation is unaffected. Losing the PQ key loses provenance identity, not funds.'}
                    </span>
                    {pqLaunch && pqKeyHash && (
                      <span className="mt-2 block break-all font-mono text-xs text-muted">
                        keyHash: {pqKeyHash}
                        <button
                          type="button"
                          className="ml-3 underline"
                          onClick={() =>
                            void loadOrCreatePqKey().then((k) => {
                              const a = document.createElement('a');
                              a.href = URL.createObjectURL(new Blob([pqKeyBackupJson(k)], { type: 'application/json' }));
                              a.download = 'unnamed-pq-launch-key.json';
                              a.click();
                              URL.revokeObjectURL(a.href);
                            })
                          }
                        >
                          {zh ? '下载密钥备份' : 'Download key backup'}
                        </button>
                      </span>
                    )}
                  </span>
                </label>
              </div>
              <div className="mt-3">
                <PrimaryBtn onClick={onCreate}>
                  {busy === 'create' ? '…' : zh ? `创建（${tier} BNB 档）` : `Create (${tier} BNB tier)`}
                </PrimaryBtn>
              </div>
            </div>
          )}

          {section === 'holdings' && (
            <div className="mt-6 grid gap-6">
              <div>
                <div className="font-mono text-sm font-semibold">{zh ? '无名持仓' : 'Unnamed positions'}</div>
                {balances && balances.tokens.length ? (
                  balances.tokens.map((p) => {
                    const c = coinFor(p.token);
                    const open = sellToken === p.token;
                    let sellAmtWei = 0n;
                    try {
                      sellAmtWei = parseUnits(sellAmt || '0', p.decimals);
                    } catch {
                      sellAmtWei = 0n;
                    }
                    return (
                      <div key={p.token} className="mt-2 border border-line px-3 py-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <span className="flex items-center gap-3 min-w-0">
                            {c && ipfsToGateway(c.imageURI) && (
                              <img src={ipfsToGateway(c.imageURI)} alt="" className="w-10 h-10 object-cover border border-line shrink-0" />
                            )}
                            <span className="min-w-0">
                              <b>{c ? `${c.name} ` : ''}{p.symbol}</b>
                              <span className="block font-mono text-[12px] text-muted break-all">{p.token}</span>
                              {(publicBals[p.token] ?? 0n) > 0n && (
                                <span className="block text-[13px] text-muted">
                                  {zh ? '公开钱包另有' : 'Public wallet also holds'}{' '}
                                  {fmtGrouped(publicBals[p.token], p.decimals)} {p.symbol}
                                </span>
                              )}
                            </span>
                          </span>
                          <span className="flex items-center gap-3">
                            <span className="text-right">
                              <b className="block text-base">
                                {fmtGrouped(p.amount, p.decimals)} {p.symbol}
                              </b>
                              <span className="block text-[13px] text-muted">
                                {zh ? '持有数量 · ' : 'Holdings · '}{valueLine(p.token, p.amount)}
                              </span>
                            </span>
                            <PrimaryBtn
                              onClick={() => {
                                setSellToken(open ? '' : p.token);
                                setSellAmt('');
                              }}
                            >
                              {open ? (zh ? '收起' : 'Close') : zh ? '卖出' : 'Sell'}
                            </PrimaryBtn>
                          </span>
                        </div>
                        {open && (
                          <div className="mt-3 border-t border-line pt-3">
                            <p className="text-sm">
                              {zh ? '你持有' : 'You hold'}{' '}
                              <b>{fmtGrouped(p.amount, p.decimals)} {p.symbol}</b>
                              <span className="text-muted"> ({valueLine(p.token, p.amount)})</span>
                            </p>
                            <div className="mt-2 grid grid-cols-4 gap-2 max-w-[480px]">
                              {[25, 50, 75, 100].map((pct) => (
                                <button
                                  key={pct}
                                  type="button"
                                  onClick={() => setSellAmt(amountToInput(pctAmount(p.amount, pct), p.decimals))}
                                  className="min-h-[44px] border border-line text-sm font-semibold"
                                >
                                  {pct === 100 ? (zh ? '全部' : 'Max') : `${pct}%`}
                                </button>
                              ))}
                            </div>
                            <label className={labelCls}>
                              {zh ? `卖出数量（${p.symbol}，可自定义）` : `Sell amount (${p.symbol}, custom)`}
                            </label>
                            <input
                              className={inputCls + ' max-w-[480px]'}
                              inputMode="decimal"
                              value={sellAmt}
                              onChange={(e) => setSellAmt(e.target.value)}
                              placeholder="0"
                            />
                            {sellAmtWei > p.amount && (
                              <p className="mt-2 text-sm font-semibold" style={{ color: RED }}>
                                {zh ? '卖出数量超过你持有的数量' : 'Sell amount exceeds what you hold'}
                              </p>
                            )}
                            {sellQuote !== null && sellAmtWei > 0n && sellAmtWei <= p.amount && (
                              <p className="mt-2 text-sm">
                                {zh ? '预估到账' : 'Est. received'}:{' '}
                                <b>{fmt(sellQuote, 18, 6)} {zh ? '隐私 BNB' : 'Shielded BNB'}</b>
                                {bnbUsd && (
                                  <span className="text-muted">
                                    {' '}≈ ${(Number(formatEther(sellQuote)) * bnbUsd).toLocaleString('en-US', { maximumFractionDigits: 2 })}
                                  </span>
                                )}
                                <span className="block text-muted">
                                  {zh ? '总费率 1%，不叠加，到账进隐私池。' : '1% total, never stacked, credited to the privacy pool.'}
                                </span>
                              </p>
                            )}
                            {sellQuote === null && sellQuoteErr && sellAmtWei > 0n && (
                              <p className="mt-2 text-sm text-muted">
                                {zh ? '暂时报不出价：' : 'No quote right now: '}{sellQuoteErr}
                              </p>
                            )}
                            <div className="mt-3 flex flex-wrap gap-3">
                              <PrimaryBtn onClick={() => onHoldingsSell(p.token, p.symbol, p.decimals, p.amount)}>
                                {busy === 'holdingsSell' ? '…' : zh ? '确认卖出' : 'Confirm sell'}
                              </PrimaryBtn>
                              <GhostBtn onClick={() => { setSellToken(''); setSellAmt(''); }}>
                                {zh ? '取消' : 'Cancel'}
                              </GhostBtn>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <p className="mt-2 text-sm text-muted">
                    {vaultStatus === 'unlocked'
                      ? zh ? '暂无。' : 'None yet.'
                      : zh ? '先连接钱包并解锁票据库。' : 'Connect a wallet and unlock the note vault first.'}
                  </p>
                )}
                {balances && (
                  <p className="mt-2 text-sm">
                    {zh ? '隐私 BNB' : 'Shielded BNB'}: <b>{fmt(balances.bnbWei)}</b>
                  </p>
                )}
              </div>
              <div>
                <div className="font-mono text-sm font-semibold">{zh ? '创建者收益' : 'Creator earnings'}</div>
                <p className="mt-2 text-[13px] text-muted">
                  {zh
                    ? '创建者费 0.3% 认准创建地址，BNB 直付。领取会在链上暴露该地址与币的关联，不想暴露可以不领。无名成交的创建者费由协议注资后可领。'
                    : 'The 0.3% creator fee binds to the creation address, paid in BNB. Claiming reveals the link on-chain; skip it if you prefer. Unnamed-trade fees become claimable after protocol funding.'}
                </p>
                {Object.keys(claimable).length === 0 ? (
                  <p className="mt-2 text-sm text-muted">
                    {account
                      ? zh ? '这个地址还没创建过币。' : 'No coins created by this address.'
                      : zh ? '先连接钱包。' : 'Connect a wallet first.'}
                  </p>
                ) : (
                  Object.entries(claimable).map(([token, amount]) => {
                    const c = coins.find((x) => x.token === token);
                    return (
                      <div key={token} className="mt-2 flex flex-wrap items-center justify-between gap-2 border border-line px-3 py-2 text-sm">
                        <span>
                          <b>{c ? `${c.name} $${c.symbol}` : token.slice(0, 10) + '…'}</b>{' '}
                          {c && <span className="font-mono text-[12px] text-accent">{tierLabel(c)}</span>}{' '}
                          <span className="text-muted">
                            {zh ? '可领' : 'claimable'} {formatEther(amount)} BNB
                          </span>
                        </span>
                        <GhostBtn onClick={() => onClaim(token)}>
                          {busy === 'claim' ? '…' : zh ? '领取' : 'Claim'}
                        </GhostBtn>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {section === 'verify' && (
            <div className="mt-6 max-w-2xl">
              <div className="font-mono text-sm font-semibold">{zh ? 'PQ 发行验真' : 'PQ launch verification'}</div>
              <p className="mt-2 text-sm text-muted">
                {zh
                  ? '输入代币合约地址，查它是否经 ML-DSA-65 后量子签名认证发行、由哪把 PQ 密钥发出。认 CA + keyHash，同名不算数。'
                  : 'Enter a token contract address to check whether it was launched with ML-DSA-65 post-quantum signature certification, and by which PQ key. Trust CA + keyHash, not the name.'}
              </p>
              <label className={labelCls}>{zh ? '代币合约地址' : 'Token contract address'}</label>
              <input className={inputCls + ' font-mono text-sm'} value={verifyAddr} onChange={(e) => setVerifyAddr(e.target.value)} placeholder="0x…" />
              <div className="mt-3">
                <PrimaryBtn
                  onClick={() => {
                    setVerifyErr('');
                    setVerifyRes(null);
                    void verifyPqToken(verifyAddr.trim(), cfg)
                      .then(setVerifyRes)
                      .catch((e: unknown) => setVerifyErr(e instanceof Error ? e.message : String(e)));
                  }}
                >
                  {zh ? '验真' : 'Verify'}
                </PrimaryBtn>
              </div>
              {verifyErr && <p className="mt-3 text-sm" style={{ color: RED }}>{verifyErr}</p>}
              {verifyRes && (
                <div className="mt-4 border border-line p-4 text-sm">
                  {verifyRes.pqLaunched ? (
                    <div className="grid gap-2">
                      <div className="font-semibold">
                        ✓ {zh ? 'PQ 签名认证发行' : 'PQ-signed launch'}
                        {verifyRes.official ? (zh ? ' · 官方 PQ 密钥' : ' · Official PQ key') : ''}
                      </div>
                      <div className="break-all font-mono text-xs">keyHash: {verifyRes.keyHash}</div>
                      <div className="break-all font-mono text-xs">creator: {verifyRes.creator}</div>
                      <div className="text-muted">
                        {zh ? '发行时间' : 'Launched'}: {new Date(verifyRes.launchedAt * 1000).toLocaleString()}
                      </div>
                    </div>
                  ) : (
                    <div>{zh ? '该地址没有 PQ 发行记录（普通发行或非本台代币）。' : 'No PQ launch record for this address (plain launch or not from this launchpad).'}</div>
                  )}
                </div>
              )}
              <p className="mt-3 break-all font-mono text-xs text-muted">
                PQLaunchAuthorizer: {PQ_AUTHORIZER_ADDRESS}
              </p>
            </div>
          )}

          {section === 'docs' && (
            <div className="mt-6 grid gap-6 md:grid-cols-2">
              <div>
                <div className="font-mono text-sm font-semibold">
                  {zh ? '费率（只收内盘）' : 'Fees (curve stage only)'}
                </div>
                <table className="mt-3 w-full text-sm">
                  <tbody>
                    {feeRows.map(([k, v]) => (
                      <tr key={k} className="border-b border-line/60">
                        <td className="py-2 pr-3 text-muted">{k}</td>
                        <td className="py-2 font-semibold">{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="grid gap-2 text-sm">
                {mech.map((m) => (
                  <li key={m} className="border border-line/60 px-3 py-2">{m}</li>
                ))}
              </ul>
            </div>
          )}
          {progress && <p className="mt-4 text-sm font-mono">{progress}</p>}
        </div>
      )}
    </main>
  );
};
