import dayjs from 'dayjs';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';

import { useGasSummary } from '../../../hooks/TransferPanel/useGasSummary';
import { useNativeCurrency } from '../../../hooks/useNativeCurrency';
import { useNetworks } from '../../../hooks/useNetworks';
import { useNetworksRelationship } from '../../../hooks/useNetworksRelationship';
import { useSelectedToken } from '../../../hooks/useSelectedToken';
import { getDepositDuration, getWithdrawalDuration } from '../../../hooks/useTransferDuration';
import { bridgedUsdcToken, nativeUsdcToken } from '../../../util/CommonAddressUtils';
import { isTokenArbitrumOneUSDCe, isTokenArbitrumSepoliaUSDCe } from '../../../util/TokenUtils';
import { getNetworkName, isNetwork } from '../../../util/networks';
import { useRouteStore } from '../hooks/useRouteStore';
import { Route } from './Route';
import { getGasCostAndToken } from './getGasCostAndToken';

function getDuration({
  isTestnet,
  sourceChainId,
  isWithdrawal,
  parentChainId,
}: {
  isTestnet: boolean;
  sourceChainId: number;
  isWithdrawal: boolean;
  parentChainId: number;
}) {
  if (isWithdrawal) {
    return getWithdrawalDuration({
      createdAt: dayjs().valueOf(),
      sourceChainId: sourceChainId,
    });
  }

  return getDepositDuration({ parentChainId, isTestnet });
}

export function ArbitrumCanonicalRoute({ amountReceived }: { amountReceived: string }) {
  const [networks] = useNetworks();
  const { childChain, parentChain, isDepositMode } = useNetworksRelationship(networks);
  const {
    status: gasSummaryStatus,
    estimatedParentChainGasFees,
    estimatedChildChainGasFees,
  } = useGasSummary();
  const childChainNativeCurrency = useNativeCurrency({
    chainId: childChain.id,
  });
  const parentChainNativeCurrency = useNativeCurrency({
    chainId: parentChain.id,
  });
  const { isTestnet } = isNetwork(childChain.id);

  const { selectedRoute, setSelectedRoute } = useRouteStore(
    useShallow((state) => ({
      selectedRoute: state.selectedRoute,
      setSelectedRoute: state.setSelectedRoute,
    })),
  );
  const [selectedToken] = useSelectedToken();

  const { gasCost, isLoading } = useMemo(
    () =>
      getGasCostAndToken({
        childChainNativeCurrency,
        parentChainNativeCurrency,
        childChainId: childChain.id,
        parentChainId: parentChain.id,
        childChainName: getNetworkName(childChain.id),
        parentChainName: getNetworkName(parentChain.id),
        gasSummaryStatus,
        estimatedChildChainGasFees,
        estimatedParentChainGasFees,
        isDepositMode,
      }),
    [
      childChainNativeCurrency,
      childChain.id,
      estimatedChildChainGasFees,
      estimatedParentChainGasFees,
      gasSummaryStatus,
      isDepositMode,
      parentChain.id,
      parentChainNativeCurrency,
    ],
  );

  /**
   * For USDC:
   * - Withdrawing USDC.e, we receive USDC on Mainnet
   * - Depositing USDC, we receive USDC.e on Arbitrum
   */
  const isUsdcTransfer =
    isTokenArbitrumOneUSDCe(selectedToken?.l2Address) ||
    isTokenArbitrumSepoliaUSDCe(selectedToken?.l2Address);
  const overrideToken = isDepositMode ? bridgedUsdcToken : nativeUsdcToken;

  const durationMs =
    getDuration({
      isTestnet,
      isWithdrawal: !isDepositMode,
      sourceChainId: networks.sourceChain.id,
      parentChainId: parentChain.id,
    }) *
    60 *
    1_000;

  return (
    <Route
      type="arbitrum"
      bridge="Arbitrum Bridge"
      bridgeIconURI="/icons/arbitrum.svg"
      durationMs={durationMs}
      amountReceived={amountReceived}
      isLoadingGasEstimate={isLoading}
      overrideToken={isUsdcTransfer ? overrideToken : undefined}
      gasCost={gasCost ?? []}
      onSelectedRouteClick={setSelectedRoute}
      tag={['security-guaranteed']}
      selected={selectedRoute === 'arbitrum'}
    />
  );
}
