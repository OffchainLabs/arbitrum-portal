import { ArrowDownIcon, ArrowsUpDownIcon } from '@heroicons/react/24/outline';
import { utils } from 'ethers';
import React, { useMemo } from 'react';
import { twMerge } from 'tailwind-merge';
import { Chain, eduChain } from 'wagmi/chains';

import { EduChainWarning } from '@/app-components/EduChainWarning';

import { useAccountType } from '../../hooks/useAccountType';
import { DisabledFeatures, useArbQueryParams } from '../../hooks/useArbQueryParams';
import { useDisabledFeatures } from '../../hooks/useDisabledFeatures';
import { useMode } from '../../hooks/useMode';
import { useNetworks } from '../../hooks/useNetworks';
import { useNetworksRelationship } from '../../hooks/useNetworksRelationship';
import { useSelectedToken } from '../../hooks/useSelectedToken';
import { addressesEqual } from '../../util/AddressUtils';
import { shortenAddress } from '../../util/CommonUtils';
import { isNovaDestination } from '../../util/NovaUtils';
import { getBridgeUiConfigForChain } from '../../util/bridgeUiConfig';
import { isLifiEnabled } from '../../util/featureFlag';
import { getAccountExplorerUrl, getDestinationChainIds, isNetwork } from '../../util/networks';
import { getOrbitChains } from '../../util/orbitChainsList';
import { useWallets } from '../../wallet/hooks/useWallets';
import { Button } from '../common/Button';
import { ExternalLink } from '../common/ExternalLink';
import { CustomMainnetChainWarning } from './CustomMainnetChainWarning';
import { NetworkWalletLabel } from './NetworkWalletLabel';
import { NovaMinimizedStateWarning } from './NovaMinimizedStateWarning';
import { TransferDisabledDialog } from './TransferDisabledDialog';
import { DestinationNetworkBox } from './TransferPanelMain/DestinationNetworkBox';
import { SourceNetworkBox } from './TransferPanelMain/SourceNetworkBox';
import { useIsSwapTransfer } from './hooks/useIsSwapTransfer';

export function SwitchNetworksButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const { accountType, isLoading: isLoadingAccountType } = useAccountType();

  const [{ theme }] = useArbQueryParams();

  const [networks, setNetworks] = useNetworks();
  const [, setSelectedToken] = useSelectedToken();
  const isSwapTransfer = useIsSwapTransfer();

  const { isFeatureDisabled } = useDisabledFeatures();

  const disableTransfersToNonArbitrumChains = isFeatureDisabled(
    DisabledFeatures.TRANSFERS_TO_NON_ARBITRUM_CHAINS,
  );

  const isNetworkSwapBlocked = useMemo(() => {
    // block network swaps in case of either a smart contract wallet, or if the destination chain does not support transfers to the source-chain
    // in this case, we show a one-way arrow and disable the swap button
    return (
      accountType === 'smart-contract-wallet' ||
      !getDestinationChainIds(networks.destinationChain.id, {
        disableTransfersToNonArbitrumChains,
        includeLifiEnabledChainPairs: isLifiEnabled(),
      }).includes(networks.sourceChain.id)
    );
  }, [
    networks.destinationChain.id,
    networks.sourceChain.id,
    accountType,
    disableTransfersToNonArbitrumChains,
  ]);

  const disabled = isLoadingAccountType || isNetworkSwapBlocked;

  return (
    <div className="z-1 flex h-4 w-full items-center justify-center lg:h-2">
      <Button
        type="button"
        variant="tertiary"
        className={twMerge(
          'group relative flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-gray-1 bg-gray-9 p-1',
          theme.primaryCtaColor ? 'bg-primary-cta' : '',
          disabled && 'pointer-events-none',
        )}
        style={{
          borderRadius: theme.borderRadius,
          borderWidth: theme.borderWidth,
          backgroundColor: theme.primaryCtaColor,
        }}
        onClick={() => {
          // we don't want to add `disabled` property to the button because it will change the button styles, so instead we handle it on click
          if (disabled) {
            return;
          }

          setNetworks({
            sourceChainId: networks.destinationChain.id,
            destinationChainId: networks.sourceChain.id,
          });

          if (isSwapTransfer) {
            setSelectedToken(null);
          }
        }}
        aria-label="Switch Networks"
        {...props}
      >
        {isNetworkSwapBlocked ? (
          <ArrowDownIcon className="h-5 w-5 stroke-2 text-white" />
        ) : (
          <ArrowsUpDownIcon className="h-5 w-5 stroke-2 text-white transition duration-300 group-hover:rotate-180 group-hover:opacity-80" />
        )}
      </Button>
    </div>
  );
}

function CustomAddressBanner({
  network,
  customAddress,
}: {
  network: Chain;
  customAddress: string | undefined;
}) {
  const { color } = getBridgeUiConfigForChain(network.id);

  if (!customAddress) {
    return null;
  }

  return (
    <div
      style={{
        backgroundColor: `${color}AA`,
        color: 'white',
        borderColor: color,
      }}
      className={twMerge('w-full rounded-t border border-b-0 p-2 text-center text-sm')}
    >
      <span>
        Showing balance for{' '}
        <ExternalLink
          className="arb-hover underline"
          href={getAccountExplorerUrl(network.id, customAddress)}
        >
          {shortenAddress(customAddress)}
        </ExternalLink>
      </span>
    </div>
  );
}

export function NetworkContainer({
  network,
  customAddress,
  children,
}: {
  network: Chain;
  customAddress?: string;
  bgLogoHeight?: number;
  children: React.ReactNode;
}) {
  const {
    sourceWallet: { ecosystem: sourceEcosystem },
    destinationWallet: {
      ecosystem: destinationEcosystem,
      account: { address: walletAddress },
    },
  } = useWallets();
  const [{ theme }] = useArbQueryParams();

  const showCustomAddressBanner = useMemo(() => {
    if (!customAddress) {
      return false;
    }
    // On a cross-ecosystem transfer the destination wallet isn't the sender, so it is shown too
    if (sourceEcosystem === destinationEcosystem && addressesEqual(customAddress, walletAddress)) {
      return false;
    }
    return utils.isAddress(customAddress);
  }, [customAddress, walletAddress, sourceEcosystem, destinationEcosystem]);

  return (
    <div className="rounded border border-white/10">
      {showCustomAddressBanner && (
        <CustomAddressBanner network={network} customAddress={customAddress} />
      )}
      <div
        className={twMerge(
          'relative rounded bg-white/5 transition-colors duration-400',
          showCustomAddressBanner && 'rounded-t-none',
        )}
        style={{
          backgroundColor: theme.networkThemeOverrideColor,
          borderColor: theme.networkThemeOverrideColor,
        }}
      >
        <div className="absolute top-0 left-0 h-full w-full bg-[-2px_0] bg-no-repeat bg-origin-content p-4 opacity-50" />
        <div className="relative space-y-5 bg-contain bg-no-repeat p-4 sm:flex-row">
          {children}
          {sourceEcosystem !== destinationEcosystem && <NetworkWalletLabel chainId={network.id} />}
        </div>
      </div>
    </div>
  );
}

export function TransferPanelMain() {
  const [networks] = useNetworks();
  const { parentChain, childChain } = useNetworksRelationship(networks);
  const { embedMode } = useMode();
  const isEduChainTransfer =
    networks.sourceChain.id === eduChain.id || networks.destinationChain.id === eduChain.id;

  const isCustomMainnetChain = useMemo(() => {
    const { isTestnet } = isNetwork(parentChain.id);
    const { isCoreChain: isChildCoreChain, isNonArbitrumNetwork: isChildNonArbitrum } = isNetwork(
      childChain.id,
    );

    // A custom chain is an Arbitrum chain added by the user, so LiFi-only chains such as Elysium
    // and Solana are never one
    if (isTestnet || isChildCoreChain || isChildNonArbitrum) {
      return false;
    }

    // This will not include custom chains
    return !getOrbitChains().some((_chain) => _chain.chainId === childChain.id);
  }, [parentChain, childChain]);

  return (
    <div className={twMerge('flex flex-col lg:gap-y-1', embedMode && 'pb-0')}>
      <SourceNetworkBox />

      <SwitchNetworksButton />

      <DestinationNetworkBox />

      {isEduChainTransfer && <EduChainWarning />}

      {isNovaDestination(networks.destinationChain.id) && <NovaMinimizedStateWarning />}

      {isCustomMainnetChain && <CustomMainnetChainWarning />}

      <TransferDisabledDialog />
    </div>
  );
}
