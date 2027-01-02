import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { formatEther, formatUnits, parseUnits } from 'ethers';
import type {
  BlindPool,
  BlindTrade,
  Eip1193Provider,
  IndexerStatus,
  Locale,
  NetworkNodeConfig,
  RouteView,
  ShieldedAccount,
  ShieldedPosition,
  ThemeId,
  TickerEvent,
  ToastItem,
  WalletProviderInfo,
} from '@/types/protocol';
import {
  POOL_CHAINS,
  TOTAL_SUPPLY,
  getRuntimeConfig,
  getSelectedChainId,
  networkForChain,
  platformDescriptor,
  setSelectedChainId,
  type PoolChainId,
  type PoolDescriptor,
  type ProtocolRuntimeConfig,
} from '@/adapters/config';
import {
  getProvider,
  probeNode,
  probeRelayers,
  type FactoryCoin,
  type PoolChainState,
  type RawTrade,
} from '@/adapters/chain';
import { prefetchArtifacts } from '@/adapters/artifacts';
import {
  fetchShieldLeaves,
  fetchShieldState,
  reconcileShieldIndices,
  shieldBalances,
  shieldDeposit as shieldRouterDeposit,
  shieldWithdraw as shieldRouterWithdraw,
  type ShieldPoolState,
} from '@/adapters/shieldRouter';
import {
  addNoteVaultUnlockMethod,
  decryptAndImportBackup,
  importTgCredential,
  type TgCredentialImportResult,
  encryptBackup,
  flushVaultPersist,
  freshOriginCommitment,
  getVaultPersistError,
  getVaultStatus,
  getVaultWraps,
  loadShieldNotes,
  loadShieldPending,
  lockNoteVault,
  originSecretFor,
  setupNoteVault,
  subscribeVault,
  unlockNoteVaultWithPasskey,
  unlockNoteVaultWithPassword,
  type VaultStatus,
} from '@/adapters/notes';
import type { VaultWrap } from '@/adapters/noteVault';
import {
  validateCoinParams,
  type CreateCoinParams,
  type ProgressFn,
} from '@/adapters/prover';
import { connectInjectedWallet, switchToChain } from '@/lib/wallet';
import { shieldNoteChainId } from '@/adapters/notes';
import { downloadJson } from '@/lib/crypto';

export interface OrderParams {
  side: 'buy' | 'sell';
  amount: string;
  slippagePct: number;
  selfSubmit: boolean;
  onProgress?: ProgressFn;
}

interface AppContextValue {
  /** Selected privacy-pool chain: 56 BSC / 196 X Layer (97 testnet build). */
  chainId: PoolChainId;
  poolChains: readonly PoolChainId[];
  setChainId: (chainId: PoolChainId) => Promise<void>;
  /** Runtime config for the selected chain (relayer list applied). */
  cfg: ProtocolRuntimeConfig;
  nativeSymbol: string;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  route: RouteView;
  navigate: (view: RouteView, poolSymbol?: string) => void;
  /** Configured privacy pool; chain fields null until read succeeds. */
  pool: BlindPool;
  selectedPool: PoolDescriptor;
  selectPool: (descriptor: PoolDescriptor) => void;
  /** Factory registry coins (newest first, latest 50) + total count. */
  factoryCoins: FactoryCoin[];
  factoryTotal: number | null;
  factoryError: string | null;
  chainState: PoolChainState | null;
  chainError: string | null;
  trades: BlindTrade[];
  rawTrades: RawTrade[];
  positions: ShieldedPosition[];
  tickerEvents: TickerEvent[];
  account: ShieldedAccount | null;
  walletProvider: Eip1193Provider | null;
  connectWallet: (wallet: WalletProviderInfo) => Promise<void>;
  disconnectWallet: () => void;
  walletModalOpen: boolean;
  setWalletModalOpen: (open: boolean) => void;
  /** Local unspent Shielded BNB balance in the ShieldRouter pool. */
  shieldedBnbBalance: number;
  /** Number of distinct token positions held as ShieldRouter notes. */
  tokenBalance: number;
  /** Back-compat alias of tokenBalance. */
  genesisBalance: number;
  noteCount: number;
  /** Unspent shield notes across ALL chains — what the encrypted
   *  backup actually contains (noteCount is current-chain only). */
  backupNoteCount: number;
  pendingOpCount: number;
  /** Public native balance of the connected wallet; null when not connected. */
  publicBnbBalance: number | null;
  executeOrder: (
    params: OrderParams
  ) => Promise<{ txHash: string; amountOut: number | null; miningReward: number | null; airdropReward: number | null }>;
  shieldDeposit: (amountBnb: string) => Promise<{ txHash: string; netShieldedBnb: number }>;
  unshieldWithdraw: (
    amountShieldedBnb: string,
    recipient: string,
    selfSubmit: boolean,
    onProgress?: ProgressFn
  ) => Promise<{ txHash: string; netBnb: number }>;
  /** Studio: wallet-signed CoinFactory.createCoin; switches to the new pool. */
  createCoin: (params: CreateCoinParams) => Promise<{ txHash: string; descriptor: PoolDescriptor }>;
  claimDividend: (selfSubmit: boolean) => Promise<{ txHash: string; claim: number | null }>;
  /** Permissionless bucket execution with the connected wallet:
   *  platform buyback-burn / standard sweep / airdrop buyback. */
  executeProtocolAction: (
    action: 'buybackBurn' | 'sweepBuyback' | 'airdropBuyback'
  ) => Promise<{ txHash: string }>;
  validateCoin: (params: CreateCoinParams) => string | null;
  exportEncryptedBackup: (password: string) => Promise<void>;
  importEncryptedBackup: (file: File, password: string) => Promise<{ added: number; total: number }>;
  importTgCredential: (text: string) => Promise<TgCredentialImportResult>;
  /** Encrypted-at-rest note vault (Passkey PRF / lock password). */
  vaultStatus: VaultStatus;
  vaultWraps: VaultWrap[];
  vaultPersistError: string | null;
  vaultGateOpen: boolean;
  setVaultGateOpen: (open: boolean) => void;
  setupVault: (opts: { usePasskey: boolean; password?: string }) => Promise<{ migratedNotes: number }>;
  unlockVaultWithPassword: (password: string) => Promise<void>;
  unlockVaultWithPasskey: () => Promise<void>;
  lockVault: () => void;
  addVaultUnlockMethod: (kind: 'passkey' | 'password', password?: string) => Promise<void>;
  /** 3-step onboarding guide visibility (first visit / reopened). */
  onboardingOpen: boolean;
  setOnboardingOpen: (open: boolean) => void;
  prefetchProof: (kind: 'spend' | 'withdraw') => void;
  indexerNodes: NetworkNodeConfig[];
  relayerNodes: NetworkNodeConfig[];
  selectedIndexerId: string;
  setSelectedIndexerId: (id: string) => void;
  selectedRelayerId: string;
  setSelectedRelayerId: (id: string) => void;
  activeIndexerUrl: string;
  activeRelayerUrl: string;
  addCustomNode: (kind: 'indexer' | 'relayer', url: string) => void;
  removeCustomNode: (kind: 'indexer' | 'relayer', id: string) => void;
  /** Ordered relayer URLs for submission: preferred first, then failover. */
  relayerUrls: string[];
  indexerStatus: IndexerStatus;
  refresh: () => Promise<void>;
  toasts: ToastItem[];
  pushToast: (kind: ToastItem['kind'], title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const THEME_STORAGE_KEY = 'unnamed_theme_v1';
const LOCALE_STORAGE_KEY = 'unnamed_locale_v1';
export const ONBOARDING_STORAGE_KEY = 'unnamed.onboarding.v1';
const NODES_STORAGE_KEY = 'unnamed.nodes.v1';
const POOL_STORAGE_KEY = 'unnamed.selectedPool.v1';

interface StoredNodes {
  indexerUrls: string[];
  relayerUrls: string[];
  selectedIndexerUrl?: string;
  selectedRelayerUrl?: string;
}
function loadStoredNodes(): StoredNodes {
  try {
    const raw = localStorage.getItem(NODES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredNodes>;
      return {
        indexerUrls: Array.isArray(parsed.indexerUrls) ? parsed.indexerUrls : [],
        relayerUrls: Array.isArray(parsed.relayerUrls) ? parsed.relayerUrls : [],
        selectedIndexerUrl: parsed.selectedIndexerUrl,
        selectedRelayerUrl: parsed.selectedRelayerUrl,
      };
    }
  } catch {
    /* storage unavailable */
  }
  return { indexerUrls: [], relayerUrls: [] };
}
function seedNodes(kind: 'indexer' | 'relayer', seedUrls: string[], stored: string[]): NetworkNodeConfig[] {
  const urls = [...seedUrls];
  for (const u of stored) {
    // Drop the retired same-origin /relay-api proxy saved by older
    // versions: it 403s and masked the main relayer's real error.
    if (kind === 'relayer' && /\/relay-api\/?$/.test(u)) continue;
    // Drop the old built-in localhost indexer seed saved by older
    // versions: production must not probe the visitor's 127.0.0.1.
    if (kind === 'indexer' && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(u)) continue;
    if (u && !urls.includes(u)) urls.push(u);
  }
  return urls.map((url, i) => ({
    id: `${kind}-${i}-${url}`,
    label:
      i < seedUrls.length
        ? kind === 'indexer'
          ? 'Configured indexer'
          : `Relayer ${i + 1} (configured)`
        : `Custom (${url.replace(/^https?:\/\//, '').slice(0, 28)})`,
    url,
    latencyMs: null,
    healthy: null,
    operator: i < seedUrls.length ? ('local' as const) : ('custom' as const),
  }));
}
function initialSelectedPool(chainId: number): PoolDescriptor {
  // One pool per chain: that chain's ShieldRouter (adapters/config.ts).
  // Any stored/hash pool selection from older versions is ignored on
  // purpose: deposits must never land in a retired pool.
  return platformDescriptor(getRuntimeConfig(chainId));
}

function parseHashRoute(): RouteView {
  // Strip the query first: deep links look like
  // '#/trade?action=buy&token=0x…&amount=0.01&chain=bsc' and the
  // params are consumed by TradePanel, not by the router.
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0].trim();
  const parts = raw.split('/').filter(Boolean);
  if (parts[0] === 'trade') return 'trade';
  // '#/dual' retired 2026-12-25: falls through to product home.
  if (parts[0] === 'launch') return 'launch';
  if (parts[0] === 'quantum') return 'quantum';
  if (parts[0] === 'deposit' || parts[0] === 'bridge' || parts[0] === 'shield') return 'deposit';
  if (parts[0] === 'tg' || parts[0] === 'telegram' || parts[0] === 'bot') return 'tg';
  if (parts[0] === 'docs' || parts[0] === 'whitepaper' || parts[0] === 'paper') return 'docs';
  if (parts[0] === 'burn') return 'burn';
  if (parts[0] === 'compare' || parts[0] === 'vs') return 'compare';
  // Home + known legacy routes land on product; anything else is a
  // real 404 so mistyped/shared links don't silently look like home.
  if (
    !parts[0] ||
    ['product', 'home', 'dual', 'terminal', 'studio', 'vault', 'pool'].includes(parts[0])
  )
    return 'product';
  return 'notfound';
}

const weiToNum = (wei: bigint): number => Number(formatEther(wei));

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dossier' || saved === 'instrument' || saved === 'darkroom'
      ? saved
      : 'dossier';
  });
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    return saved === 'en' || saved === 'zh' ? saved : 'en';
  });
  const [route, setRoute] = useState<RouteView>(() => parseHashRoute());
  const [chainId, setChainIdState] = useState<PoolChainId>(() => getSelectedChainId());
  const chainIdRef = useRef(chainId);
  chainIdRef.current = chainId;

  const [selectedPool, setSelectedPool] = useState<PoolDescriptor>(() =>
    initialSelectedPool(getSelectedChainId())
  );
  const selectedPoolRef = useRef(selectedPool);
  selectedPoolRef.current = selectedPool;
  const [factoryCoins, setFactoryCoins] = useState<FactoryCoin[]>([]);
  const [factoryTotal, setFactoryTotal] = useState<number | null>(null);
  const [factoryError, setFactoryError] = useState<string | null>(null);
  const [chainState, setChainState] = useState<PoolChainState | null>(null);
  const [shieldState, setShieldState] = useState<ShieldPoolState | null>(null);
  const [chainError, setChainError] = useState<string | null>(null);
  const [rawTrades, setRawTrades] = useState<RawTrade[]>([]);
  const [indexerStatus, setIndexerStatus] = useState<IndexerStatus>({
    syncedBlock: null,
    headBlock: null,
    totalPoolNotes: null,
    merkleRoot: null,
    isScanning: false,
    lastSyncedAt: null,
    source: 'none',
    error: null,
  });

  const [account, setAccount] = useState<ShieldedAccount | null>(null);
  const [walletProvider, setWalletProvider] = useState<Eip1193Provider | null>(null);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [publicBnbBalance, setPublicBnbBalance] = useState<number | null>(null);
  const [notesVersion, setNotesVersion] = useState(0);
  const bumpNotes = useCallback(() => setNotesVersion((v) => v + 1), []);

  // Encrypted note vault: status/wraps/persist-error mirrored into React.
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>(() => getVaultStatus());
  const [vaultWraps, setVaultWraps] = useState<VaultWrap[]>(() => getVaultWraps());
  const [vaultPersistError, setVaultPersistError] = useState<string | null>(null);
  const [vaultGateOpen, setVaultGateOpen] = useState<boolean>(() => {
    const st = getVaultStatus();
    return st === 'locked' || st === 'legacy-plaintext';
  });
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => {
    try {
      return !localStorage.getItem(ONBOARDING_STORAGE_KEY);
    } catch {
      return false;
    }
  });
  useEffect(
    () =>
      subscribeVault(() => {
        setVaultStatus(getVaultStatus());
        setVaultWraps(getVaultWraps());
        setVaultPersistError(getVaultPersistError());
        bumpNotes();
      }),
    [bumpNotes]
  );

  const [storedNodes] = useState<StoredNodes>(() => loadStoredNodes());
  const [indexerNodes, setIndexerNodes] = useState<NetworkNodeConfig[]>(() => {
    const bscCfg = getRuntimeConfig(POOL_CHAINS.includes(56) ? 56 : POOL_CHAINS[0]);
    return seedNodes('indexer', bscCfg.indexerUrl ? [bscCfg.indexerUrl] : [], storedNodes.indexerUrls);
  });
  const [relayerNodes, setRelayerNodes] = useState<NetworkNodeConfig[]>(() => {
    const bscCfg = getRuntimeConfig(POOL_CHAINS.includes(56) ? 56 : POOL_CHAINS[0]);
    return seedNodes('relayer', bscCfg.relayerUrls, storedNodes.relayerUrls);
  });
  const [selectedIndexerId, setSelectedIndexerId] = useState<string>(
    () =>
      indexerNodes.find((n) => n.url === storedNodes.selectedIndexerUrl)?.id ||
      indexerNodes[0]?.id ||
      ''
  );
  const [selectedRelayerId, setSelectedRelayerId] = useState<string>(
    () =>
      relayerNodes.find((n) => n.url === storedNodes.selectedRelayerUrl)?.id ||
      relayerNodes[0]?.id ||
      ''
  );
  // Persist node configuration (URLs only — no secrets).
  useEffect(() => {
    try {
      localStorage.setItem(
        NODES_STORAGE_KEY,
        JSON.stringify({
          indexerUrls: indexerNodes.map((n) => n.url),
          relayerUrls: relayerNodes.map((n) => n.url),
          selectedIndexerUrl: indexerNodes.find((n) => n.id === selectedIndexerId)?.url,
          selectedRelayerUrl: relayerNodes.find((n) => n.id === selectedRelayerId)?.url,
        } satisfies StoredNodes)
      );
    } catch {
      /* storage unavailable */
    }
  }, [indexerNodes, relayerNodes, selectedIndexerId, selectedRelayerId]);
  const activeIndexerUrl = useMemo(
    () => indexerNodes.find((n) => n.id === selectedIndexerId)?.url || '',
    [indexerNodes, selectedIndexerId]
  );
  const activeRelayerUrl = useMemo(
    () => relayerNodes.find((n) => n.id === selectedRelayerId)?.url || '',
    [relayerNodes, selectedRelayerId]
  );
  const indexerUrlRef = useRef(activeIndexerUrl);
  indexerUrlRef.current = activeIndexerUrl;
  /** Preferred relayer first, remaining nodes in list order as failover.
   *  The node list is BSC infrastructure: on X Layer it is NOT used
   *  (router address is identical across chains — sending an X Layer
   *  trade to the BSC relayer would submit it on the wrong chain).
   *  X Layer relayers come from VITE_XLAYER_RELAYER_URLS only. */
  const relayerUrls = useMemo(() => {
    if (chainId === 196) return getRuntimeConfig(196).relayerUrls;
    const preferred = relayerNodes.find((n) => n.id === selectedRelayerId);
    const rest = relayerNodes.filter((n) => n.id !== selectedRelayerId);
    return [...(preferred ? [preferred] : []), ...rest].map((n) => n.url);
  }, [relayerNodes, selectedRelayerId, chainId]);
  const relayerUrlsRef = useRef(relayerUrls);
  relayerUrlsRef.current = relayerUrls;
  /** Runtime config for the selected chain, relayer list applied. */
  const cfg = useMemo<ProtocolRuntimeConfig>(
    () => ({ ...getRuntimeConfig(chainId), relayerUrls }),
    [chainId, relayerUrls]
  );
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const pushToast = useCallback((kind: ToastItem['kind'], title: string, detail?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, kind, title, detail }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6000);
  }, []);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en';
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  }, [locale]);
  useEffect(() => {
    const onHashChange = () => setRoute(parseHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((view: RouteView) => {
    setRoute(view);
    window.location.hash = `/${view}`;
  }, []);

  const selectPool = useCallback((_descriptor: PoolDescriptor) => {
    // One pool per chain (that chain's ShieldRouter): never switch
    // deposits elsewhere.
    const descriptor = platformDescriptor(cfgRef.current);
    setSelectedPool(descriptor);
    selectedPoolRef.current = descriptor;
    try {
      localStorage.setItem(POOL_STORAGE_KEY, descriptor.address);
    } catch {
      /* storage unavailable */
    }
    setRoute('deposit');
    window.location.hash = '/deposit';
    void refreshRef.current?.();
  }, []);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);

  // ---- chain refresh -------------------------------------------------------
  const refreshing = useRef(false);
  const refresh = useCallback(async (_forceFactory = false) => {
    void _forceFactory;
    if (refreshing.current) return;
    refreshing.current = true;
    const runCfg = cfgRef.current;
    const stillCurrent = () => chainIdRef.current === runCfg.chainId;
    setIndexerStatus((prev) => ({ ...prev, isScanning: true }));
    try {
      const state = await fetchShieldState(runCfg);
      if (!stillCurrent()) return;
      setShieldState(state);
      setChainError(null);
      let error: string | null = null;
      try {
        // Fill tree indices for local notes (no-op while vault locked).
        const leaves = await fetchShieldLeaves(runCfg);
        reconcileShieldIndices(leaves, runCfg.chainId, runCfg.poolAddress);
        bumpNotes();
      } catch (e) {
        error = (e as Error).message;
      }
      if (!stillCurrent()) return;
      const head = await getProvider(runCfg).getBlockNumber().catch(() => null);
      setIndexerStatus({
        syncedBlock: head,
        headBlock: head,
        totalPoolNotes: state.nextIndex,
        merkleRoot: '0x' + state.currentRoot.toString(16),
        isScanning: false,
        lastSyncedAt: Date.now(),
        source: 'rpc',
        error,
      });
    } catch (e) {
      if (!stillCurrent()) return;
      setChainError((e as Error).message);
      setIndexerStatus((prev) => ({
        ...prev,
        isScanning: false,
        source: 'none',
        error: (e as Error).message,
      }));
    } finally {
      refreshing.current = false;
    }
  }, [bumpNotes]);
  refreshRef.current = refresh;

  useEffect(() => {
    setShieldState(null);
    setChainError(null);
    setSelectedPool(initialSelectedPool(chainId));
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh, chainId]);

  // Probe node health: every relayer in the list (failover candidates)
  // plus the selected indexer. Measured latency; null when unreachable.
  const relayerNodeUrls = relayerNodes.map((n) => n.url).join(',');
  useEffect(() => {
    let cancelled = false;
    const probe = async () => {
      const urls = relayerNodeUrls ? relayerNodeUrls.split(',') : [];
      const [idx, rels] = await Promise.all([
        indexerUrlRef.current
          ? probeNode(indexerUrlRef.current)
          : Promise.resolve({ healthy: false, latencyMs: null, body: null }),
        probeRelayers(urls),
      ]);
      if (cancelled) return;
      setIndexerNodes((prev) =>
        prev.map((n) =>
          n.id === selectedIndexerId
            ? {
                ...n,
                healthy: idx.healthy,
                latencyMs: idx.latencyMs,
                servingPool: (idx.body?.pool as string) || null,
              }
            : n
        )
      );
      setRelayerNodes((prev) =>
        prev.map((n) => {
          const h = rels.find((r) => r.url === n.url);
          if (!h) return n;
          return {
            ...n,
            healthy: h.ok,
            latencyMs: h.latencyMs,
            instanceId: h.body?.instanceId || null,
            sender: h.body?.sender || null,
            balanceBnb: h.body?.balanceBnb ?? null,
            queueDepth: h.body?.queueDepth ?? null,
            servingPool: h.body?.pool || null,
          };
        })
      );
    };
    void probe();
    const timer = window.setInterval(() => void probe(), 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIndexerId, relayerNodeUrls]);

  // Public wallet balance (testnet tBNB) for the connected account.
  useEffect(() => {
    if (!account) {
      setPublicBnbBalance(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      try {
        const bal = await getProvider(cfgRef.current).getBalance(account.publicAddress);
        if (!cancelled) setPublicBnbBalance(weiToNum(bal));
      } catch {
        if (!cancelled) setPublicBnbBalance(null);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [account, chainId]);

  // ---- wallet ---------------------------------------------------------------
  const connectWallet = useCallback(async (wallet: WalletProviderInfo) => {
    if (!wallet.provider) throw new Error('Wallet provider unavailable');
    const target = chainIdRef.current;
    const { address, chainId: walletChainId } = await connectInjectedWallet(wallet.provider);
    let finalChainId = walletChainId;
    if (walletChainId !== target) {
      finalChainId = await switchToChain(wallet.provider, target);
    }
    if (finalChainId !== target)
      throw new Error(
        `Wallet is on chain ${finalChainId}; ${networkForChain(target).chainName} (${target}) is required.`
      );
    setWalletProvider(wallet.provider);
    setAccount({
      publicAddress: address,
      chainId: finalChainId,
      walletName: wallet.name,
      isReady: true,
      originCommitment: freshOriginCommitment(address),
      connectedAt: Date.now(),
    });
  }, []);

  const disconnectWallet = useCallback(() => {
    setAccount(null);
    setWalletProvider(null);
  }, []);

  // ---- derived pool / positions / ticker ------------------------------------
  const pool = useMemo<BlindPool>(() => {
    const d = selectedPool;
    return {
      id: d.address.toLowerCase(),
      kind: d.kind,
      poolAddress: d.address,
      creator: null,
      metadataURI: '',
      avatar: '',
      socials: {},
      description: '',
      taxBps: null,
      taxAllocBps: null,
      creatorWallet: null,
      symbol: d.symbol,
      name: 'ShieldRouter Privacy Pool',
      issueNumber: 'SHIELDROUTER',
      taglineEn: 'Prices are public. Positions are not.',
      taglineZh: '价格公开，持仓无名。',
      isGenesis: true,
      totalSupply: TOTAL_SUPPLY,
      tokenReserve: null,
      circulatingSupply: null,
      feeBuckets: { ops: null, relayer: null, airdrop: null, buybackBurn: null },
      buybackBurnedTotal: null,
      airdropPool: null,
      totalBurned: null,
      incentiveRemaining: null,
      incentiveIssued: null,
      dividendReserve: null,
      cumulativeVolume: null,
      priceShieldedBnb: null,
      change24hPct: null,
      reservesShieldedBnb: null,
      virtualReservesShieldedBnb: null,
      curveSoldPct: null,
      depositsPaused: shieldState ? shieldState.depositsPaused : null,
      activeNotesCount: shieldState ? shieldState.nextIndex : null,
      volume24hShieldedBnb: null,
      cardMaterial: 'paper_redacted',
      sparkline: [],
      dispersion: [],
      createdAt: null,
    };
  }, [shieldState, selectedPool]);

  const trades = useMemo<BlindTrade[]>(() => [], []);

  const { shieldedBnbBalance, tokenBalance, positions, noteCount, backupNoteCount, pendingOpCount } =
    useMemo(() => {
      void notesVersion;
      const bal = shieldBalances(cfg.poolAddress, cfg.chainId);
      const pos: ShieldedPosition[] = bal.tokens.map((tok) => ({
        poolSymbol: tok.symbol,
        poolAddress: tok.token,
        kind: 'standard' as const,
        avatar: '',
        tokenBalance: Number(formatUnits(tok.amount, tok.decimals)),
        avgEntryShieldedBnb: null,
        currentValueShieldedBnb: null,
        noteCount: bal.notes.filter((n) => n.token === tok.token).length,
        latestCommitment:
          bal.notes.find((n) => n.token === tok.token)?.commitment ?? '0x0',
      }));
      return {
        shieldedBnbBalance: weiToNum(bal.bnbWei),
        tokenBalance: bal.tokens.length,
        positions: pos,
        noteCount: loadShieldNotes().filter(
          (n) => shieldNoteChainId(n) === cfg.chainId && n.status !== 'spent'
        ).length,
        backupNoteCount: loadShieldNotes().filter((n) => n.status !== 'spent').length,
        pendingOpCount: loadShieldPending().filter(
          (o) => (o.chainId ?? 56) === cfg.chainId
        ).length,
      };
    }, [notesVersion, cfg]);

  const tickerEvents = useMemo<TickerEvent[]>(() => [], []);

  // ---- flows ------------------------------------------------------------------
  const executeOrder = useCallback(async (_params: OrderParams) => {
    void _params;
    throw new Error('Use the Trade page to trade from your website shielded balance (TG Bot has its own separate custodial balance)');
  }, []);

  const shieldDeposit = useCallback(
    async (amountBnb: string) => {
      if (!account || !walletProvider)
        throw new Error(`Connect a ${cfgRef.current.network.chainName} wallet first`);
      const amountWei = parseUnits(amountBnb || '0', 18);
      if (amountWei <= 0n) throw new Error('Enter an amount above zero');
      const res = await shieldRouterDeposit({
        walletProvider,
        account: account.publicAddress,
        amountWei,
        cfg: cfgRef.current,
      });
      bumpNotes();
      await refresh();
      bumpNotes();
      return { txHash: res.txHash, netShieldedBnb: weiToNum(amountWei) };
    },
    [account, walletProvider, bumpNotes, refresh]
  );

  const unshieldWithdraw = useCallback(
    async (amountShieldedBnb: string, recipient: string, selfSubmit: boolean, onProgress?: ProgressFn) => {
      if (!account)
        throw new Error(`Connect a ${cfgRef.current.network.chainName} wallet first`);
      if (selfSubmit && !walletProvider) throw new Error('Self-submit requires a connected wallet');
      const amount = parseUnits(amountShieldedBnb || '0', 18);
      if (amount <= 0n) throw new Error('Enter an amount above zero');
      // Recipient: any address chosen by the owner (UI defaults it to
      // the connected wallet; shieldWithdraw validates the format).
      const res = await shieldRouterWithdraw({
        account: account.publicAddress,
        recipient,
        token: null,
        amount,
        selfSubmitProvider: selfSubmit ? walletProvider : null,
        cfg: cfgRef.current,
        onProgress: (label) => onProgress?.(label, null),
      });
      bumpNotes();
      await refresh();
      bumpNotes();
      return { txHash: res.txHash, netBnb: weiToNum(amount) };
    },
    [account, walletProvider, bumpNotes, refresh]
  );

  const createCoin = useCallback(async (_params: CreateCoinParams) => {
    void _params;
    throw new Error('Coin creation is not part of the privacy trading app');
  }, []);

  const claimDividend = useCallback(async (_selfSubmit: boolean) => {
    void _selfSubmit;
    throw new Error('Dividends are not part of the privacy trading app');
  }, []);

  const executeProtocolAction = useCallback(
    async (_action: 'buybackBurn' | 'sweepBuyback' | 'airdropBuyback') => {
      void _action;
      throw new Error('Not available in the privacy trading app');
    },
    []
  );

  const exportEncryptedBackup = useCallback(async (password: string) => {
    const file = await encryptBackup(password, selectedPoolRef.current.address, cfgRef.current.chainId);
    downloadJson(
      `unnamed-notes-backup-encrypted-${new Date().toISOString().slice(0, 10)}.json`,
      file
    );
  }, []);

  const importEncryptedBackup = useCallback(
    async (file: File, password: string) => {
      const text = await file.text();
      const res = await decryptAndImportBackup(text, password);
      bumpNotes();
      await refresh();
      bumpNotes();
      return res;
    },
    [bumpNotes, refresh]
  );

  const importTgCred = useCallback(
    async (text: string) => {
      const res = await importTgCredential(text);
      bumpNotes();
      await refresh();
      bumpNotes();
      return res;
    },
    [bumpNotes, refresh]
  );

  const setupVault = useCallback(
    async (opts: { usePasskey: boolean; password?: string }) => {
      const res = await setupNoteVault(opts);
      bumpNotes();
      await refresh();
      return res;
    },
    [bumpNotes, refresh]
  );
  const unlockVaultWithPassword = useCallback(
    async (password: string) => {
      await unlockNoteVaultWithPassword(password);
      bumpNotes();
      await refresh();
    },
    [bumpNotes, refresh]
  );
  const unlockVaultWithPasskey = useCallback(async () => {
    await unlockNoteVaultWithPasskey();
    bumpNotes();
    await refresh();
  }, [bumpNotes, refresh]);
  const lockVault = useCallback(() => {
    lockNoteVault();
    bumpNotes();
  }, [bumpNotes]);
  const addVaultUnlockMethod = useCallback(
    async (kind: 'passkey' | 'password', password?: string) => {
      await addNoteVaultUnlockMethod(kind, password);
      bumpNotes();
    },
    [bumpNotes]
  );
  const prefetchProof = useCallback((kind: 'spend' | 'withdraw') => {
    const circuits = cfgRef.current.circuits;
    prefetchArtifacts(
      kind === 'withdraw'
        ? [
            { url: circuits.withdrawMultiWasmUrl, label: 'withdraw wasm' },
            { url: circuits.withdrawMultiZkeyUrl, label: 'withdraw zkey' },
          ]
        : [
            { url: circuits.spendMultiWasmUrl, label: 'trade wasm' },
            { url: circuits.spendMultiZkeyUrl, label: 'trade zkey' },
          ]
    );
  }, []);

  const addCustomNode = useCallback(
    (kind: 'indexer' | 'relayer', url: string) => {
      const clean = url.trim().replace(/\/$/, '');
      if (!clean || !/^https?:\/\//.test(clean)) return;
      const existing = (kind === 'indexer' ? indexerNodes : relayerNodes).find(
        (n) => n.url === clean
      );
      if (existing) {
        if (kind === 'indexer') setSelectedIndexerId(existing.id);
        else setSelectedRelayerId(existing.id);
        return;
      }
      const node: NetworkNodeConfig = {
        id: `${kind}-custom-${Date.now()}`,
        label: `Custom (${clean.replace(/^https?:\/\//, '').slice(0, 28)})`,
        url: clean,
        latencyMs: null,
        healthy: null,
        operator: 'custom',
      };
      if (kind === 'indexer') {
        setIndexerNodes((prev) => [...prev, node]);
        setSelectedIndexerId(node.id);
      } else {
        setRelayerNodes((prev) => [...prev, node]);
        setSelectedRelayerId(node.id);
      }
    },
    [indexerNodes, relayerNodes]
  );

  const removeCustomNode = useCallback(
    (kind: 'indexer' | 'relayer', id: string) => {
      if (kind === 'indexer') {
        setIndexerNodes((prev) => {
          if (prev.length <= 1) return prev;
          const next = prev.filter((n) => n.id !== id);
          if (selectedIndexerId === id) setSelectedIndexerId(next[0].id);
          return next;
        });
      } else {
        setRelayerNodes((prev) => {
          if (prev.length <= 1) return prev; // keep at least one relayer
          const next = prev.filter((n) => n.id !== id);
          if (selectedRelayerId === id) setSelectedRelayerId(next[0].id);
          return next;
        });
      }
    },
    [selectedIndexerId, selectedRelayerId]
  );

  const setChainId = useCallback(
    async (next: PoolChainId) => {
      if (next === chainIdRef.current) return;
      setSelectedChainId(next);
      setChainIdState(next);
      chainIdRef.current = next;
      // Ask the connected wallet to follow; if the user declines, the
      // UI still shows the selected chain and deposit/trade guards
      // will ask again with a plain message.
      if (walletProvider) {
        try {
          const finalChainId = await switchToChain(walletProvider, next);
          setAccount((prev) =>
            prev ? { ...prev, chainId: finalChainId, isReady: finalChainId === next } : prev
          );
        } catch {
          setAccount((prev) => (prev ? { ...prev, isReady: false } : prev));
        }
      }
    },
    [walletProvider]
  );

  const value: AppContextValue = {
    chainId,
    poolChains: POOL_CHAINS,
    setChainId,
    cfg,
    nativeSymbol: cfg.nativeSymbol,
    theme,
    setTheme: setThemeState,
    locale,
    setLocale: setLocaleState,
    toggleLocale: () => setLocaleState((prev) => (prev === 'en' ? 'zh' : 'en')),
    route,
    navigate,
    pool,
    selectedPool,
    selectPool,
    factoryCoins,
    factoryTotal,
    factoryError,
    chainState,
    chainError,
    trades,
    rawTrades,
    positions,
    tickerEvents,
    account,
    walletProvider,
    connectWallet,
    disconnectWallet,
    walletModalOpen,
    setWalletModalOpen,
    shieldedBnbBalance,
    tokenBalance,
    genesisBalance: tokenBalance,
    noteCount,
    backupNoteCount,
    pendingOpCount,
    publicBnbBalance,
    executeOrder,
    shieldDeposit,
    unshieldWithdraw,
    createCoin,
    validateCoin: validateCoinParams,
    claimDividend,
    executeProtocolAction,
    exportEncryptedBackup,
    importEncryptedBackup,
    importTgCredential: importTgCred,
    vaultStatus,
    vaultWraps,
    vaultPersistError,
    vaultGateOpen,
    setVaultGateOpen,
    setupVault,
    unlockVaultWithPassword,
    unlockVaultWithPasskey,
    lockVault,
    addVaultUnlockMethod,
    onboardingOpen,
    setOnboardingOpen,
    prefetchProof,
    indexerNodes,
    relayerNodes,
    selectedIndexerId,
    setSelectedIndexerId,
    selectedRelayerId,
    setSelectedRelayerId,
    activeIndexerUrl,
    activeRelayerUrl,
    relayerUrls,
    addCustomNode,
    removeCustomNode,
    indexerStatus,
    refresh,
    toasts,
    pushToast,
    dismissToast,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export function useAppStore(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppProvider');
  return ctx;
}
