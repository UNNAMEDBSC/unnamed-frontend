import React from 'react';
import { AppProvider, useAppStore } from '@/store/AppContext';
import { useI18n } from '@/i18n/useI18n';
import { TopHeader } from '@/components/layout/TopHeader';
import { MobileNavBar } from '@/components/layout/MobileNavBar';
import { ToastStack } from '@/components/layout/ToastStack';
import { WalletConnectModal } from '@/components/wallet/WalletConnectModal';
import { ProductView } from '@/components/product/ProductView';
import { TradeView } from '@/components/product/TradeView';
import { TgBotView } from '@/components/product/TgBotView';
import { DepositView } from '@/components/deposit/DepositView';
import { QuantumView } from '@/components/product/QuantumView';
import { LaunchView } from '@/components/product/LaunchView';
import { DocsView } from '@/components/docs/DocsView';
import { BurnView } from '@/components/product/BurnView';
import { CompareView } from '@/components/product/CompareView';
import { VaultGate } from '@/components/vault/VaultGate';
import { OnboardingGuide } from '@/components/onboarding/OnboardingGuide';

/**
 * UNNAMED site = product introduction + website trading/deposit
 * entry (self-custodial) for the BSC + X Layer privacy pools; the
 * TG Bot is a separate custodial entry. Routes: product / trade /
 * launch / deposit / tg / quantum / docs / burn / compare / notfound.
 */
const ActiveRouteShell: React.FC = () => {
  const { route, chainId, setChainId } = useAppStore();
  switch (route) {
    case 'trade':
      return <TradeView />;
    case 'launch':
      // Privacy launch is BSC-only for now; never render it against
      // the X Layer pool.
      if (chainId === 196)
        return (
          <main className="max-w-[1080px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-12">
            <div className="border border-accent bg-surface p-5 md:p-7">
              <h1 className="text-xl md:text-2xl font-semibold">Privacy launch is BSC-only</h1>
              <p className="mt-2 text-sm md:text-base leading-relaxed text-muted">
                隐私发射目前只在 BSC。X Layer 池支持存款、隐私买卖（Uniswap V3/V2/V4 无 hook、flap、多跳）和提现，
                发射台还没上 X Layer。切回 BSC 即可使用发射台；两条链的票据互不混用。
              </p>
              <button
                type="button"
                onClick={() => void setChainId(56)}
                className="mt-4 px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase"
                style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
              >
                SWITCH TO BSC / 切回 BSC
              </button>
            </div>
          </main>
        );
      return <LaunchView />;
    case 'quantum':
      return <QuantumView />;
    case 'deposit':
      return <DepositView />;
    case 'tg':
      return <TgBotView />;
    case 'docs':
      return <DocsView />;
    case 'burn':
      return <BurnView />;
    case 'compare':
      return <CompareView />;
    case 'notfound':
      return <NotFoundView />;
    default:
      return <ProductView />;
  }
};

export const App: React.FC = () => {
  return (
    <AppProvider>
      <div className="min-h-screen bg-bg text-ink tactile-grain flex flex-col">
        <TopHeader />
        <ActiveRouteShell />
        <MobileNavBar />
        <WalletConnectModal />
        <OnboardingGuide />
        <VaultGate />
        <ToastStack />
      </div>
    </AppProvider>
  );
};

export default App;


const NotFoundView: React.FC = () => {
  const { locale } = useI18n();
  const zh = locale === 'zh';
  return (
    <main className="max-w-[1080px] mx-auto w-full flex-1 px-4 md:px-8 py-8 md:py-12">
      <div className="border border-line bg-surface p-5 md:p-7">
        <div className="font-mono text-[12px] font-semibold tracking-[0.070em] text-accent uppercase">
          404
        </div>
        <h1 className="mt-2 text-xl md:text-2xl font-semibold">
          {zh ? '这个页面不存在' : 'This page does not exist'}
        </h1>
        <p className="mt-2 text-sm md:text-base leading-relaxed text-muted">
          {zh
            ? '链接可能打错了，或页面已下线。你的票据和余额不受影响。'
            : 'The link may be mistyped, or the page is gone. Your notes and balances are unaffected.'}
        </p>
        <a
          href="#/product"
          className="inline-block mt-4 px-5 py-3.5 min-h-[48px] text-xs font-semibold tracking-[0.050em] uppercase"
          style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}
        >
          {zh ? '回首页' : 'Back to home'}
        </a>
      </div>
    </main>
  );
};

/** Last-resort render crash fallback: never a silent white screen. */
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(error: unknown): void {
    console.error('[unnamed] render crash:', error);
  }
  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <main style={{ maxWidth: 720, margin: '10vh auto', padding: 24, fontFamily: 'system-ui, sans-serif' }}>
        <h1 style={{ fontSize: 22 }}>UNNAMED 页面出错了 / Something broke</h1>
        <p style={{ lineHeight: 1.7 }}>
          页面渲染失败，你的票据和余额还在本机、没有被动过。刷新页面重试；
          如果一直这样，换个浏览器打开，并用加密备份恢复。
          <br />
          The page failed to render. Your notes and balances are still on this
          device and untouched. Refresh to retry; if it persists, open the
          site in another browser and restore from your encrypted backup.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ padding: '12px 20px', minHeight: 48, cursor: 'pointer' }}
        >
          刷新 / Reload
        </button>
      </main>
    );
  }
}
