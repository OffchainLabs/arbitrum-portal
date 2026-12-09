import {
  ArbitrumNetwork,
  getArbitrumNetwork,
  getArbitrumNetworks,
  getChildrenForNetwork,
  registerCustomArbitrumNetwork,
} from '@arbitrum/sdk';
import { StaticJsonRpcProvider } from '@ethersproject/providers';

import { lifiDestinationChainIds } from '../app/api/crosschain-transfers/constants';
import { ChainId } from '../types/ChainId';
import { getLifiOnlyChains, isLifiOnlyChain } from '../wallet/ecosystems';
import { type CoreEvmChainId, elysium } from '../wallet/ecosystems/evm';
import { findEcosystemConfig } from '../wallet/ecosystems/getEcosystemConfig';
import { isE2eTestingEnvironment, isProductionEnvironment } from './CommonUtils';
import { Erc20Data, fetchErc20Data } from './TokenUtils';
import { getBridgeUiConfigForChain } from './bridgeUiConfig';
import { loadEnvironmentVariableWithFallback } from './index';
import { logger } from './logger';
import {
  getChainMetadata,
  registerCustomChainMetadata,
  removeCustomChainMetadata,
} from './networkMetadata';
import {
  defaultL2Network,
  defaultL3CustomGasTokenNetwork,
  defaultL3Network,
} from './networksNitroTestnode';
import { getOrbitChains, orbitChains } from './orbitChainsList';
import { getAuthenticatedAlchemyRpcUrl } from './rpc/alchemy';
import { getRpcUrl } from './rpc/getRpcUrl';

/** The network that you reference when calling `block.number` in solidity */
type BlockNumberReferenceNetwork = {
  chainId: ChainId;
  blockTime: number;
  isTestnet: boolean;
};

const l1Networks: { [chainId: number]: BlockNumberReferenceNetwork } = {
  [ChainId.Ethereum]: {
    chainId: ChainId.Ethereum,
    blockTime: 12,
    isTestnet: false,
  },
  [ChainId.Sepolia]: {
    chainId: ChainId.Sepolia,
    blockTime: 12,
    isTestnet: true,
  },
  [ChainId.Local]: {
    chainId: ChainId.Local,
    blockTime: 12,
    isTestnet: true,
  },
};

const baseNetworks: { [chainId: number]: BlockNumberReferenceNetwork } = {
  [ChainId.Base]: {
    chainId: ChainId.Base,
    blockTime: 2,
    isTestnet: false,
  },
  [ChainId.BaseSepolia]: {
    chainId: ChainId.BaseSepolia,
    blockTime: 2,
    isTestnet: true,
  },
};

// LiFi-only chains, such as Solana and Elysium, have no Arbitrum child chain: they are only roots for
// their LiFi pairs
function getLifiOnlyNetworks(): BlockNumberReferenceNetwork[] {
  return getLifiOnlyChains().map((chain) => ({
    chainId: chain.id,
    // viem chains give the block time in milliseconds
    blockTime: (chain.blockTime ?? 0) / 1_000,
    isTestnet: Boolean(chain.testnet),
  }));
}

export const getChains = (
  { includeRootChainsWithoutDestination } = {
    includeRootChainsWithoutDestination: false,
  },
) => {
  const chains: (BlockNumberReferenceNetwork | ArbitrumNetwork)[] = [
    ...Object.values(l1Networks),
    ...Object.values(baseNetworks),
    ...getArbitrumNetworks(),
  ];

  if (includeRootChainsWithoutDestination) {
    return [...chains, ...getLifiOnlyNetworks()];
  }

  return chains.filter((chain) => {
    if (isBlockNumberReferenceNetwork(chain) && getChildrenForNetwork(chain.chainId).length === 0) {
      // exclude L1 chains or Base Chains with no child chains
      return false;
    }

    return true;
  });
};

export function getChainByChainId(
  chainId: number,
  { includeRootChainsWithoutDestination } = {
    includeRootChainsWithoutDestination: false,
  },
) {
  return getChains({ includeRootChainsWithoutDestination }).find((c) => c.chainId === chainId);
}

export const customChainLocalStorageKey = 'arbitrum:custom:chains';

export type ChainWithRpcUrl = ArbitrumNetwork & {
  rpcUrl: string;
  explorerUrl: string;
  slug?: string;
  nativeTokenData?: Erc20Data;
};

function getAvailableLocalStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (
    typeof localStorage === 'undefined' ||
    typeof localStorage.getItem !== 'function' ||
    typeof localStorage.setItem !== 'function'
  ) {
    return null;
  }

  return localStorage;
}

export function getBlockNumberReferenceChainIdByChainId({ chainId }: { chainId: number }): number {
  // the chain provided is an L1 chain or Base chain, so we can return early
  if (isBlockNumberReferenceNetwork({ chainId })) {
    return chainId;
  }

  let currentParentChain: BlockNumberReferenceNetwork | ArbitrumNetwork;

  try {
    currentParentChain = getArbitrumNetwork(chainId);
  } catch (error) {
    return chainId;
  }

  // keep following the parent chains until we find the L1/Base chain
  while (true) {
    if (isBlockNumberReferenceNetwork(currentParentChain)) {
      return currentParentChain.chainId;
    }

    const newParentChain = getChains().find(
      (c) => c.chainId === (currentParentChain as ArbitrumNetwork).parentChainId,
    );

    if (!newParentChain) {
      return currentParentChain.chainId;
    }

    currentParentChain = newParentChain;
  }
}

export function getCustomChainsFromLocalStorage(): ChainWithRpcUrl[] {
  const storage = getAvailableLocalStorage();
  if (!storage) return []; // required so that it does not fail outside browser runtime

  const customChainsFromLocalStorage = storage.getItem(customChainLocalStorageKey);

  if (!customChainsFromLocalStorage) {
    return [];
  }

  return (JSON.parse(customChainsFromLocalStorage) as ChainWithRpcUrl[])
    .filter(
      // filter again in case local storage is compromised
      (chain) => !supportedCustomOrbitParentChains.includes(Number(chain.chainId)),
    )
    .map((chain) => {
      // chainID is used in previously stored custom orbit chains
      // if we don't make it backwards compatible then the app will hang on load if at least one old chain is present
      const _chain = chain as ChainWithRpcUrl & { chainID?: string };

      return {
        ..._chain,
        // make sure chainId is numeric
        chainId: Number(_chain.chainId ?? _chain.chainID),
      };
    });
}

export function getCustomChainFromLocalStorageById(chainId: ChainId) {
  const customChains = getCustomChainsFromLocalStorage();

  if (!customChains) {
    return undefined;
  }

  return customChains.find((chain) => chain.chainId === chainId);
}

export function saveCustomChainToLocalStorage(newCustomChain: ChainWithRpcUrl) {
  const storage = getAvailableLocalStorage();
  if (!storage) return;

  const customChains = getCustomChainsFromLocalStorage();

  if (customChains.findIndex((chain) => chain.chainId === newCustomChain.chainId) > -1) {
    // chain already exists
    return;
  }

  const newCustomChains = [...getCustomChainsFromLocalStorage(), newCustomChain];

  storage.setItem(customChainLocalStorageKey, JSON.stringify(newCustomChains));
  registerCustomChainMetadata(newCustomChain);
}

export function removeCustomChainFromLocalStorage(chainId: number) {
  const storage = getAvailableLocalStorage();
  if (!storage) return;

  const newCustomChains = getCustomChainsFromLocalStorage().filter(
    (chain) => chain.chainId !== chainId,
  );

  storage.setItem(customChainLocalStorageKey, JSON.stringify(newCustomChains));
  removeCustomChainMetadata(chainId);
}

export const supportedCustomOrbitParentChains = [
  ChainId.Ethereum,
  ChainId.ArbitrumOne,
  ChainId.ArbitrumNova,
  ChainId.Base,
  ChainId.Sepolia,
  ChainId.ArbitrumSepolia,
  ChainId.BaseSepolia,
];

const defaultL1Network: BlockNumberReferenceNetwork = {
  blockTime: 10,
  chainId: 1337,
  isTestnet: true,
};

export const localL1NetworkRpcUrl = loadEnvironmentVariableWithFallback({
  env: process.env.NEXT_PUBLIC_RPC_URL_NITRO_TESTNODE_L1,
  fallback: 'http://127.0.0.1:8545',
});
export const localL2NetworkRpcUrl = loadEnvironmentVariableWithFallback({
  env: process.env.NEXT_PUBLIC_RPC_URL_NITRO_TESTNODE_L2,
  fallback: 'http://127.0.0.1:8547',
});
export const localL3NetworkRpcUrl = loadEnvironmentVariableWithFallback({
  env: process.env.NEXT_PUBLIC_RPC_URL_NITRO_TESTNODE_L3,
  fallback: 'http://127.0.0.1:3347',
});

const defaultRpcUrls = {
  // L1 Mainnet
  [ChainId.Ethereum]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_ETHEREUM,
    fallback: getRpcUrl(ChainId.Ethereum),
  }),
  // L1 Testnet
  [ChainId.Sepolia]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_SEPOLIA,
    fallback: getRpcUrl(ChainId.Sepolia),
  }),
  // L2 Mainnet
  [ChainId.ArbitrumOne]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_ARBITRUM_ONE,
    fallback: getRpcUrl(ChainId.ArbitrumOne),
  }),
  [ChainId.ArbitrumNova]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_ARBITRUM_NOVA,
    fallback: getRpcUrl(ChainId.ArbitrumNova),
  }),
  [ChainId.Base]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_BASE,
    fallback: getRpcUrl(ChainId.Base),
  }),
  // L2 Testnet
  [ChainId.ArbitrumSepolia]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_ARBITRUM_SEPOLIA,
    fallback: getRpcUrl(ChainId.ArbitrumSepolia),
  }),
  [ChainId.BaseSepolia]: loadEnvironmentVariableWithFallback({
    env: process.env.NEXT_PUBLIC_RPC_URL_BASE_SEPOLIA,
    fallback: getRpcUrl(ChainId.BaseSepolia),
  }),
  // LiFi-only EVM chain, read from `NEXT_PUBLIC_RPC_URL_ELYSIUM` or its public RPC
  [ChainId.Elysium]: elysium.rpcUrls.default.http[0],
} satisfies Record<CoreEvmChainId, string>;

export const rpcURLs: { [chainId: number]: string } =
  !isProductionEnvironment || isE2eTestingEnvironment
    ? {
        ...defaultRpcUrls,
        [defaultL1Network.chainId]: localL1NetworkRpcUrl,
        [defaultL2Network.chainId]: localL2NetworkRpcUrl,
        [defaultL3Network.chainId]: localL3NetworkRpcUrl,
      }
    : defaultRpcUrls;

export const explorerUrls: { [chainId: number]: string } = {
  ...Object.fromEntries(
    getLifiOnlyChains({ includeDisabled: true }).flatMap((chain) =>
      chain.blockExplorers ? [[chain.id, chain.blockExplorers.default.url]] : [],
    ),
  ),
  // L1
  [ChainId.Ethereum]: 'https://etherscan.io',
  // L1 Testnets
  [ChainId.Sepolia]: 'https://sepolia.etherscan.io',
  // L2
  [ChainId.ArbitrumNova]: 'https://arbitrum-nova.blockscout.com',
  [ChainId.ArbitrumOne]: 'https://arbiscan.io',
  [ChainId.Base]: 'https://basescan.org',
  // L2 Testnets
  [ChainId.ArbitrumSepolia]: 'https://sepolia.arbiscan.io',
  [ChainId.BaseSepolia]: 'https://sepolia.basescan.org',
};

export const getExplorerUrl = (chainId: ChainId) => {
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  return explorerUrls[chainId] ?? explorerUrls[ChainId.Ethereum]!; //defaults to etherscan, can never be null
};

export function getAccountExplorerUrl(chainId: number, address: string) {
  // unknown chains fall back to the EVM explorer path, like `getExplorerUrl` falls back to Etherscan
  const accountPath = findEcosystemConfig(chainId)?.explorerAccountPath ?? 'address';
  return `${getExplorerUrl(chainId)}/${accountPath}/${encodeURIComponent(address)}`;
}

export const getL1BlockTime = (chainId: number) => {
  const chain = getChainByChainId(getBlockNumberReferenceChainIdByChainId({ chainId }));

  if (!chain || !isBlockNumberReferenceNetwork(chain)) {
    throw new Error(`Couldn't get block time. Unexpected chain ID: ${chainId}`);
  }

  return chain.blockTime;
};

export const getConfirmPeriodBlocks = (chainId: ChainId) => {
  // Base is not an Arbitrum chain so it doesn't work in the same way, and we don't support deposits from L1, or withdrawals from Base chains
  if (isNetwork(chainId).isBase) {
    return 0;
  }

  return getArbitrumNetwork(chainId).confirmPeriodBlocks;
};

export const l2ArbReverseGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumOne]: '0xCaD7828a19b363A2B44717AFB1786B5196974D8E',
  [ChainId.ArbitrumNova]: '0xbf544970E6BD77b21C6492C281AB60d0770451F4',
};

export const l2DaiGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumOne]: '0x467194771dAe2967Aef3ECbEDD3Bf9a310C76C65',
  [ChainId.ArbitrumNova]: '0x10E6593CDda8c58a1d0f14C5164B376352a55f2F',
};

export const l2wstETHGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumOne]: '0x07d4692291b9e30e326fd31706f686f83f331b82',
};

export const l2LptGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumOne]: '0x6D2457a4ad276000A615295f7A80F79E48CcD318',
};

export const l2MoonGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumNova]: '0xA430a792c14d3E49d9D00FD7B4BA343F516fbB81',
};

export const l2UsdsGatewayAddresses: { [chainId: number]: string } = {
  [ChainId.ArbitrumOne]: '0x13F7F24CA959359a4D710D32c715D4bce273C793',
};

export async function registerLocalNetwork() {
  try {
    rpcURLs[defaultL1Network.chainId] = localL1NetworkRpcUrl;
    rpcURLs[defaultL2Network.chainId] = localL2NetworkRpcUrl;
    rpcURLs[defaultL3Network.chainId] = localL3NetworkRpcUrl;

    registerCustomArbitrumNetwork(defaultL2Network);
    registerCustomArbitrumNetwork(defaultL3Network);

    let isLocalCustomNativeToken = false;

    try {
      const data = await fetchErc20Data({
        address: defaultL3CustomGasTokenNetwork.nativeToken!,
        provider: new StaticJsonRpcProvider(localL2NetworkRpcUrl),
      });
      // litro v0.2.x named the fee token TN; v0.5.x names it by decimals (FEE6, FEE18, FEE20).
      if (/^(TN|FEE\d+)$/.test(data.symbol)) {
        isLocalCustomNativeToken = true;
      }
    } catch (e) {
      // not the native token
      isLocalCustomNativeToken = false;
    }

    if (isLocalCustomNativeToken) {
      registerCustomArbitrumNetwork(defaultL3CustomGasTokenNetwork);
    }
  } catch (error: any) {
    logger.error(`Failed to register local network: ${error.message}`);
  }
}

function isTestnetChain(chainId: ChainId) {
  try {
    return getChainMetadata(chainId).testnet === true;
  } catch {
    // users could have data in local storage for chains that aren't supported anymore, avoid app error
    return true;
  }
}

function getIsArbitrumChain(chainId: ChainId) {
  try {
    return !!getArbitrumNetwork(chainId).parentChainId;
  } catch (error) {
    return false;
  }
}

export function isNetwork(chainId: ChainId) {
  const isEthereumMainnet = chainId === ChainId.Ethereum;

  const isSepolia = chainId === ChainId.Sepolia;
  const isLocal = chainId === ChainId.Local;

  const isArbitrumOne = chainId === ChainId.ArbitrumOne;
  const isArbitrumNova = chainId === ChainId.ArbitrumNova;
  const isArbitrumSepolia = chainId === ChainId.ArbitrumSepolia;
  const isArbitrumLocal = chainId === ChainId.ArbitrumLocal;

  const isBaseMainnet = chainId === ChainId.Base;
  const isBaseSepolia = chainId === ChainId.BaseSepolia;

  const isEthereumMainnetOrTestnet = isEthereumMainnet || isSepolia || isLocal;

  const isArbitrum = isArbitrumOne || isArbitrumNova || isArbitrumLocal || isArbitrumSepolia;

  const isBase = isBaseMainnet || isBaseSepolia;

  const isCoreChain = isEthereumMainnetOrTestnet || isArbitrum;
  const isOrbitChain = getIsArbitrumChain(chainId) && !isCoreChain;
  // LiFi-only chains, such as Solana and Elysium, aren't Arbitrum chains either
  const isNonArbitrumNetwork = isBase || isEthereumMainnetOrTestnet || isLifiOnlyChain(chainId);

  return {
    // L1
    isEthereumMainnet,
    isEthereumMainnetOrTestnet,
    // L1 Testnets
    isSepolia,
    // L2
    isArbitrum,
    isArbitrumOne,
    isArbitrumNova,
    isBase,
    isBaseMainnet,
    // L2 Testnets
    isArbitrumSepolia,
    isBaseSepolia,
    // Orbit chains
    isOrbitChain,
    // General
    isTestnet: isTestnetChain(chainId),
    // Core Chain is a chain category for the UI
    isCoreChain,
    isNonArbitrumNetwork,
  };
}

export function getNetworkName(chainId: number) {
  return getBridgeUiConfigForChain(chainId).network.name;
}

export function getSupportedChainIds({
  includeMainnets = true,
  includeTestnets = false,
}: {
  includeMainnets?: boolean;
  includeTestnets?: boolean;
}): ChainId[] {
  return getChains()
    .map((chain) => chain.chainId)
    .filter((chainId) => {
      const { isTestnet } = isNetwork(chainId);
      if (includeMainnets && !includeTestnets) {
        return !isTestnet;
      }
      if (!includeMainnets && includeTestnets) {
        return isTestnet;
      }
      if (!includeMainnets && !includeTestnets) {
        return false;
      }
      return true;
    });
}

export function isAlchemyChain(chainId: number) {
  const chain = orbitChains[chainId];

  if (typeof chain === 'undefined') {
    return false;
  }

  return chain.rpcUrl.toLowerCase().includes('alchemy.com');
}

export function mapCustomChainToNetworkData(chain: ChainWithRpcUrl) {
  registerCustomChainMetadata(chain);
  // custom chain details need to be added to various objects to make it work with the UI
  //
  // add RPC
  rpcURLs[chain.chainId] = getAuthenticatedAlchemyRpcUrl(chain.chainId, chain.rpcUrl);
  // explorer URL
  explorerUrls[chain.chainId] = chain.explorerUrl;
}

let bridgeNetworksInitialized = false;

export function initializeBridgeNetworks() {
  if (bridgeNetworksInitialized) {
    return;
  }

  [...getOrbitChains(), ...getCustomChainsFromLocalStorage()].forEach((chain) => {
    try {
      registerCustomArbitrumNetwork(chain);
      mapCustomChainToNetworkData(chain);
    } catch (_) {
      // already added
    }
  });

  bridgeNetworksInitialized = true;
}

export function isArbitrumChain(
  chain: BlockNumberReferenceNetwork | ArbitrumNetwork,
): chain is ArbitrumNetwork {
  return typeof (chain as ArbitrumNetwork).parentChainId !== 'undefined';
}

function isBlockNumberReferenceNetwork(chain: {
  chainId: number;
}): chain is BlockNumberReferenceNetwork {
  return (
    typeof l1Networks[chain.chainId] !== 'undefined' ||
    typeof baseNetworks[chain.chainId] !== 'undefined'
  );
}

export function getChildChainIds(chain: ArbitrumNetwork | BlockNumberReferenceNetwork) {
  const childChainIds = getChildrenForNetwork(chain.chainId).map((chain) => chain.chainId);
  return Array.from(new Set(childChainIds));
}

// Orbit chains surfaced in the Core Chains section of the UI (they remain Orbit chains for
// all bridging logic). NOTE: this list also drives the transaction history's default
// "All Core Chains" scope (see util/chainFilter.ts), which is fetched for every user on
// page load — only add chains whose history is indexed (subgraph or tx-history indexer),
// otherwise the default view falls back to RPC-scanning them.
const uiCoreChainIds: number[] = [ChainId.RobinhoodChain, ChainId.RobinhoodChainTestnet];

// Whether a chain is shown in the Core Chains UI section. Superset of isCoreChain that also
// includes Orbit chains we want to surface as core (e.g. Robinhood Chain).
export function isCoreChainForDisplay(chainId: number) {
  return isNetwork(chainId).isCoreChain || uiCoreChainIds.includes(chainId);
}

// monitoring alert routing only — independent of the uiCoreChainIds display grouping above
const enterpriseChainIds: number[] = [ChainId.RobinhoodChain];

export function isEnterpriseChain(chainId: number) {
  return enterpriseChainIds.includes(chainId);
}

// Core chains not listed here sort after these, by ascending chainId.
const coreChainSortOrder: number[] = [
  ChainId.Ethereum,
  ChainId.Local,
  ChainId.Sepolia,
  ChainId.ArbitrumOne,
  ChainId.RobinhoodChain,
  ChainId.ArbitrumNova,
  ChainId.ArbitrumLocal,
  ChainId.ArbitrumSepolia,
  ChainId.RobinhoodChainTestnet,
];

function getCoreChainRank(chainId: number) {
  const index = coreChainSortOrder.indexOf(chainId);
  return index === -1 ? coreChainSortOrder.length : index;
}

/**
 * Sorts an array of chain IDs in ascending order (default) but keep core chains on top.
 * This is helpful e.g. when we grab the default chain which is the first chain on top.
 */
export function sortChainIds(chainIds: number[]) {
  return chainIds.sort((a, b) => {
    const isCoreChainA = isCoreChainForDisplay(a);
    const isCoreChainB = isCoreChainForDisplay(b);

    if (isCoreChainA && isCoreChainB) {
      const rankA = getCoreChainRank(a);
      const rankB = getCoreChainRank(b);
      if (rankA !== rankB) {
        return rankA - rankB;
      }
      return a - b;
    } else if (isCoreChainA) {
      // Only A is core chain, it should come first
      return -1;
    } else if (isCoreChainB) {
      // Only B is core chain, it should come first
      return 1;
    } else {
      // Neither are core chains, sort in ascending order
      return a - b;
    }
  });
}

export function getDestinationChainIds(
  chainId: ChainId | number,
  {
    includeLifiEnabledChainPairs = false,
    disableTransfersToNonArbitrumChains = false,
  }: {
    includeLifiEnabledChainPairs?: boolean;
    disableTransfersToNonArbitrumChains?: boolean;
  } = {},
): ChainId[] {
  const chain = getChainByChainId(chainId, {
    includeRootChainsWithoutDestination: includeLifiEnabledChainPairs,
  });

  if (!chain) {
    return [];
  }

  const parentChainId = isArbitrumChain(chain) ? chain.parentChainId : undefined;
  const chainIds = getChildChainIds(chain);

  /**
   * Add parent chain if:
   * - parent is an arbitrum network
   * - parent is a non-arbitrum network and transfers to non-arbitrum chains are not disabled
   */
  if (
    parentChainId &&
    (!isNetwork(parentChainId).isNonArbitrumNetwork ||
      (isNetwork(parentChainId).isNonArbitrumNetwork && !disableTransfersToNonArbitrumChains))
  ) {
    chainIds.push(parentChainId);
  }

  /** Include lifi chains, if flag is on */
  const lifiChainIds = lifiDestinationChainIds[chainId];
  if (includeLifiEnabledChainPairs && lifiChainIds && lifiChainIds.length) {
    chainIds.push(...lifiChainIds);
  }

  /** Disabling transfers to non arbitrum chains, remove non-arbitrum chains */
  if (disableTransfersToNonArbitrumChains) {
    return sortChainIds([
      ...new Set(chainIds.filter((chainId) => !isNetwork(chainId).isNonArbitrumNetwork)),
    ]);
  }

  return sortChainIds([...new Set(chainIds)]);
}

export function isWithdrawalFromArbSepoliaToSepolia({
  sourceChainId,
  destinationChainId,
}: {
  sourceChainId: number;
  destinationChainId: number;
}): boolean {
  const { isArbitrumSepolia: isSourceChainArbitrumSepolia } = isNetwork(sourceChainId);
  const { isSepolia: isDestinationChainSepolia } = isNetwork(destinationChainId);
  return isSourceChainArbitrumSepolia && isDestinationChainSepolia;
}

export function isWithdrawalFromArbOneToEthereum({
  sourceChainId,
  destinationChainId,
}: {
  sourceChainId: number;
  destinationChainId: number;
}): boolean {
  const { isArbitrumOne: isSourceChainArbitrumOne } = isNetwork(sourceChainId);
  const { isEthereumMainnet: isDestinationChainEthereum } = isNetwork(destinationChainId);
  return isSourceChainArbitrumOne && isDestinationChainEthereum;
}
