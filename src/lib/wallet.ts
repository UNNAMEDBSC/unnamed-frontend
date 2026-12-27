import type { Eip1193Provider, WalletProviderInfo } from '@/types/protocol';
import {
  activeNetwork,
  getSelectedChainId,
  networkForChain,
  type NetworkConfig,
} from '@/adapters/config';

/**
 * Wallet chain params come from the central network config
 * (adapters/config.ts) for the SELECTED pool chain — BSC (56) or
 * X Layer (196). Chains never mix: every switch names its target.
 */
export const ACTIVE_CHAIN_ID = getSelectedChainId();
/** Back-compat alias (legacy name; value = default pool chain). */
export const BSC_TESTNET_CHAIN_ID = ACTIVE_CHAIN_ID;

function networkParams(network: NetworkConfig) {
  return {
    chainId: '0x' + network.chainId.toString(16),
    chainName: network.chainName,
    nativeCurrency: {
      name: network.nativeSymbol,
      symbol: network.nativeSymbol,
      decimals: 18,
    },
    rpcUrls: [network.rpcUrl],
    blockExplorerUrls: [network.explorerUrl],
  };
}

interface Eip6963AnnounceEvent extends Event {
  detail: {
    info: { uuid: string; name: string; icon: string; rdns: string };
    provider: Eip1193Provider;
  };
}

/** Discovers installed EVM wallets via EIP-6963 with legacy window.ethereum fallback. */
export function discoverEip6963Wallets(
  onUpdate: (wallets: WalletProviderInfo[]) => void
): () => void {
  const map = new Map<string, WalletProviderInfo>();
  const emit = () => onUpdate(Array.from(map.values()));

  const handleAnnounce = (event: Event) => {
    const e = event as Eip6963AnnounceEvent;
    if (!e.detail?.info?.uuid || !e.detail?.provider) return;
    map.set(e.detail.info.uuid, {
      uuid: e.detail.info.uuid,
      name: e.detail.info.name,
      rdns: e.detail.info.rdns,
      icon: e.detail.info.icon,
      provider: e.detail.provider,
    });
    emit();
  };

  window.addEventListener('eip6963:announceProvider', handleAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));

  const fallbackTimer = window.setTimeout(() => {
    const eth = (
      window as unknown as {
        ethereum?: Eip1193Provider & {
          isMetaMask?: boolean;
          isOkxWallet?: boolean;
          isBinance?: boolean;
        };
      }
    ).ethereum;
    if (map.size === 0 && eth) {
      let name = 'Injected Wallet';
      if (eth.isOkxWallet) name = 'OKX Wallet';
      else if (eth.isBinance) name = 'Binance Web3 Wallet';
      else if (eth.isMetaMask) name = 'MetaMask';
      map.set('legacy-window-ethereum', {
        uuid: 'legacy-window-ethereum',
        name,
        rdns: 'window.ethereum',
        provider: eth,
      });
      emit();
    }
  }, 250);

  return () => {
    window.removeEventListener('eip6963:announceProvider', handleAnnounce);
    window.clearTimeout(fallbackTimer);
  };
}

export async function connectInjectedWallet(
  provider: Eip1193Provider
): Promise<{ address: string; chainId: number }> {
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts || accounts.length === 0) throw new Error('No account returned from wallet.');
  const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
  return { address: accounts[0], chainId: parseInt(chainHex, 16) };
}

/** Switch (adding if needed) the wallet to a pool chain: 56 or 196. */
export async function switchToChain(
  provider: Eip1193Provider,
  chainId: number
): Promise<number> {
  const params = networkParams(networkForChain(chainId));
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: params.chainId }],
    });
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 4902) {
      await provider.request({
        method: 'wallet_addEthereumChain',
        params: [params],
      });
    } else {
      throw err;
    }
  }
  const chainHex = (await provider.request({ method: 'eth_chainId' })) as string;
  return parseInt(chainHex, 16);
}

export async function switchToActiveNetwork(provider: Eip1193Provider): Promise<number> {
  return switchToChain(provider, activeNetwork().chainId);
}

/** Back-compat alias. */
export const switchToBscTestnet = switchToActiveNetwork;
