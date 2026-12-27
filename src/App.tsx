import React from 'react';
import { AppProvider, useAppStore } from '@/store/AppContext';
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
import { VaultGate } from '@/components/vault/VaultGate';
import { OnboardingGuide } from '@/components/onboarding/OnboardingGuide';

/**
 * UNNAMED site = product introduction + deposit entry for the BSC
 * privacy trading app. Trading itself lives in the Telegram bot /
 * TG Bot (see TgBotView). Routes: product / trade / launch / deposit / tg /
 * quantum / docs. Legacy hashes land on the product page (see store routing).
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
                隐私发射目前只在 BSC。X Layer 池支持存款、Uniswap V3 隐私买卖和提现，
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
