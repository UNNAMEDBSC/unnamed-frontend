import React from 'react';
import { AppProvider, useAppStore } from '@/store/AppContext';
import { TopHeader } from '@/components/layout/TopHeader';
import { MobileNavBar } from '@/components/layout/MobileNavBar';
import { ToastStack } from '@/components/layout/ToastStack';
import { WalletConnectModal } from '@/components/wallet/WalletConnectModal';
import { ProductView } from '@/components/product/ProductView';
import { TradeView } from '@/components/product/TradeView';
import { DualPoolView } from '@/components/product/DualPoolView';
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
 * TG Bot (see TgBotView). Routes: product / trade / dual / deposit / tg /
 * quantum / docs. Legacy hashes land on the product page (see store routing).
 */
const ActiveRouteShell: React.FC = () => {
  const { route } = useAppStore();
  switch (route) {
    case 'trade':
      return <TradeView />;
    case 'dual':
      return <DualPoolView />;
    case 'launch':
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
