import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { formatUnits, parseEther, parseUnits } from 'ethers';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { DEFAULT_POOL_CHAIN_ID, getRuntimeConfig } from '@/adapters/config';
import {
  fetchShieldLeaves,
  reconcileShieldIndices,
  shieldBalances,
  shieldConfig,
} from '@/adapters/shieldRouter';
import {
  FLAP_PRESALE_CONFIG,
  checkSubscribeBnb,
  checkSubscribePublic,
  createFlapProject,
  fetchErc20Balance,
  fetchFlapProjects,
  fetchMaxRedeemShares,
  flapClaimPublic,
  flapExitPublic,
  flapExitShield,
  flapFlushCreatorFees,
  flapLaunch,
  flapPresaleConfigured,
  flapPrivacyWired,
  flapRedeemTranche,
  flapSubscribePublic,
  flapSubscribeShield,
  planSubscribeTranches,
  privacyPathFor,
  subscribeSplitBnb,
  type FlapProject,
} from '@/adapters/flapPresale';
import {
  PAIR_ASSETS,
  fmtPairAmount,
  graduationTarget,
  fetchLiveGraduationTarget,
  pairAssetBySymbol,
  type PairAsset,
} from '@/adapters/flapPairAssets';
import { uploadAvatarToIpfs } from '@/adapters/ipfs';
import { fmtDelay, planRedeemSplit } from '@/lib/redeemSplit';
import { GhostBtn, PrimaryBtn } from './shared';
import { plainErrorMessage } from '@/lib/plainError';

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
const parseAmt = (s: string, decimals = 18): bigint => {
  try {
    return parseUnits(s.trim() || '0', decimals);
  } catch {
    return -1n;
  }
};

/**
 * Flap Presale tab (production wiring, 2026-12-23): real
 * FlapPrivacyPresale on BSC mainnet + ShieldRouter channel 12.
 * Project list reads chain only (no sample data). Privacy subscribe
 * is enabled for BNB-pair projects; every non-BNB pair asset is
 * labelled depth-unchecked and its privacy path stays disabled
 * until the WBNB direct-pair depth is verified per asset — the
 * public path (not private) is offered with a red warning instead.
 * Min subscribe 0.01 BNB gross, share-note cap 1.0 BNB (large
 * subscribes split into tranches), redemption split + random delay
 * (ZK redemption phase 2).
 */
export const FlapPresaleView: React.FC = () => {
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
  const configured = flapPresaleConfigured();
  const privacyWired = flapPrivacyWired();

  const [section, setSection] = useState<'list' | 'create' | 'assets' | 'docs'>('list');
  const [projects, setProjects] = useState<FlapProject[]>([]);
  const [listError, setListError] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<number>(0);
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState('');
  const [balTick, setBalTick] = useState(0);

  // subscribe / exit / redeem forms
  const [subAmt, setSubAmt] = useState('0.05');
  const [pubAmt, setPubAmt] = useState('');
  const [pubAck, setPubAck] = useState(false);
  const [exitAmt, setExitAmt] = useState('');
  const [depositAmt, setDepositAmt] = useState('0.05');
  const [publicShares, setPublicShares] = useState<bigint>(0n);
  const [maxRedeem, setMaxRedeem] = useState<bigint>(0n);
  const [redeemDone, setRedeemDone] = useState<Record<string, boolean>>({});

  // create form
  const [cName, setCName] = useState('');
  const [cSymbol, setCSymbol] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cAsset, setCAsset] = useState('BNB');
  const [cDays, setCDays] = useState(7);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [avatarBlob, setAvatarBlob] = useState<Blob | null>(null);
  const [avatarMeta, setAvatarMeta] = useState<{ cid: string; desc: string } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarErr, setAvatarErr] = useState('');

  // asset browser
  const [assetQuery, setAssetQuery] = useState('');
  const [assetCat, setAssetCat] = useState<'all' | 'crypto' | 'rwa'>('all');
  const [assetPage, setAssetPage] = useState(0);

  const project = projects.find((p) => p.id === selectedId) ?? projects[0] ?? null;
  const balances = useMemo(
    () => (sc && vaultStatus === 'unlocked' ? shieldBalances(sc.routerAddress, sc.chainId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sc, vaultStatus, balTick]
  );
  const shieldedShares = project
    ? balances?.tokens.find(
        (t) => t.token.toLowerCase() === project.shareToken.toLowerCase()
      )?.amount ?? 0n
    : 0n;

  const refresh = useCallback(async () => {
    if (!configured) return;
    setLoading(true);
    try {
      const list = await fetchFlapProjects(cfg);
      setProjects(list);
      setListError('');
      if (list.length && !selectedId) setSelectedId(list[0].id);
    } catch {
      setListError(
        zh
          ? '项目列表读取失败（链上节点繁忙），点重试再读一次。'
          : 'Project list failed to load (RPC busy). Tap retry.'
      );
    } finally {
      setLoading(false);
    }
  }, [cfg, configured, selectedId, zh]);

  const refreshBalances = useCallback(async () => {
    try {
      const leaves = await fetchShieldLeaves(cfg);
      reconcileShieldIndices(leaves, cfg.chainId, sc?.routerAddress);
    } catch {
      /* keep local view */
    }
    setBalTick((x) => x + 1);
  }, [cfg]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (vaultStatus === 'unlocked') void refreshBalances();
  }, [vaultStatus, refreshBalances]);
  useEffect(() => {
    if (!project || !account) return;
    let dead = false;
    fetchErc20Balance(project.shareToken, account.publicAddress, cfg)
      .then((b) => !dead && setPublicShares(b))
      .catch(() => undefined);
    fetchMaxRedeemShares(project.id, cfg)
      .then((b) => !dead && setMaxRedeem(b))
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [project, account, cfg, balTick]);

  const requireWallet = (): boolean => {
    if (!account || !walletProvider) {
      setWalletModalOpen(true);
      return false;
    }
    return true;
  };
  const requireReady = (): boolean => {
    if (!requireWallet()) return false;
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
      await refresh();
      await refreshBalances();
    } catch (e) {
      pushToast('error', zh ? '失败' : 'Failed', plainErrorMessage(e, locale));
    } finally {
      setBusy('');
      setProgress('');
    }
  };

  const secBtn = (active: boolean) =>
    `px-3 py-1.5 font-mono text-[13px] font-semibold border border-line ${
      active ? 'text-accent border-accent' : 'text-muted'
    }`;
  const stateLabel = (p: FlapProject): string =>
    zh
      ? { open: '认购中', full: '已凑满待发射', launched: '已发射', expired: '已到期' }[p.state]
      : { open: 'Open', full: 'Full — awaiting launch', launched: 'Launched', expired: 'Expired' }[p.state];
  const quoteSymbol = (p: FlapProject): string => p.asset?.symbol ?? 'quote';
  const quoteDecimals = (p: FlapProject): number => p.asset?.decimals ?? 18;

  const assetBadge = (a: PairAsset) => (
    <span className="flex flex-wrap gap-1.5">
      {a.symbol === 'BNB' ? (
        <span className="border border-line px-1.5 py-0.5 font-mono text-[12px] text-accent">
          {zh ? '隐私路径：原生 BNB' : 'Privacy: native BNB'}
        </span>
      ) : (
        <span className="border border-line px-1.5 py-0.5 font-mono text-[12px] text-muted">
          {zh ? '隐私路径：深度待核查（暂禁用）' : 'Privacy: depth unchecked (disabled)'}
        </span>
      )}
      {a.postLaunchTradePending && (
        <span className="border border-line px-1.5 py-0.5 font-mono text-[12px] text-muted">
          {zh ? '发射后买卖待验' : 'Post-launch trading unverified'}
        </span>
      )}
    </span>
  );

  // ------------------------------------------------------------ actions
  const onSubscribe = () =>
    project &&
    requireReady() &&
    run('subscribe', async () => {
      const gross = parseAmt(subAmt);
      if (gross < 0n) throw new Error(zh ? '金额格式不对' : 'Bad amount');
      const tranches = planSubscribeTranches(gross, project);
      if (!tranches) {
        const chk = checkSubscribeBnb(gross, project);
        throw new Error(
          chk.error === 'below-min'
            ? zh
              ? '最小认购 0.01 BNB（精确凑满最后一笔除外）'
              : 'Minimum subscribe is 0.01 BNB (except an exact-fill final tranche)'
            : chk.error === 'exceeds-remaining'
              ? zh
                ? `超过剩余池额，精确凑满需 ${fmt(chk.grossToFill)} BNB`
                : `Exceeds remaining pool; exact fill is ${fmt(chk.grossToFill)} BNB`
              : zh
                ? '认购金额不合规'
                : 'Subscribe amount not allowed'
        );
      }
      if (balances && gross > balances.bnbWei)
        throw new Error(zh ? '隐私 BNB 不够，先在下面存款' : 'Not enough Shielded BNB — deposit below first');
      let current = project;
      let shares = 0n;
      let lastTx = '';
      for (let i = 0; i < tranches.length; i++) {
        setProgress(
          tranches.length > 1
            ? zh
              ? `分笔认购 ${i + 1}/${tranches.length}（每笔份额票据 ≤1.0 BNB）…`
              : `Tranche ${i + 1}/${tranches.length} (each share note ≤1.0 BNB)…`
            : ''
        );
        const res = await flapSubscribeShield({
          project: current,
          grossWei: tranches[i],
          cfg,
          onProgress: setProgress,
        });
        shares += res.shares;
        lastTx = res.txHash;
        current = { ...current, poolRaised: current.poolRaised + res.shares };
      }
      return `${zh ? '份额' : 'Shares'} +${fmt(shares)} · ${lastTx.slice(0, 10)}…`;
    });

  const onExit = () =>
    project &&
    requireReady() &&
    run('exit', async () => {
      const shares = parseAmt(exitAmt);
      if (shares <= 0n) throw new Error(zh ? '先填退出份额' : 'Enter shares to exit');
      if (shares > shieldedShares)
        throw new Error(zh ? '退出份额超过无名份额持仓' : 'Exceeds your unnamed share position');
      const res = await flapExitShield({ project, shares, cfg, onProgress: setProgress });
      return `+${fmt(res.bnbOut)} ${zh ? '隐私 BNB' : 'Shielded BNB'} · ${res.txHash.slice(0, 10)}…`;
    });

  const onPublicSubscribe = () =>
    project &&
    requireWallet() &&
    run('pub-sub', async () => {
      if (!pubAck)
        throw new Error(zh ? '先勾选公开认购确认' : 'Tick the public-subscribe acknowledgement first');
      const gross = parseAmt(pubAmt, quoteDecimals(project));
      if (gross < 0n) throw new Error(zh ? '金额格式不对' : 'Bad amount');
      const chk = checkSubscribePublic(gross, project);
      if (!chk.ok)
        throw new Error(
          chk.error === 'below-min'
            ? zh
              ? `公开认购最小 ${fmt(project.minSubscribeQuote, quoteDecimals(project))} ${quoteSymbol(project)}（精确凑满除外）`
              : `Public minimum is ${fmt(project.minSubscribeQuote, quoteDecimals(project))} ${quoteSymbol(project)} (except exact fill)`
            : zh
              ? '公开认购金额不合规'
              : 'Public subscribe amount not allowed'
        );
      const res = await flapSubscribePublic({
        walletProvider: walletProvider!,
        account: account!.publicAddress,
        project,
        grossQuote: gross,
      });
      return `${res.txHash.slice(0, 10)}…`;
    });

  const onPublicExitOrClaim = () =>
    project &&
    requireWallet() &&
    run('pub-exit', async () => {
      const shares = parseAmt(exitAmt);
      if (shares <= 0n) throw new Error(zh ? '先填份额' : 'Enter shares');
      if (shares > publicShares)
        throw new Error(zh ? '超过公开钱包份额' : 'Exceeds public wallet shares');
      const res = project.launched
        ? await flapClaimPublic({
            walletProvider: walletProvider!,
            account: account!.publicAddress,
            project,
            shares,
          })
        : await flapExitPublic({ walletProvider: walletProvider!, project, shares });
      return `${res.txHash.slice(0, 10)}…`;
    });

  const redeemPlan = useMemo(() => {
    if (!project?.launched || shieldedShares <= 0n) return null;
    return planRedeemSplit(shieldedShares, {
      split: true,
      randomDelay: true,
      delayWindow: 'standard',
    });
  }, [project, shieldedShares]);

  const onRedeemTranche = (idx: number, shares: bigint) =>
    project &&
    requireReady() &&
    run(`redeem-${idx}`, async () => {
      const res = await flapRedeemTranche({
        project,
        shares,
        account: account!.publicAddress,
        cfg,
        onProgress: setProgress,
      });
      setRedeemDone((d) => ({ ...d, [`${project.id}-${idx}`]: true }));
      return `+${fmt(res.flapOut, 18, 2)} ${project.symbol} · ${res.txHash.slice(0, 10)}…`;
    });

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
      const img =
        bmp ??
        (await new Promise<HTMLImageElement>((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = URL.createObjectURL(file);
        }));
      const side = Math.min(img.width, img.height);
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      canvas
        .getContext('2d')!
        .drawImage(img as CanvasImageSource, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 256, 256);
      const blob =
        (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.85))) ??
        (await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png')));
      if (!blob) throw new Error('encode');
      setAvatarPreview(URL.createObjectURL(blob));
      setAvatarBlob(blob);
      const desc = cDesc.trim();
      // Meta creator must be the presale contract (it is the flap
      // token creator at launch), not the creating wallet.
      const cids = await uploadAvatarToIpfs(blob, desc, FLAP_PRESALE_CONFIG.address);
      setAvatarMeta({ cid: cids.metadataCid, desc });
    } catch {
      setAvatarErr(
        zh ? '头像上传 IPFS 没成功，可以重试。' : 'Avatar IPFS upload failed — retry.'
      );
    } finally {
      setAvatarBusy(false);
    }
  };

  const createAsset = pairAssetBySymbol(cAsset);
  const onCreate = () =>
    requireReady() &&
    run('create', async () => {
      if (!avatarBlob) throw new Error(zh ? '先选头像（meta 必填）' : 'Pick an avatar first (meta is required)');
      const desc = cDesc.trim();
      const meta =
        avatarMeta && avatarMeta.desc === desc
          ? avatarMeta.cid
          : (await uploadAvatarToIpfs(avatarBlob, desc, FLAP_PRESALE_CONFIG.address)).metadataCid;
      // Non-BNB: re-read flap's CURRENT r at creation time and lock
      // that target — never the 2026-12-22 snapshot. Any failure
      // aborts creation (no snapshot fallback).
      let target = 0n; // BNB: contract default 16.21 BNB
      if (createAsset.symbol !== 'BNB') {
        setProgress(zh ? '正在重读 flap 现行参数…' : 'Re-reading current flap parameters…');
        const live = await fetchLiveGraduationTarget(createAsset);
        target = parseUnits(live.target.toFixed(createAsset.decimals), createAsset.decimals);
        setProgress(
          zh
            ? `flap 现行 r=${live.r}，毕业目标锁定 ${live.target} ${createAsset.symbol}`
            : `Current flap r=${live.r}; graduation target locked at ${live.target} ${createAsset.symbol}`
        );
      }
      const res = await createFlapProject({
        walletProvider: walletProvider!,
        account: account!.publicAddress,
        cfg,
        onProgress: setProgress,
        params: {
          name: cName,
          symbol: cSymbol,
          meta,
          asset: createAsset,
          targetQuote: target,
          minSubscribeQuote: 0n,
          durationSec: cDays * 86400,
        },
      });
      setSection('list');
      if (res.projectId) setSelectedId(res.projectId);
      return `#${res.projectId} · ${res.predictedToken.slice(0, 10)}…8888`;
    });

  const filteredAssets = PAIR_ASSETS.filter(
    (a) =>
      (assetCat === 'all' || a.category === assetCat) &&
      (a.symbol.toLowerCase().includes(assetQuery.toLowerCase()) ||
        a.address.toLowerCase().includes(assetQuery.toLowerCase()))
  );
  const assetPages = Math.max(1, Math.ceil(filteredAssets.length / 8));
  const pageAssets = filteredAssets.slice(assetPage * 8, assetPage * 8 + 8);

  const subGross = parseAmt(subAmt);
  const subSplit = subGross > 0n ? subscribeSplitBnb(subGross) : null;
  const subTranches =
    project && subGross > 0n ? planSubscribeTranches(subGross, project) : null;

  return (
    <div className="border-x border-b border-line bg-bg p-4 sm:p-5 md:p-7">
      <p className="text-sm md:text-base">
        {zh
          ? '无名认购，募满自动在 flap 发射毕业。谁认购、持仓多少无名；单笔金额与时间公开。'
          : 'Subscribe unnamed; when filled it auto-launches and graduates on flap. Who subscribed and positions stay unnamed; single-trade amounts and times are public.'}
      </p>
      <p className="mt-2 font-mono text-[12px] text-muted break-all">
        {zh ? '认购合约' : 'Presale'}: {FLAP_PRESALE_CONFIG.address} ·{' '}
        {zh
          ? `隐私池通道 ${FLAP_PRESALE_CONFIG.channelId} · 协议 1% + 创建者 0.2% · 最小认购 0.01 BNB · 票据面额封顶 1.0 BNB`
          : `Privacy-pool channel ${FLAP_PRESALE_CONFIG.channelId} · protocol 1% + creator 0.2% · min subscribe 0.01 BNB · note cap 1.0 BNB`}
      </p>
      {!configured && (
        <p className="mt-3 border border-accent p-3 text-sm text-accent">
          {zh
            ? '认购合约地址配置位未填，创建/认购禁用，不展示任何示例项目。'
            : 'Presale address not configured; create/subscribe disabled, no sample projects shown.'}
        </p>
      )}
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
        <GhostBtn onClick={() => void refresh()}>{zh ? '刷新' : 'Refresh'}</GhostBtn>
        {balances && (
          <span className="text-sm">
            {zh ? '隐私 BNB' : 'Shielded BNB'}: <b>{fmt(balances.bnbWei)}</b>
          </span>
        )}
      </div>
      {progress && <p className="mt-3 text-sm text-accent">{progress}</p>}

      <div className="mt-6 flex flex-wrap gap-2">
        {(
          [
            ['list', zh ? '认购项目' : 'Projects'],
            ['create', zh ? '创建认购' : 'Create'],
            ['assets', zh ? '配对资产 59' : 'Pair assets (59)'],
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
          {loading && <p className="text-sm text-muted">{zh ? '读取项目列表中…' : 'Loading projects…'}</p>}
          {listError && (
            <div className="mb-4 border border-accent p-4">
              <p className="text-sm text-accent">{listError}</p>
              <div className="mt-3">
                <GhostBtn onClick={() => void refresh()}>{zh ? '重试读取' : 'Retry'}</GhostBtn>
              </div>
            </div>
          )}
          {!loading && configured && projects.length === 0 && !listError && (
            <div className="border border-line p-5">
              <p className="text-sm">
                {zh
                  ? '链上还没有认购项目。第一个项目由创建者发起，募满自动在 flap 发射毕业。'
                  : 'No presale projects on-chain yet. The first one is created by a creator; when filled it auto-launches and graduates on flap.'}
              </p>
              <div className="mt-4">
                <PrimaryBtn onClick={() => setSection('create')}>
                  {zh ? '创建第一个认购' : 'Create the first presale'}
                </PrimaryBtn>
              </div>
            </div>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            {projects.map((p) => {
              const pct =
                p.target > 0n ? Math.min(100, Number((p.poolRaised * 10000n) / p.target) / 100) : 0;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedId(p.id)}
                  className={`border p-4 text-left ${project?.id === p.id ? 'border-accent' : 'border-line'}`}
                >
                  <span className="flex items-center gap-3">
                    {p.image && <img src={p.image} alt="" className="h-10 w-10 object-cover" />}
                    <span>
                      <b>
                        {p.name} ({p.symbol})
                      </b>{' '}
                      <span className="font-mono text-[12px] text-muted">
                        #{p.id} · {stateLabel(p)}
                      </span>
                    </span>
                  </span>
                  <span className="mt-2 block text-sm text-muted">
                    {fmt(p.poolRaised, quoteDecimals(p), 4)} / {fmt(p.target, quoteDecimals(p), 4)}{' '}
                    {quoteSymbol(p)} · {pct.toFixed(1)}%
                  </span>
                  <span className="mt-2 block h-2 border border-line">
                    <span className="block h-full bg-[var(--accent,#c82e22)]" style={{ width: `${pct}%` }} />
                  </span>
                  <span className="mt-2 block">{p.asset ? assetBadge(p.asset) : null}</span>
                </button>
              );
            })}
          </div>

          {project && (
            <div className="mt-6 border border-line p-4 md:p-5">
              <h3 className="text-lg font-bold">
                {project.name} ({project.symbol}){' '}
                <span className="font-mono text-[12px] text-muted">
                  #{project.id} · {stateLabel(project)}
                </span>
              </h3>
              {project.description && <p className="mt-1 text-sm text-muted">{project.description}</p>}
              <p className="mt-2 font-mono text-[12px] text-muted break-all">
                {zh ? '配对资产' : 'Pair'}: {quoteSymbol(project)} {project.quoteToken} ·{' '}
                {zh ? '份额币' : 'Share token'}: {project.shareToken}
                {project.flapToken && (
                  <>
                    {' '}· flap: {project.flapToken}
                  </>
                )}
              </p>
              <p className="mt-1 text-sm">
                {zh ? '已募' : 'Raised'} {fmt(project.poolRaised, quoteDecimals(project), 4)} /{' '}
                {fmt(project.target, quoteDecimals(project), 4)} {quoteSymbol(project)} ·{' '}
                {zh ? '截止' : 'Deadline'}{' '}
                {new Date(project.deadline * 1000).toLocaleString(zh ? 'zh-CN' : 'en-US')}
              </p>
              <p className="mt-1 text-sm">
                {zh ? '我的无名份额' : 'My unnamed shares'}: <b>{fmt(shieldedShares)}</b> ·{' '}
                {zh ? '公开钱包份额' : 'Public wallet shares'}: <b>{fmt(publicShares)}</b>
              </p>
              {project.asset && <div className="mt-2">{assetBadge(project.asset)}</div>}

              {project.state === 'open' && privacyPathFor(project).enabled && (
                <div className="mt-5 border-t border-line pt-4">
                  <label className={labelCls}>
                    {zh ? '隐私认购（花隐私 BNB）' : 'Privacy subscribe (spend Shielded BNB)'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {['0.01', '0.05', '0.1', '0.5', '1'].map((v) => (
                      <button key={v} type="button" className={secBtn(subAmt === v)} onClick={() => setSubAmt(v)}>
                        {v}
                      </button>
                    ))}
                  </div>
                  <input
                    className={`${inputCls} mt-2`}
                    inputMode="decimal"
                    value={subAmt}
                    onChange={(e) => setSubAmt(e.target.value)}
                    aria-label={zh ? '认购金额 BNB' : 'Subscribe amount BNB'}
                  />
                  <p className="mt-2 text-sm text-muted">
                    {zh
                      ? '最小认购 0.01 BNB（精确凑满最后一笔除外）。票据面额封顶 1.0 BNB：超过封顶自动拆多笔认购，每张份额票据不超过 1.0。协议 1% + 创建者 0.2%，入池 98.8%。'
                      : 'Min 0.01 BNB (except exact-fill final tranche). Note cap 1.0 BNB: larger subscribes split into tranches, each share note ≤1.0. Protocol 1% + creator 0.2%; 98.8% enters the pool.'}
                  </p>
                  {subSplit && (
                    <p className="mt-1 text-sm">
                      {zh ? '入池份额' : 'Pool shares'} ≈ {fmt(subSplit.poolIn)}
                      {subTranches && subTranches.length > 1
                        ? zh
                          ? ` · 拆 ${subTranches.length} 笔`
                          : ` · ${subTranches.length} tranches`
                        : ''}
                      {!subTranches && subGross > 0n
                        ? zh
                          ? ' · 金额不合规（低于最小/超过剩余池额）'
                          : ' · amount not allowed (below min / exceeds remaining)'
                        : ''}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-3">
                    <PrimaryBtn onClick={onSubscribe}>
                      {busy === 'subscribe' ? '…' : zh ? '无名认购' : 'Subscribe unnamed'}
                    </PrimaryBtn>
                  </div>
                  <label className={labelCls}>{zh ? '隐私 BNB 不够？先存款' : 'Need Shielded BNB? Deposit'}</label>
                  <div className="flex flex-wrap gap-3">
                    <input
                      className="w-40 bg-recessed border border-line px-3 py-3 text-base min-h-[48px] outline-none focus:border-accent"
                      inputMode="decimal"
                      value={depositAmt}
                      onChange={(e) => setDepositAmt(e.target.value)}
                      aria-label={zh ? '存款金额 BNB' : 'Deposit amount BNB'}
                    />
                    <GhostBtn
                      onClick={() =>
                        requireReady() &&
                        run('deposit', async () => {
                          const res = await shieldDeposit(depositAmt);
                          return `+${depositAmt} ${zh ? '隐私 BNB' : 'Shielded BNB'} · ${res.txHash.slice(0, 10)}…`;
                        })
                      }
                    >
                      {zh ? '存款' : 'Deposit'}
                    </GhostBtn>
                  </div>
                </div>
              )}

              {project.state === 'open' && !privacyPathFor(project).enabled && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-sm">
                    {zh
                      ? `该配对资产（${quoteSymbol(project)}）的 Pancake WBNB 直连池深度待核查，隐私认购暂禁用，不假装全通。核查通过后才开放隐私路径；现在只能走公开认购。`
                      : `Pancake WBNB direct-pair depth for ${quoteSymbol(project)} is unchecked, so privacy subscribe is disabled — not presented as working. Only the public path is available for now.`}
                  </p>
                  <p className="mt-2 text-sm font-semibold" style={{ color: RED }}>
                    {zh
                      ? '公开认购不隐私：公开钱包直接付配对资产，付款地址、金额、份额全公开。协议 1% + 创建者 0.2% 以配对资产切分。'
                      : 'Public subscribe is NOT private: your public wallet pays the pair asset; address, amount and shares are all public. Protocol 1% + creator 0.2% are cut in the pair asset.'}
                  </p>
                  <label className={labelCls}>
                    {zh ? '公开认购金额' : 'Public subscribe amount'} ({quoteSymbol(project)}) ·{' '}
                    {zh ? '最小' : 'min'} {fmt(project.minSubscribeQuote, quoteDecimals(project))}{' '}
                    {quoteSymbol(project)}
                  </label>
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={pubAmt}
                    onChange={(e) => setPubAmt(e.target.value)}
                    aria-label={zh ? '公开认购金额' : 'Public subscribe amount'}
                  />
                  <label className="mt-3 flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={pubAck}
                      onChange={(e) => setPubAck(e.target.checked)}
                      className="mt-1 h-5 w-5"
                    />
                    <span>
                      {zh
                        ? '我知道公开认购不隐私，地址与金额链上公开。'
                        : 'I understand public subscribe is not private; address and amount are on-chain.'}
                    </span>
                  </label>
                  <div className="mt-3">
                    <PrimaryBtn onClick={onPublicSubscribe}>
                      {busy === 'pub-sub' ? '…' : zh ? '公开认购（不隐私）' : 'Public subscribe (not private)'}
                    </PrimaryBtn>
                  </div>
                </div>
              )}

              {(project.state === 'open' || project.state === 'expired') && (
                <div className="mt-5 border-t border-line pt-4">
                  <label className={labelCls}>
                    {zh ? '退出份额（发射前/到期退款）' : 'Exit shares (pre-launch / expired refund)'}
                  </label>
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={exitAmt}
                    onChange={(e) => setExitAmt(e.target.value)}
                    aria-label={zh ? '退出份额' : 'Exit shares'}
                  />
                  <p className="mt-2 text-sm text-muted">
                    {zh
                      ? '无名退出走隐私池，退回隐私 BNB，协议收 1% 退出费；入场协议费与创建者费不退。到期未募满退款含未领创建者费按份额分。公开份额退出同样扣 1%。'
                      : 'Unnamed exit returns Shielded BNB minus the 1% protocol exit fee; entry fees are sunk. Expired-unfilled refunds include unflushed creator fees pro-rata. Public exit also pays 1%.'}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-3">
                    {privacyPathFor(project).enabled && (
                      <GhostBtn onClick={onExit}>{zh ? '无名退出' : 'Exit unnamed'}</GhostBtn>
                    )}
                    <GhostBtn onClick={onPublicExitOrClaim}>
                      {zh ? '公开份额退出' : 'Exit public shares'}
                    </GhostBtn>
                  </div>
                </div>
              )}

              {project.state === 'full' && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-sm">
                    {zh
                      ? '已募满。任何人可触发发射：整池在 flap 原子首买毕业，份额按比例兑换。'
                      : 'Filled. Anyone can trigger launch: the whole pool atomically first-buys and graduates on flap; shares redeem pro-rata.'}
                  </p>
                  <div className="mt-3">
                    <PrimaryBtn
                      onClick={() =>
                        requireWallet() &&
                        run('launch', async () => {
                          const res = await flapLaunch({ walletProvider: walletProvider!, project });
                          return res.txHash.slice(0, 10) + '…';
                        })
                      }
                    >
                      {busy === 'launch' ? '…' : zh ? '触发发射' : 'Trigger launch'}
                    </PrimaryBtn>
                  </div>
                </div>
              )}

              {project.launched && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-sm">
                    {zh
                      ? '已发射。无名份额按分拆 + 随机延迟兑换成无名持仓（v1，不等 ZK；ZK 份额兑换放二期）。单笔兑换封顶 1.0 BNB 等值份额。每笔金额与时间链上公开，分拆只弱化与认购金额/时间的对应。'
                      : 'Launched. Unnamed shares redeem via split + random delay into an unnamed position (v1, no ZK; ZK redemption is phase 2). Each redemption is capped at 1.0 BNB-equivalent shares. Tranche amounts/times are public; splitting only weakens correlation.'}
                  </p>
                  {maxRedeem > 0n && (
                    <p className="mt-1 text-sm text-muted">
                      {zh ? '单笔兑换上限' : 'Per-redemption cap'}: {fmt(maxRedeem)}{' '}
                      {zh ? '份额' : 'shares'}
                    </p>
                  )}
                  {redeemPlan && (
                    <div className="mt-3 space-y-2">
                      {redeemPlan.tranches.map((t, i) => {
                        const shares = BigInt(t.sharesWei);
                        const done = redeemDone[`${project.id}-${i}`];
                        const overCap = maxRedeem > 0n && shares > maxRedeem;
                        return (
                          <div key={i} className="flex flex-wrap items-center gap-3 border border-line p-3">
                            <span className="text-sm">
                              #{i + 1} · {fmt(shares)} {zh ? '份额' : 'shares'} ·{' '}
                              {zh ? '建议等待' : 'suggested wait'} {fmtDelay(t.delaySec, locale)}
                              {overCap
                                ? zh
                                  ? ' · 超单笔上限，需再拆'
                                  : ' · over per-redemption cap'
                                : ''}
                            </span>
                            <GhostBtn
                              onClick={() => !done && !overCap && onRedeemTranche(i, shares)}
                            >
                              {done
                                ? zh
                                  ? '已兑换'
                                  : 'Redeemed'
                                : busy === `redeem-${i}`
                                  ? '…'
                                  : zh
                                    ? '兑换这一笔'
                                    : 'Redeem this tranche'}
                            </GhostBtn>
                          </div>
                        );
                      })}
                      <p className="text-sm text-muted">
                        {zh
                          ? '页面不自动排队：按建议等待逐笔点兑换，关掉页面计划不保留（份额仍在票据库）。兑换需要少量隐私 BNB 作粉尘（0.0001）。'
                          : 'No auto-queue: redeem tranche by tranche after the suggested waits; closing the page drops the plan (shares stay in your vault). Each redemption spends 0.0001 Shielded BNB dust.'}
                      </p>
                    </div>
                  )}
                  <label className={labelCls}>{zh ? '公开份额兑换' : 'Redeem public shares'}</label>
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={exitAmt}
                    onChange={(e) => setExitAmt(e.target.value)}
                    aria-label={zh ? '公开兑换份额' : 'Public redeem shares'}
                  />
                  <div className="mt-3 flex flex-wrap gap-3">
                    <GhostBtn onClick={onPublicExitOrClaim}>
                      {zh ? '公开兑换到钱包（不隐私）' : 'Claim to wallet (not private)'}
                    </GhostBtn>
                    <GhostBtn
                      onClick={() =>
                        requireReady() &&
                        run('flush', async () => {
                          const res = await flapFlushCreatorFees({
                            walletProvider: walletProvider!,
                            project,
                            cfg,
                          });
                          return res.bnbAmount > 0n
                            ? `${zh ? '创建者费' : 'Creator fees'} ${fmt(res.bnbAmount)} BNB${
                                res.noteImported
                                  ? zh
                                    ? '，已进票据库'
                                    : ', imported to vault'
                                  : zh
                                    ? '，本机无创建者密钥，未导入'
                                    : ', no creator key on this device'
                              }`
                            : zh
                              ? '暂无可领创建者费'
                              : 'No creator fees pending';
                        })
                      }
                    >
                      {zh ? '领创建者费（进隐私票据）' : 'Flush creator fees (to shielded note)'}
                    </GhostBtn>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {section === 'create' && (
        <div className="mt-6 max-w-[720px]">
          <p className="text-sm">
            {zh
              ? '创建由你的钱包签名发送，发送地址链上可见；认购者无名。参数锁定不可改：配对资产、毕业目标、截止时间。募满自动在 flap 发射毕业，无税币。协议 1% + 创建者 0.2%（创建者费发射后进你的隐私票据）。'
              : 'Creation is signed and sent by your wallet, so the sender is visible on-chain; subscribers stay unnamed. Pair asset, graduation target and deadline lock forever. When filled it auto-launches and graduates on flap as a no-tax token. Protocol 1% + creator 0.2% (creator fees land in your shielded note after launch).'}
          </p>
          <label className={labelCls}>{zh ? '币名' : 'Name'}</label>
          <input className={inputCls} value={cName} onChange={(e) => setCName(e.target.value)} maxLength={64} />
          <label className={labelCls}>{zh ? '符号' : 'Symbol'}</label>
          <input className={inputCls} value={cSymbol} onChange={(e) => setCSymbol(e.target.value)} maxLength={16} />
          <label className={labelCls}>{zh ? '简介' : 'Description'}</label>
          <input className={inputCls} value={cDesc} onChange={(e) => setCDesc(e.target.value)} />
          <label className={labelCls}>{zh ? '头像（必填，存 IPFS）' : 'Avatar (required, IPFS)'}</label>
          <div className="flex flex-wrap items-center gap-3">
            {avatarPreview && <img src={avatarPreview} alt="" className="h-14 w-14 object-cover" />}
            <label className="cursor-pointer border border-line px-4 py-3 font-mono text-[13px] font-semibold">
              {avatarBusy ? '…' : zh ? '选图片' : 'Pick image'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => void onAvatarFile(e.target.files?.[0])}
              />
            </label>
            {avatarMeta && <span className="font-mono text-[12px] text-muted">meta: {avatarMeta.cid.slice(0, 18)}…</span>}
          </div>
          {avatarErr && <p className="mt-2 text-sm" style={{ color: RED }}>{avatarErr}</p>}
          <label className={labelCls}>{zh ? '配对资产（59 个可选）' : 'Pair asset (59 options)'}</label>
          <select
            className={inputCls}
            value={cAsset}
            onChange={(e) => setCAsset(e.target.value)}
            aria-label={zh ? '配对资产' : 'Pair asset'}
          >
            {PAIR_ASSETS.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.symbol} · {a.category === 'crypto' ? (zh ? '加密' : 'Crypto') : 'RWA'}
                {a.symbol !== 'BNB' ? (zh ? ' · 隐私深度待核查' : ' · privacy depth unchecked') : ''}
                {a.postLaunchTradePending ? (zh ? ' · 发射后买卖待验' : ' · post-launch unverified') : ''}
              </option>
            ))}
          </select>
          <div className="mt-2">{assetBadge(createAsset)}</div>
          <p className="mt-2 text-sm text-muted">
            {createAsset.symbol === 'BNB'
              ? zh
                ? '毕业目标 16.21 BNB（合约默认，含缓冲；超额按份额退）。'
                : 'Graduation target 16.21 BNB (contract default with buffer; excess refunds pro-rata).'
              : zh
                ? `毕业目标约 ${fmtPairAmount(graduationTarget(createAsset))} ${createAsset.symbol}（列表数字按 2026-12-22 flap 参数快照估算；创建时会重读 flap 现行参数并锁定，读不到就中止创建、不用旧快照。非 BNB 隐私认购深度待核查、暂禁用，认购走公开路径）。`
                : `Graduation target ≈${fmtPairAmount(graduationTarget(createAsset))} ${createAsset.symbol} (list figure is a 2026-12-22 flap snapshot estimate; creation re-reads flap's current parameters and locks those — if that read fails, creation aborts instead of using the old snapshot. Non-BNB privacy subscribe is depth-unchecked/disabled; subscribing is public-path only).`}
          </p>
          <label className={labelCls}>{zh ? '认购时长（天）' : 'Duration (days)'}</label>
          <div className="flex flex-wrap gap-2">
            {[1, 3, 7, 14, 30].map((d) => (
              <button key={d} type="button" className={secBtn(cDays === d)} onClick={() => setCDays(d)}>
                {d}
                {zh ? ' 天' : 'd'}
              </button>
            ))}
          </div>
          <div className="mt-5">
            <PrimaryBtn onClick={onCreate}>
              {busy === 'create' ? '…' : zh ? '创建认购（钱包签名）' : 'Create presale (wallet-signed)'}
            </PrimaryBtn>
          </div>
          {!privacyWired && (
            <p className="mt-3 text-sm text-accent">
              {zh ? '隐私通道未注册，创建禁用。' : 'Privacy channel not registered; creation disabled.'}
            </p>
          )}
        </div>
      )}

      {section === 'assets' && (
        <div className="mt-6">
          <p className="text-sm text-muted">
            {zh
              ? 'flap 主网启用配对资产 59 个（加密 12 + RWA 47，2026-12-22 逐个核对 Portal 配置）。非 BNB 资产的 Pancake WBNB 直连池深度未逐个核查，隐私路径全部标待核查并禁用；核查通过的资产才会开放。7 个资产发射后买卖待验。'
              : '59 pair assets enabled on flap mainnet (12 crypto + 47 RWA, checked against Portal config 2026-12-22). Pancake WBNB direct-pair depth is not yet verified per non-BNB asset, so every non-BNB privacy path is labelled unchecked and disabled until verified. 7 assets have unverified post-launch trading.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {(
              [
                ['all', zh ? '全部 59' : 'All 59'],
                ['crypto', zh ? '加密 12' : 'Crypto 12'],
                ['rwa', 'RWA 47'],
              ] as const
            ).map(([c, label]) => (
              <button
                key={c}
                type="button"
                className={secBtn(assetCat === c)}
                onClick={() => {
                  setAssetCat(c);
                  setAssetPage(0);
                }}
              >
                {label}
              </button>
            ))}
            <input
              className="min-h-[40px] border border-line bg-recessed px-3 py-2 text-base outline-none focus:border-accent"
              placeholder={zh ? '搜符号/地址' : 'Search symbol/address'}
              value={assetQuery}
              onChange={(e) => {
                setAssetQuery(e.target.value);
                setAssetPage(0);
              }}
              aria-label={zh ? '搜资产' : 'Search assets'}
            />
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {pageAssets.map((a) => (
              <div key={a.symbol} className="border border-line p-4">
                <b>{a.symbol}</b>{' '}
                <span className="font-mono text-[12px] text-muted">
                  {a.category === 'crypto' ? (zh ? '加密' : 'Crypto') : 'RWA'} · {a.decimals} decimals
                </span>
                <p className="mt-1 font-mono text-[12px] text-muted break-all">{a.address}</p>
                <p className="mt-1 text-sm">
                  {zh ? '毕业目标约' : 'Graduation target ≈'} {fmtPairAmount(graduationTarget(a))} {a.symbol}
                  <span className="text-muted">
                    {' '}
                    ({zh ? '参数快照估算' : 'snapshot estimate'})
                  </span>
                </p>
                <div className="mt-2">{assetBadge(a)}</div>
              </div>
            ))}
            {pageAssets.length === 0 && (
              <p className="text-sm text-muted">{zh ? '没有匹配资产。' : 'No matching assets.'}</p>
            )}
          </div>
          <div className="mt-4 flex items-center gap-3">
            <GhostBtn onClick={() => setAssetPage(Math.max(0, assetPage - 1))}>
              {zh ? '上一页' : 'Prev'}
            </GhostBtn>
            <span className="font-mono text-sm">
              {assetPage + 1} / {assetPages}
            </span>
            <GhostBtn onClick={() => setAssetPage(Math.min(assetPages - 1, assetPage + 1))}>
              {zh ? '下一页' : 'Next'}
            </GhostBtn>
          </div>
        </div>
      )}

      {section === 'docs' && (
        <div className="mt-6 max-w-[820px] space-y-3 text-sm md:text-base">
          {(zh
            ? [
                '认购：花隐私 BNB 认购份额，谁认购、持仓无名；单笔金额与时间公开。最小认购 0.01 BNB，票据面额封顶 1.0 BNB（大额拆多笔）。协议 1% + 创建者 0.2%，入池 98.8%。',
                '募满自动在 flap 发射毕业（无税币，尾号 8888）；任何人可触发发射。超额部分按份额退。',
                '兑换：发射后份额分拆 + 随机延迟兑换成无名持仓，单笔封顶 1.0 BNB 等值；ZK 份额兑换放二期，v1 没有。',
                '退出：发射前可退出退隐私 BNB（扣 1% 退出费）；到期未募满退款含未领创建者费按份额分。凑满后退出锁定，直到发射或宽限期过。',
                '非 BNB 配对：59 个资产可选。隐私认购需要 Pancake WBNB 直连池换汇，深度未逐个核查前隐私路径禁用、标注待核查；公开认购不隐私（地址金额全公开）。7 个资产发射后买卖待验。',
                '创建由钱包签名发送，发送地址可见；参数锁定不可改。凭证/票据库丢失 = 份额无法找回。',
              ]
            : [
                'Subscribe with Shielded BNB for shares; who subscribed and positions stay unnamed, single-trade amounts/times are public. Min 0.01 BNB, note cap 1.0 BNB (split larger subscribes). Protocol 1% + creator 0.2%; 98.8% enters the pool.',
                'When filled it auto-launches and graduates on flap (no-tax token, 8888 suffix); anyone can trigger launch. Excess refunds pro-rata.',
                'Redeem after launch via split + random delay into an unnamed position, capped at 1.0 BNB-equivalent per redemption; ZK redemption is phase 2, not in v1.',
                'Exit pre-launch back to Shielded BNB (1% exit fee); expired-unfilled refunds include unflushed creator fees pro-rata. Exits lock once full until launch or grace expiry.',
                'Non-BNB pairs: 59 assets selectable. Privacy subscribe needs a Pancake WBNB direct pair for conversion; until depth is verified per asset the privacy path stays disabled and labelled unchecked. Public subscribe is not private. 7 assets have unverified post-launch trading.',
                'Creation is wallet-signed and the sender is visible; parameters lock forever. Losing your note vault means losing your shares.',
              ]
          ).map((line, i) => (
            <p key={i} className="border-l-2 border-line pl-3">
              {line}
            </p>
          ))}
        </div>
      )}
    </div>
  );
};
