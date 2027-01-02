import React from 'react';
import { useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import type { RouteView, ThemeId } from '@/types/protocol';
import { APP_CONFIG, networkForChain, TG_OFFICIAL50_URL } from '@/adapters/config';
import { fmtNum } from '@/lib/crypto';

// One promoted path: TG bot private buying (official50, first 100 half
// fee) is the primary nav entry; website trading is second. Advanced
// routes (launch / quantum / tg guide / burn / compare) sit one level
// down in the More menu — every route is retained.
const PRIMARY_ITEMS: { id: Exclude<RouteView, 'notfound'>; num: string }[] = [
  { id: 'product', num: '01' },
  { id: 'trade', num: '03' },
  { id: 'deposit', num: '04' },
  { id: 'docs', num: '05' },
];
const MORE_ITEMS: { id: Exclude<RouteView, 'notfound'> }[] = [
  { id: 'launch' },
  { id: 'quantum' },
  { id: 'tg' },
  { id: 'burn' },
  { id: 'compare' },
];

const THEME_IDS: ThemeId[] = ['dossier', 'instrument', 'darkroom'];

export const TopHeader: React.FC = () => {
  const {
    theme,
    setTheme,
    route,
    navigate,
    account,
    setWalletModalOpen,
    shieldedBnbBalance,
    indexerStatus,
    chainError,
    vaultStatus,
    setOnboardingOpen,
    chainId,
    poolChains,
    setChainId,
  } = useAppStore();
  const NET = networkForChain(chainId);
  const { t, locale, toggleLocale } = useI18n();
  const shieldedUnit = chainId === 196 ? t.header.shieldedOkbUnit : t.header.shieldedBnbUnit;
  const [moreOpen, setMoreOpen] = React.useState(false);
  const moreRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: MouseEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);
  const moreActive = MORE_ITEMS.some((i) => i.id === route);

  const subtitle =
    theme === 'dossier'
      ? t.brand.subtitleDossier
      : theme === 'instrument'
      ? t.brand.subtitleInstrument
      : t.brand.subtitleDarkroom;

  const networkLabel = chainError
    ? t.header.offline
    : chainId === 196
      ? 'X LAYER MAINNET'
      : NET.isDevChain
        ? t.header.networkLabel
        : 'BSC MAINNET';

  return (
    <header className="w-full border-b border-line bg-bg sticky top-0 z-40">
      {NET.isDevChain && (
        <div
          className="w-full text-center px-3 py-1.5 text-[12px] md:text-[12px] font-mono font-semibold tracking-[0.040em]"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--bg)' }}
          role="alert"
        >
          {t.header.networkBanner}
        </div>
      )}
      <div className="w-full max-w-[1920px] mx-auto flex flex-col xl:flex-row xl:items-stretch">
        {/* Top Mobile Row: Brand + Account CTA (never wraps awkwardly in mobile dApp browsers) */}
        <div className="flex items-stretch justify-between border-b xl:border-b-0 border-line/50 shrink-0">
          <button
            type="button"
            onClick={() => navigate('product')}
            className="px-3.5 md:px-6 py-2.5 xl:py-3 xl:border-r border-line text-left flex flex-col justify-center hover:bg-surface transition-colors min-w-0 flex-1 xl:flex-none xl:w-[272px] xl:shrink-0 overflow-hidden"
          >
            <span
              className={
                theme === 'darkroom'
                  ? 'font-serif text-xl md:text-[28px] leading-none tracking-[0.030em]'
                  : theme === 'instrument'
                  ? 'font-mono text-sm md:text-lg font-semibold tracking-[0.060em]'
                  : 'font-sans text-lg md:text-2xl font-bold tracking-[-0.03em]'
              }
            >
              {theme === 'instrument' ? 'UNNAMED // 001' : t.brand.name}
            </span>
            <span className="hidden sm:block mt-1 text-[12px] font-mono tracking-[0.060em] uppercase text-muted truncate">
              {subtitle}
            </span>
          </button>

          {/* Mobile-only compact Wallet CTA in Row 1 */}
          <button
            type="button"
            onClick={() => setWalletModalOpen(true)}
            className="xl:hidden px-3.5 py-2 border-l border-line flex flex-col justify-center text-right shrink-0"
            style={{
              backgroundColor: account?.isReady ? 'var(--bg-surface)' : 'var(--cta-bg)',
              color: account?.isReady ? 'var(--text-primary)' : 'var(--cta-ink)',
            }}
          >
            {account?.isReady ? (
              <>
                <span className="text-[12px] font-mono font-semibold tnum">
                  {vaultStatus === 'unlocked'
                    ? `${fmtNum(shieldedBnbBalance, 2)} ${shieldedUnit}`
                    : t.header.vaultLocked}
                </span>
                <span className="hidden min-[420px]:flex text-[12px] font-mono text-muted items-center justify-end gap-1">
                  <span
                    className="inline-block w-1.5 h-1.5"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                  <span>{t.header.keyActive}</span>
                </span>
              </>
            ) : (
              <span className="text-[12px] font-mono font-semibold tracking-[0.050em] uppercase">
                {t.header.connectWallet}
              </span>
            )}
          </button>
        </div>

        {/* Desktop Primary Navigation: TG bot first, website trade second, advanced in More */}
        <nav className="hidden xl:flex items-stretch border-r border-line flex-1 min-w-0">
          {PRIMARY_ITEMS.slice(0, 1).map((item) => (
            <NavCell key={item.id} num={item.num} label={locale === 'en' ? t.nav[`${item.id}Short` as keyof typeof t.nav] : t.nav[item.id]} title={t.nav[item.id]} active={route === item.id} theme={theme} onClick={() => navigate(item.id)} />
          ))}
          <a
            href={TG_OFFICIAL50_URL}
            target="_blank"
            rel="noopener noreferrer"
            title={t.promo.title}
            className="flex-1 min-w-0 px-2.5 2xl:px-4 py-3 border-r border-line/40 flex flex-col justify-center text-left transition-colors relative overflow-hidden"
            style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
          >
            <span className="text-[12px] font-mono tracking-widest opacity-75">02</span>
            <span className="text-[12px] 2xl:text-xs font-mono font-bold tracking-normal mt-0.5 leading-tight whitespace-nowrap overflow-hidden text-ellipsis">
              {t.nav.tgHalf}
            </span>
          </a>
          {PRIMARY_ITEMS.slice(1).map((item) => (
            <NavCell key={item.id} num={item.num} label={locale === 'en' ? t.nav[`${item.id}Short` as keyof typeof t.nav] : t.nav[item.id]} title={t.nav[item.id]} active={route === item.id} theme={theme} onClick={() => navigate(item.id)} />
          ))}
          <div ref={moreRef} className="relative flex-1 min-w-0 flex">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className="flex-1 min-w-0 px-2.5 2xl:px-4 py-3 flex flex-col justify-center text-left transition-colors relative overflow-hidden"
              style={{
                backgroundColor: moreActive && theme === 'dossier' ? 'var(--bg-inverse)' : 'transparent',
                color: moreActive && theme === 'dossier' ? 'var(--text-inverse)' : moreActive ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              <span className="text-[12px] font-mono tracking-widest opacity-65">++</span>
              <span className="text-[12px] 2xl:text-xs font-mono font-semibold tracking-normal mt-0.5 leading-tight whitespace-nowrap">
                {t.nav.more} {moreOpen ? '▴' : '▾'}
              </span>
            </button>
            {moreOpen && (
              <div role="menu" className="absolute top-full right-0 z-50 min-w-[240px] border border-line bg-bg shadow-lg">
                {MORE_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => { setMoreOpen(false); navigate(item.id); }}
                    className="block w-full px-4 py-3 min-h-[48px] text-left text-sm font-semibold border-b last:border-b-0 border-line/40 hover:bg-surface transition-colors"
                    style={{ color: route === item.id ? 'var(--accent)' : 'var(--text-primary)' }}
                  >
                    {t.nav[item.id]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </nav>

        {/* Controls Bar: Telemetry + 3-State Theme Switch + EN/中 + Desktop Account */}
        <div className="flex items-stretch justify-between xl:justify-end shrink-0 min-w-0">
          {/* Anonymity Set Telemetry */}
          <div className="hidden min-[1760px]:flex flex-col justify-center px-4 py-2 border-r border-line text-right shrink-0 whitespace-nowrap">
            <div className="flex items-center justify-end gap-1.5 text-[12px] font-mono tracking-[0.050em] text-muted">
              <span
                className="inline-block w-1.5 h-1.5"
                style={{ backgroundColor: 'var(--accent)' }}
              />
              <span>{networkLabel}</span>
              <span>•</span>
              <span className="tnum">
                {indexerStatus.syncedBlock == null
                  ? '—'
                  : '#' + indexerStatus.syncedBlock.toLocaleString()}
              </span>
            </div>
            <div className="text-[12px] font-mono font-medium tnum mt-0.5">
              {t.header.shieldStrength}:{' '}
              <span className="font-semibold text-accent tnum">
                {indexerStatus.totalPoolNotes == null
                  ? '—'
                  : indexerStatus.totalPoolNotes.toLocaleString()}
              </span>{' '}
              {t.header.notesUnit}
            </div>
          </div>

          {/* Pool chain switcher: BSC / X Layer (separate pools) */}
          {poolChains.length > 1 && (
            <div
              className="flex items-stretch border-r border-line shrink-0"
              role="group"
              aria-label="Privacy pool chain"
            >
              {poolChains.map((cid) => {
                const active = chainId === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => void setChainId(cid)}
                    className="px-2.5 sm:px-3 py-2.5 xl:py-2 text-[12px] font-mono font-semibold tracking-[0.040em] border-r last:border-r-0 border-line/30 transition-colors whitespace-nowrap min-h-[44px]"
                    style={{
                      backgroundColor: active ? 'var(--accent)' : 'transparent',
                      color: active ? 'var(--bg)' : 'var(--text-muted)',
                    }}
                    title={
                      cid === 196
                        ? 'X Layer privacy pool (OKB, Uniswap V3)'
                        : 'BSC privacy pool (BNB)'
                    }
                  >
                    {cid === 196 ? t.header.chainXlayer : t.header.chainBsc}
                  </button>
                );
              })}
            </div>
          )}

          {/* 3-State Structural Theme Switcher: 密卷 / 黑匣 / 银盐 */}
          <div
            className="flex items-stretch flex-1 xl:flex-none border-r border-line shrink-0"
            role="group"
            aria-label="Theme switcher"
          >
            {THEME_IDS.map((tid) => {
              const active = theme === tid;
              return (
                <button
                  key={tid}
                  type="button"
                  onClick={() => setTheme(tid)}
                  className="flex-1 xl:flex-none px-1.5 sm:px-2.5 md:px-3 py-2.5 xl:py-2 text-[12px] md:text-[12px] font-mono tracking-[0.020em] sm:tracking-[0.040em] border-r last:border-r-0 border-line/30 transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: active ? 'var(--bg-inverse)' : 'transparent',
                    color: active ? 'var(--text-inverse)' : 'var(--text-muted)',
                  }}
                  title={t.themes[`${tid}Desc` as keyof typeof t.themes]}
                >
                  {t.themes[tid]}
                </button>
              );
            })}
          </div>

          {/* Official X */}
          <a
            href={APP_CONFIG.xUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="UNNAMED on X (@UNNAMED__BSC)"
            title="@UNNAMED__BSC"
            className="px-2.5 md:px-3 py-2 border-r border-line text-[12px] md:text-[12px] font-mono font-semibold tracking-[0.040em] hover:bg-surface transition-colors shrink-0 flex items-center"
          >
            𝕏<span className="hidden min-[1760px]:inline"> @UNNAMED__BSC</span>
          </a>

          {/* Reopen 3-step onboarding guide */}
          <button
            type="button"
            onClick={() => setOnboardingOpen(true)}
            aria-label={t.onboarding.reopenBtn}
            title={t.onboarding.reopenBtn}
            className="px-2.5 md:px-3 py-2 border-r border-line text-[12px] md:text-[12px] font-mono font-semibold tracking-[0.040em] hover:bg-surface transition-colors shrink-0"
          >
            ?<span className="hidden min-[1760px]:inline"> {t.header.guideBtn}</span>
          </button>

          {/* 100% EN / 中 Language Switch */}
          <button
            type="button"
            onClick={toggleLocale}
            className="px-2.5 md:px-4 py-2.5 xl:py-2 xl:border-r border-line text-[12px] md:text-[12px] font-mono font-semibold tracking-[0.030em] hover:bg-surface transition-colors shrink-0 whitespace-nowrap"
          >
            {locale === 'en' ? 'EN / 中' : '中 / EN'}
          </button>

          {/* Desktop Shielded Account & Shielded BNB Readout */}
          <button
            type="button"
            onClick={() => setWalletModalOpen(true)}
            className="hidden xl:flex px-4 2xl:px-5 py-2 flex-col justify-center text-right transition-colors shrink-0 min-w-[116px] 2xl:min-w-[152px] whitespace-nowrap"
            style={{
              backgroundColor: account?.isReady ? 'var(--bg-surface)' : 'var(--cta-bg)',
              color: account?.isReady ? 'var(--text-primary)' : 'var(--cta-ink)',
            }}
          >
            {account?.isReady ? (
              <>
                <span className="text-xs font-mono font-semibold tnum">
                  {fmtNum(shieldedBnbBalance, 2)} {shieldedUnit}
                </span>
                <span className="text-[12px] font-mono tracking-[0.040em] text-muted flex items-center justify-end gap-1.5 mt-0.5">
                  <span
                    className="inline-block w-1.5 h-1.5"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                  <span>{t.header.keyActive}</span>
                </span>
              </>
            ) : (
              <span className="text-xs font-mono font-semibold tracking-[0.060em] uppercase">
                {t.header.connectWallet}
              </span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};

const NavCell: React.FC<{
  num: string;
  label: string;
  title: string;
  active: boolean;
  theme: ThemeId;
  onClick: () => void;
}> = ({ num, label, title, active, theme, onClick }) => (
  <button
    type="button"
    title={title}
    onClick={onClick}
    className="flex-1 min-w-0 px-2.5 2xl:px-4 py-3 border-r border-line/40 flex flex-col justify-center text-left transition-colors relative overflow-hidden"
    style={{
      backgroundColor:
        active && theme === 'dossier'
          ? 'var(--bg-inverse)'
          : active && theme === 'instrument'
            ? 'var(--bg-recessed)'
            : 'transparent',
      color:
        active && theme === 'dossier'
          ? 'var(--text-inverse)'
          : active
            ? 'var(--text-primary)'
            : 'var(--text-muted)',
    }}
  >
    <span className="text-[12px] font-mono tracking-widest opacity-65">
      {theme === 'instrument' && active ? `[${num}]` : num}
    </span>
    <span className="text-[12px] 2xl:text-xs font-mono font-semibold tracking-normal mt-0.5 leading-tight whitespace-nowrap overflow-hidden text-ellipsis">
      {label}
    </span>
    {active && theme !== 'dossier' && (
      <span
        className="absolute bottom-0 left-0 right-0 h-[2px]"
        style={{ backgroundColor: theme === 'instrument' ? 'var(--text-primary)' : 'var(--accent)' }}
      />
    )}
  </button>
);
