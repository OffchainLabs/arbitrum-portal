import { loadEnvironmentVariableWithFallback } from '..';
import { ChainId } from '../../types/ChainId';
import { ProductionChainId } from './getRpcUrl';

// Orbit chains whitelisted to use our authenticated Alchemy RPC instead of their throttled public one.
const authenticatedAlchemyOrbitRpcUrls: { [chainId: number]: string } = {
  869: 'https://worldmobilechain-mainnet.g.alchemy.com/v2', // World Mobile Chain
  613419: 'https://galactica-mainnet.g.alchemy.com/v2', // Galactica Mainnet
  3343: 'https://edge-mainnet.g.alchemy.com/v2', // Edge Mainnet
  13600000: 'https://humanity-main.g.alchemy.com/v2', // Humanity Chain
};

export function getAuthenticatedAlchemyRpcUrl(chainId: number, fallbackRpcUrl: string): string {
  const baseUrl = authenticatedAlchemyOrbitRpcUrls[chainId];
  const alchemyKey = process.env.NEXT_PUBLIC_ALCHEMY_KEY?.trim();

  // only upgrade the throttled public Alchemy endpoint; leave any custom RPC alone
  if (!baseUrl || !alchemyKey || !fallbackRpcUrl.includes('.g.alchemy.com/public')) {
    return fallbackRpcUrl;
  }

  return `${baseUrl}/${alchemyKey}`;
}

export function getAlchemyKeyFromEnv(chainId: ProductionChainId): string {
  const defaultAlchemyKey = process.env.NEXT_PUBLIC_ALCHEMY_KEY;

  switch (chainId) {
    // L1 Mainnet
    case ChainId.Ethereum:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_ETHEREUM,
        fallback: defaultAlchemyKey,
      });

    // L1 Testnet
    case ChainId.Sepolia:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_SEPOLIA,
        fallback: defaultAlchemyKey,
      });

    // L2 Mainnet
    case ChainId.ArbitrumOne:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_ARBITRUM_ONE,
        fallback: defaultAlchemyKey,
      });
    case ChainId.ArbitrumNova:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_ARBITRUM_NOVA,
        fallback: defaultAlchemyKey,
      });
    case ChainId.Base:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_BASE,
        fallback: defaultAlchemyKey,
      });

    // L2 Testnet
    case ChainId.ArbitrumSepolia:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_ARBITRUM_SEPOLIA,
        fallback: defaultAlchemyKey,
      });
    case ChainId.BaseSepolia:
      return loadEnvironmentVariableWithFallback({
        env: process.env.NEXT_PUBLIC_ALCHEMY_KEY_BASE_SEPOLIA,
        fallback: defaultAlchemyKey,
      });

    // Orbit chains
    case ChainId.ApeChain:
      return '';
    case ChainId.RobinhoodChain:
      return '';

    case ChainId.RobinhoodChainTestnet:
      return '';
  }
}

export function getAlchemyRpcUrl(
  chainId: ProductionChainId,
  alchemyKey: string = getAlchemyKeyFromEnv(chainId),
): string {
  switch (chainId) {
    // L1 Mainnet
    case ChainId.Ethereum:
      return `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`;

    // L1 Testnet
    case ChainId.Sepolia:
      return `https://eth-sepolia.g.alchemy.com/v2/${alchemyKey}`;

    // L2 Mainnet
    case ChainId.ArbitrumOne:
      return `https://arb-mainnet.g.alchemy.com/v2/${alchemyKey}`;
    case ChainId.ArbitrumNova:
      return `https://arbnova-mainnet.g.alchemy.com/v2/${alchemyKey}`;
    case ChainId.Base:
      return `https://base-mainnet.g.alchemy.com/v2/${alchemyKey}`;

    // L2 Testnet
    case ChainId.ArbitrumSepolia:
      return `https://arb-sepolia.g.alchemy.com/v2/${alchemyKey}`;
    case ChainId.BaseSepolia:
      return `https://base-sepolia.g.alchemy.com/v2/${alchemyKey}`;
    case ChainId.ApeChain:
      return '';
    case ChainId.RobinhoodChain:
      return '';

    case ChainId.RobinhoodChainTestnet:
      return '';
  }
}
