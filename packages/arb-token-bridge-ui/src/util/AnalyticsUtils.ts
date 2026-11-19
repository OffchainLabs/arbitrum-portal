import posthog from 'posthog-js';

import { RouteType } from '../components/TransferPanel/hooks/useRouteStore';
import { ChainId } from '../types/ChainId';
import { type EcosystemConfig } from '../wallet/ecosystems';
import { getEcosystemConfig, getNativeTokenAddress } from '../wallet/ecosystems/getEcosystemConfig';
import type { WalletEcosystem } from '../wallet/types';
import type { AccountType as WalletAccountType } from './AccountUtils';
import { addressesEqual } from './AddressUtils';
import { isProductionEnvironment } from './CommonUtils';
import { FastBridgeNames, SpecialTokenSymbol } from './fastBridges';

type AccountType = 'EOA' | 'Delegated EOA' | 'Smart Contract';
type AssetType = EcosystemConfig['nativeAssetType'] | 'ERC-20';
type TransferDirection = 'Deposit' | 'Withdrawal';
type FastBridgeName = `${FastBridgeNames}`;
type TokenPickerSide = 'source' | 'destination';
// The list section of a picked token in the unified token picker.
type TokenPickerSection = 'recent' | 'same-asset' | 'held' | 'top' | 'search';
// The unified token picker lists tokens of every chain, so its events name the token's chain, the
// network filter, the list section, and whether a destination pick changed the source.
type UnifiedPickerProperties = {
  tokenChainId?: number;
  networkFilter?: number;
  section?: TokenPickerSection;
  changedSource?: boolean;
};
// mirrors RetryableLookupResult['type'], kept separate so the reported values stay stable
type RetryableLookupOutcome =
  | 'retryables'
  | 'noRetryables'
  | 'ethDeposit'
  | 'classicTransaction'
  | 'transactionNotFound'
  | 'lookupFailed';

export type SimplifiedRouteType = Extract<RouteType, 'arbitrum' | 'oftV2' | 'cctp' | 'lifi'>;
type AnalyticsEventMap = {
  'Transfer Button Click': {
    type: TransferDirection;
    isCustomDestinationTransfer: boolean;
    selectedRoute: RouteType;
    tokenSymbol?: string;
    assetType: AssetType;
    parentChainErc20Address?: string;
    accountType: AccountType;
    network: string;
    amount: number;
    amount2?: number;
  };
  'Deposit': {
    tokenSymbol?: string;
    assetType: AssetType;
    accountType: AccountType;
    network: string;
    amount: number;
    amount2?: number;
  };
  'Withdraw': {
    tokenSymbol?: string;
    assetType: AssetType;
    accountType: AccountType;
    network: string;
    amount: number;
  };
  'Connect Wallet Click': { walletName: string; ecosystem: WalletEcosystem };
  'Trust Wallet Update Confirmation': { confirmed: boolean };
  'Fast Bridge Click': {
    bridge: FastBridgeName;
    tokenSymbol?: SpecialTokenSymbol.USDC;
  };
  'Use Arbitrum Bridge Click': {
    tokenSymbol: SpecialTokenSymbol.USDC;
    type: TransferDirection;
  };
  'Use CCTP Click': {
    tokenSymbol: SpecialTokenSymbol.USDC;
    type: TransferDirection;
  };
  'Switch Network and Transfer': {
    type: TransferDirection;
    tokenSymbol?: string;
    assetType: AssetType;
    accountType: AccountType;
    network: string;
    amount: number;
    version: number;
  };
  'Redeem Retryable': { network: string };
  'Redeem Retryable Error': { network: string };
  'Check Retryable Status Click': { network: string; isTestnetMode: boolean };
  'Check Retryable Status Result': {
    network: string;
    result: RetryableLookupOutcome;
    ticketCount: number;
  };
  'Search Tx for Address Click': {
    isTestnetMode: boolean;
    isConnectedAddress: boolean;
  };
  'Search Tx for Tx Hash Click': {
    isTestnetMode: boolean;
  };
  'Tx Hash Search Result': {
    found: boolean;
    sourceChainId?: number;
    isTestnetMode: boolean;
  };
  'Tx History Network Filter': { network: string };
  'Tx Error: Get Help Click': {
    network: string;
    transactionType: SimplifiedRouteType;
  };
  'Address Block': { address: string };
  'Move More Funds Click': undefined;
  'Explore: Randomize Click': undefined;
  'Add to Google Calendar Click': undefined;
  'CCTP Deposit': {
    accountType: AccountType;
    network: string;
    amount: number;
    complete: boolean;
    version: number;
  };
  'CCTP Withdrawal': {
    accountType: AccountType;
    network: string;
    amount: number;
    complete: boolean;
    version: number;
  };
  'OFT Transfer': {
    tokenSymbol: string;
    assetType: string;
    accountType: string;
    network: string;
    amount: number;
    sourceChain: string;
    destinationChain: string;
  };
  'Lifi Transfer': {
    tokenSymbol: string;
    assetType: string;
    destinationTokenSymbol: string;
    destinationAssetType: string;
    accountType: string;
    network: string;
    amount: number;
    sourceChain: string;
    destinationChain: string;
    tag?: RouteType;
    isSwap: boolean;
  };
  'Recover funds': {
    chainId: ChainId;
    balanceToRecover: string;
  };
  'Onramp Service Click': {
    service: string;
  };
  'Bridge Page Loaded': {
    sourceChainId: number;
    destinationChainId: number;
    sourceToken?: string;
    destinationToken?: string;
  };
  'Token Picker Opened': {
    side: TokenPickerSide;
    sourceChainId: number;
    destinationChainId: number;
    isConnected: boolean;
  };
  'Token Search Performed': {
    side: TokenPickerSide;
    sourceChainId: number;
    destinationChainId: number;
    isConnected: boolean;
    query: string;
  } & Pick<UnifiedPickerProperties, 'networkFilter'>;
  'Token Selected': {
    side: TokenPickerSide;
    sourceChainId: number;
    destinationChainId: number;
    isConnected: boolean;
    tokenAddress: string;
    hasBalance: boolean;
  } & UnifiedPickerProperties;
  'Token Network Filter Selected': {
    side: TokenPickerSide;
    sourceChainId: number;
    destinationChainId: number;
    isConnected: boolean;
    // Undefined for All networks.
    networkFilter?: number;
  };
  'Token Imported': {
    side: TokenPickerSide;
    sourceChainId: number;
    destinationChainId: number;
    isConnected: boolean;
    tokenChainId: number;
    tokenAddress: string;
  };
  'USDG Suggestion Banner': {
    action: 'shown' | 'switched' | 'dismissed';
    sourceChainId: number;
    destinationChainId: number;
    sourceTokenAddress?: string;
    destinationTokenAddress?: string;
  };
  'OFT Onchain Fallback Block': {
    parentChainId: number;
    childChainId: number;
    tokenAddress: string;
    isLayerZeroMetadataLoaded: boolean;
  };
  'USDG DRIP Card': {
    action: 'shown' | 'dismissed' | 'learn_more_clicked';
  };
};

type AnalyticsEvent = keyof AnalyticsEventMap;

export function getAnalyticsAccountType(
  walletAccountType: WalletAccountType | undefined,
): AccountType {
  if (walletAccountType === 'smart-contract-wallet') {
    return 'Smart Contract';
  }
  return walletAccountType === 'delegated-account' ? 'Delegated EOA' : 'EOA';
}

export function getLifiAssetType({
  tokenAddress,
  chainId,
}: {
  tokenAddress: string | undefined;
  chainId: number;
}): 'ERC20' | EcosystemConfig['nativeAssetType'] {
  // ApeChain uses APE token (ERC20) for native token
  if (chainId === ChainId.ApeChain) {
    return 'ERC20';
  }

  if (!addressesEqual(tokenAddress, getNativeTokenAddress(chainId))) {
    return 'ERC20';
  }
  return getEcosystemConfig(chainId).nativeAssetType;
}

export function trackEvent(
  event: AnalyticsEvent,
  properties?: AnalyticsEventMap[AnalyticsEvent],
): void {
  if (!isProductionEnvironment) {
    return;
  }

  // Posthog
  posthog.capture(event, properties);
}
