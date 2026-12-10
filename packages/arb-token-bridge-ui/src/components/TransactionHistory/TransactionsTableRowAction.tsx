import { useCallback, useMemo, useState } from 'react';

import { Tooltip } from '@/app/components/common/Tooltip';
import { resumeLifiRoute } from '@/token-bridge-sdk/LifiRouteExecutor';

import { GET_HELP_LINK } from '../../constants';
import { AssetType } from '../../hooks/arbTokenBridge.types';
import { useClaimWithdrawal } from '../../hooks/useClaimWithdrawal';
import { useLifiMergedTransactionCacheStore } from '../../hooks/useLifiMergedTransactionCacheStore';
import { useRedeemRetryable } from '../../hooks/useRedeemRetryable';
import { useSwitchNetworkWithConfig } from '../../hooks/useSwitchNetworkWithConfig';
import type { UseTransactionHistoryResult } from '../../hooks/useTransactionHistory';
import { DepositStatus, MergedTransaction, WithdrawalStatus } from '../../state/app/state';
import { isDepositReadyToRedeem } from '../../state/app/utils';
import { useClaimCctp } from '../../state/cctpState';
import { addressesEqual } from '../../util/AddressUtils';
import { trackEvent } from '../../util/AnalyticsUtils';
import { isLifiRouteComplete } from '../../util/LifiTransactionStatus';
import { formatAmount } from '../../util/NumberUtils';
import { sanitizeTokenSymbol } from '../../util/TokenUtils';
import { formatTransactionError, isUserRejectedError } from '../../util/isUserRejectedError';
import { getNetworkName } from '../../util/networks';
import { getSigners } from '../../wallet/getSigners';
import { findWalletEcosystem } from '../../wallet/getWalletEcosystem';
import { useWalletModal } from '../../wallet/hooks/useWalletModal';
import { useWalletForEcosystem } from '../../wallet/hooks/useWallets';
import type { WalletEcosystem } from '../../wallet/types';
import { Button } from '../common/Button';
import { DialogWrapper, useDialog2 } from '../common/Dialog2';
import { TransferCountdown } from '../common/TransferCountdown';
import { errorToast } from '../common/atoms/Toast';
import { useTransactionHistoryAddressStore } from './TransactionHistorySearchBar';
import {
  getTransactionType,
  isLifiTransfer,
  isLifiTransferResumable,
  isTxPending,
} from './helpers';

const actionRowPrimaryButtonClassName = 'w-14 rounded bg-lime-dark p-2 text-xs text-white';

// Connects the wallet the row's action needs, whatever the transfer panel's source chain
function ActionRowConnectButton({ ecosystem }: { ecosystem: WalletEcosystem }) {
  const { openConnectModalFor } = useWalletModal();

  return (
    <Button
      variant="primary"
      className={actionRowPrimaryButtonClassName}
      onClick={() => openConnectModalFor(ecosystem)}
    >
      Connect
    </Button>
  );
}

export function TransactionsTableRowAction({
  tx,
  type,
  updateTransaction,
}: {
  tx: MergedTransaction;
  type: 'deposits' | 'withdrawals';
  updateTransaction?: UseTransactionHistoryResult['updateTransaction'];
}) {
  // LiFi routes are resumed by the sender's wallet; claims and redeems are EVM actions.
  // Rows for chains the bridge doesn't know fall back to EVM, so they still render.
  const sourceWallet = useWalletForEcosystem(findWalletEcosystem(tx.sourceChainId) ?? 'evm');
  const destinationWallet = useWalletForEcosystem(
    findWalletEcosystem(tx.destinationChainId) ?? 'evm',
  );
  const {
    account: { address: connectedAddress, chainId },
    isConnected,
  } = sourceWallet;
  const { switchChainAsync } = useSwitchNetworkWithConfig();
  const updateLifiTransactionInCache = useLifiMergedTransactionCacheStore(
    (state) => state.updateTransaction,
  );
  const [isResumingLifiRoute, setIsResumingLifiRoute] = useState(false);
  const [dialogProps, openDialog] = useDialog2();
  const networkName = getNetworkName(chainId ?? 0);
  const searchedAddress = useTransactionHistoryAddressStore((state) => state.sanitizedAddress);

  const isViewingAnotherAddress = Boolean(
    connectedAddress && searchedAddress && !addressesEqual(connectedAddress, searchedAddress),
  );

  const isError = useMemo(() => {
    if (tx.isCctp || !tx.isWithdrawal) {
      if (
        tx.depositStatus === DepositStatus.L1_FAILURE ||
        tx.depositStatus === DepositStatus.EXPIRED
      ) {
        return true;
      }

      if (tx.depositStatus === DepositStatus.CREATION_FAILED) {
        return tx.assetType === AssetType.ETH;
      }
    }

    return tx.status === WithdrawalStatus.FAILURE;
  }, [tx]);

  const tokenSymbol = sanitizeTokenSymbol(tx.asset, {
    erc20L1Address: tx.tokenAddress,
    chainId: tx.sourceChainId,
  });

  const { claim, isClaiming } = useClaimWithdrawal(tx);
  const { claim: claimCctp, isClaiming: isClaimingCctp } = useClaimCctp(tx);
  const { redeem, isRedeeming } = useRedeemRetryable(tx, searchedAddress);

  const isConnectedToCorrectNetworkForAction = isDepositReadyToRedeem(tx)
    ? chainId === tx.childChainId // for redemption actions, we connect to the child chain
    : chainId === tx.destinationChainId; // for claims, we need to be on the destination chain

  const handleRedeemRetryable = useCallback(async () => {
    try {
      if (!isConnectedToCorrectNetworkForAction) {
        await switchChainAsync({ chainId: tx.childChainId });
      }

      await redeem();
    } catch (error: unknown) {
      if (isUserRejectedError(error)) {
        return;
      }
      errorToast(`Can't retry the deposit: ${formatTransactionError(error)}`);
    }
  }, [tx, isConnectedToCorrectNetworkForAction, redeem, switchChainAsync]);

  const handleClaim = useCallback(async () => {
    try {
      if (!isConnectedToCorrectNetworkForAction) {
        await switchChainAsync({ chainId: tx.destinationChainId });
      }

      if (tx.isCctp) {
        return await claimCctp();
      } else {
        return await claim();
      }
    } catch (error: unknown) {
      if (isUserRejectedError(error)) {
        return;
      }

      errorToast(
        `Can't claim ${type === 'deposits' ? 'deposit' : 'withdrawal'}: ${formatTransactionError(error)}`,
      );
    }
  }, [claim, claimCctp, isConnectedToCorrectNetworkForAction, switchChainAsync, tx, type]);

  const handleResumeLifiRoute = useCallback(async () => {
    if (!isLifiTransfer(tx) || !tx.lifiRoute) {
      return;
    }

    try {
      setIsResumingLifiRoute(true);
      await resumeLifiRoute(tx.lifiRoute, {
        signers: getSigners(sourceWallet, destinationWallet),
        switchChainAsync,
        onApprovalRequest: async (approvalRequest) => {
          const waitForInput = openDialog('approve_lifi_token', {
            lifiApproval: { approvalRequest },
          });
          const [confirmed] = await waitForInput();
          return confirmed;
        },
        onRouteUpdate: (lifiRoute) => {
          const transactionUpdates = {
            lifiRoute,
            ...(isLifiRouteComplete(lifiRoute)
              ? {
                  status: WithdrawalStatus.CONFIRMED,
                  destinationStatus: WithdrawalStatus.CONFIRMED,
                }
              : tx.destinationStatus === WithdrawalStatus.FAILURE &&
                  !lifiRoute.steps.some((step) => step.execution?.status === 'FAILED')
                ? { destinationStatus: WithdrawalStatus.UNCONFIRMED }
                : {}),
          };

          if (updateTransaction) {
            updateTransaction({ ...tx, ...transactionUpdates });
            return;
          }

          updateLifiTransactionInCache(tx, transactionUpdates);
        },
      });
    } catch (error: unknown) {
      if (isUserRejectedError(error)) {
        return;
      }

      errorToast("Can't resume LiFi transaction.");
    } finally {
      setIsResumingLifiRoute(false);
    }
  }, [
    destinationWallet,
    openDialog,
    sourceWallet,
    switchChainAsync,
    tx,
    updateLifiTransactionInCache,
    updateTransaction,
  ]);

  const getHelpOnError = () => {
    window.open(GET_HELP_LINK, '_blank');

    // track the button click
    trackEvent('Tx Error: Get Help Click', {
      network: networkName,
      transactionType: getTransactionType(tx),
    });
  };

  if (isDepositReadyToRedeem(tx)) {
    if (!isConnected) {
      return <ActionRowConnectButton ecosystem={sourceWallet.ecosystem} />;
    }

    // Failed retryable
    return isRedeeming ? (
      <span className="animate-pulse">Retrying...</span>
    ) : (
      <Button
        aria-label="Retry transaction"
        variant="primary"
        onClick={handleRedeemRetryable}
        className="w-14 bg-red-400 p-2 text-xs text-black"
      >
        Retry
      </Button>
    );
  }

  if (isResumingLifiRoute || isLifiTransferResumable(tx)) {
    if (!isConnected) {
      return <ActionRowConnectButton ecosystem={sourceWallet.ecosystem} />;
    }

    if (!connectedAddress || !tx.sender || !addressesEqual(connectedAddress, tx.sender)) {
      return null;
    }

    return (
      <>
        {isResumingLifiRoute ? (
          <span className="animate-pulse">Resuming...</span>
        ) : (
          <Button
            aria-label="Resume LiFi transaction"
            variant="primary"
            onClick={handleResumeLifiRoute}
            className={actionRowPrimaryButtonClassName}
          >
            Resume
          </Button>
        )}
        <DialogWrapper {...dialogProps} />
      </>
    );
  }

  if (isTxPending(tx)) {
    return (
      <div className="flex flex-col text-center text-xs">
        <TransferCountdown tx={tx} label="Time left:" />
      </div>
    );
  }

  if (tx.status === 'Confirmed') {
    if (tx.isCctp && tx.resolvedAt) {
      return null;
    }

    if (!isConnected) {
      return <ActionRowConnectButton ecosystem={sourceWallet.ecosystem} />;
    }

    if (isLifiTransfer(tx)) {
      return null;
    }

    return isClaiming || isClaimingCctp ? (
      <span className="my-2 animate-pulse text-xs">Claiming...</span>
    ) : (
      <Tooltip
        content={
          <span>{`Funds will arrive at ${searchedAddress} on ${getNetworkName(
            tx.destinationChainId,
          )} once the claim transaction succeeds.`}</span>
        }
        show={isViewingAnotherAddress}
      >
        <Button
          aria-label={`Claim ${formatAmount(Number(tx.value), {
            symbol: tokenSymbol,
          })}`}
          variant="primary"
          className="w-14 rounded bg-green-400 p-2 text-xs text-black"
          onClick={handleClaim}
        >
          Claim
        </Button>
      </Tooltip>
    );
  }

  if (isError) {
    return (
      <Button variant="secondary" className="w-14 border-white/30 text-xs" onClick={getHelpOnError}>
        Get help
      </Button>
    );
  }

  return null;
}
