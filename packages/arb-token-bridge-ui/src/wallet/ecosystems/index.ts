import type { Chain } from 'viem';

import type { WalletEcosystem } from '../types';
import { evmEcosystem } from './evm';
import { solanaEcosystem } from './solana';

export type ValidationOptions = {
  /** Check the format even while the ecosystem is disabled, e.g. for data returned by an API */
  ignoreFeatureFlag?: boolean;
};

/** Everything the bridge needs to know about an ecosystem that doesn't require an RPC. */
export type EcosystemConfig = {
  /** Whether the bridge offers this ecosystem */
  isEnabled: () => boolean;
  /** Shown next to the wallet of this ecosystem */
  name: string;
  address: {
    /** False while the ecosystem is disabled, unless `ignoreFeatureFlag` is set */
    isValid: (address: string, options?: ValidationOptions) => boolean;
    normalize: (address: string) => string;
    /** Whether two addresses that differ only in case are different accounts */
    isCaseSensitive: boolean;
  };
  transactionId: {
    /** False while the ecosystem is disabled, unless `ignoreFeatureFlag` is set */
    isValid: (transactionId: string, options?: ValidationOptions) => boolean;
    normalize: (transactionId: string) => string;
  };
  /** Address that stands for the native currency in balance requests and LiFi quotes */
  nativeTokenAddress: string;
  /** Native currency, in base units, that MAX leaves in the wallet on top of the route fees */
  nativeCurrencyReserve: bigint;
  /**
   * Native currency, in base units, that MAX also leaves before a route is quoted, for the gas the
   * quote adds
   */
  gasBufferBeforeQuote: bigint;
  /**
   * Built-in chains, also listed in `chains`, that reach Arbitrum only through LiFi: no parent/child
   * token addresses and no canonical bridge
   */
  lifiOnlyChains: readonly Chain[];
  /**
   * Whether a chain of `lifiOnlyChains` is enabled, on top of `isEnabled`. For example, Elysium has
   * its own feature flag in the always enabled EVM ecosystem
   */
  isLifiOnlyChainEnabled: (chainId: number) => boolean;
  /** Chains price gas with an EVM gas price, as returned by `eth_gasPrice` */
  hasGasPrice: boolean;
  /** AppKit identifies the networks of this ecosystem by their chain id, so the connect modal can preselect one */
  isAppKitNetworkIdChainId: boolean;
  /** Tokens need an allowance before a transfer can move them, as with ERC-20 approvals */
  hasTokenApprovals: boolean;
  /** Explorer path segment for account pages */
  explorerAccountPath: string;
  /** Built-in chains. The network registry adds Orbit, local and custom chains as EVM */
  chains: readonly Chain[];
  /** Asset type reported to analytics for the native currency */
  nativeAssetType: 'ETH' | 'SOL';
  /** AppKit (CAIP-2) namespace */
  namespace: 'eip155' | 'solana';
};

export const ecosystems: Record<WalletEcosystem, EcosystemConfig> = {
  evm: evmEcosystem,
  solana: solanaEcosystem,
};

/** Built-in chains that only reach Arbitrum through LiFi, such as Solana and Elysium */
export function getLifiOnlyChains({ includeDisabled = false } = {}): Chain[] {
  return Object.values(ecosystems)
    .filter((ecosystem) => includeDisabled || ecosystem.isEnabled())
    .flatMap((ecosystem) =>
      ecosystem.lifiOnlyChains.filter(
        (chain) => includeDisabled || ecosystem.isLifiOnlyChainEnabled(chain.id),
      ),
    );
}

/** Whether a chain only reaches Arbitrum through LiFi, whether or not its ecosystem is enabled */
export function isLifiOnlyChain(chainId: number): boolean {
  return getLifiOnlyChains({ includeDisabled: true }).some((chain) => chain.id === chainId);
}

/** Whether a transfer starts or ends on a LiFi-only chain, so it can only go through LiFi */
export function isLifiOnlyTransfer(sourceChainId: number, destinationChainId: number): boolean {
  return isLifiOnlyChain(sourceChainId) || isLifiOnlyChain(destinationChainId);
}
