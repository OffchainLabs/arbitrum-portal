import { BigNumber } from '@ethersproject/bignumber';
import { useDebounce } from '@uidotdev/usehooks';
import { getCallsStatus } from '@wagmi/core';
import dayjs from 'dayjs';
import pLimit from 'p-limit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSWRConfig } from 'swr';
import useSWRImmutable from 'swr/immutable';
import useSWRInfinite from 'swr/infinite';
import { useAccount, useConfig } from 'wagmi';
import { create } from 'zustand';

import { getProviderForChainId } from '@/token-bridge-sdk/utils';

import { useTxHashSearchState } from '../components/TransactionHistory/TransactionHistorySearchBar';
import {
  getDepositsWithoutStatusesFromCache,
  getLifiTransferDisplayStatus,
  getUpdatedCctpTransfer,
  getUpdatedEthDeposit,
  getUpdatedLifiTransfer,
  getUpdatedRetryableDeposit,
  getUpdatedWithdrawal,
  isCctpTransfer,
  isLifiTransfer,
  isOftTransfer,
  isSameTransaction,
  isTxPending,
} from '../components/TransactionHistory/helpers';
import { useTxHistoryChainFilter } from '../components/TransactionHistory/useTransactionHistoryChainFilter';
import { LifiMergedTransaction, MergedTransaction } from '../state/app/state';
import { transformDeposit, transformWithdrawal } from '../state/app/utils';
import { useCctpFetching } from '../state/cctpState';
import { ChainId } from '../types/ChainId';
import { Transaction } from '../types/Transactions';
import {
  Address,
  addressesEqual,
  findFirstBlockWithNonce,
  getNonce,
  isValidTransactionId,
  normalizeAddress,
  normalizeTransactionId,
} from '../util/AddressUtils';
import { trackEvent } from '../util/AnalyticsUtils';
import { backOff } from '../util/ExponentialBackoffUtils';
import {
  fetchLatestIndexedBlockNumber,
  shouldIncludeReceivedTxs,
  shouldIncludeSentTxs,
} from '../util/IndexerUtils';
import { getLifiRouteHistorySteps, getLifiTransactionSnapshot } from '../util/LifiRouteUtils';
import {
  LIFI_TRANSFER_PROCESS_TYPES,
  getExecutedLifiRouteTxHash,
  getPendingLifiRouteBatchIds,
  isPendingLifiProcessId,
  isValidLifiTransactionHash,
  rejectLifiRouteBatchId,
  resolveLifiRouteBatchId,
} from '../util/LifiTransactionStatus';
import { captureSentryErrorWithExtraData } from '../util/SentryUtils';
import { BATCH_FETCH_BLOCKS } from '../util/chainBlockRanges';
import { TxHistoryChainFilter, getChainFilterKey, matchesChainFilter } from '../util/chainFilter';
import { fetchDeposits } from '../util/deposits/fetchDeposits';
import { updateAdditionalDepositData } from '../util/deposits/helpers';
import { getNetworksRelationship } from '../util/getNetworksRelationship';
import { isBundleRejectedError } from '../util/isUserRejectedError';
import { logger } from '../util/logger';
import { getExplorerUrl, isNetwork } from '../util/networks';
import { normalizeTimestamp } from '../util/normalizeTimestamp';
import { ChainPairFetch, getFailedChainPairs } from '../util/txHistory/chainPairFetches';
import { fetchTransactionsByTxHash } from '../util/txHistory/fetchTransactionsByTxHash';
import { ChainPair, getMultiChainFetchList, getTxHistoryRoutes } from '../util/txHistoryRoutes';
import { FetchWithdrawalsParams, fetchWithdrawals } from '../util/withdrawals/fetchWithdrawals';
import { WithdrawalFromIndexer } from '../util/withdrawals/fetchWithdrawalsFromIndexer';
import {
  EthWithdrawal,
  isTokenWithdrawal,
  mapETHWithdrawalToL2ToL1EventResult,
  mapTokenWithdrawalFromEventLogsToL2ToL1EventResult,
  mapWithdrawalFromIndexerToL2ToL1EventResult,
} from '../util/withdrawals/helpers';
import { ecosystems } from '../wallet/ecosystems';
import { useWalletForEcosystem } from '../wallet/hooks/useWallets';
import { AssetType, L2ToL1EventResultPlus, WithdrawalInitiated } from './arbTokenBridge.types';
import { canFetchTransactionHistory } from './canFetchTransactionHistory';
import { useAccountType } from './useAccountType';
import { DisabledFeatures } from './useArbQueryParams';
import { useDisabledFeatures } from './useDisabledFeatures';
import { useIsTestnetMode } from './useIsTestnetMode';
import {
  getCachedLifiTransactions,
  useLifiMergedTransactionCacheStore,
} from './useLifiMergedTransactionCacheStore';
import { useLifiTransactionHistory } from './useLifiTransactionHistory';
import {
  getUpdatedOftTransfer,
  updateAdditionalLayerZeroData,
  useOftTransactionHistory,
} from './useOftTransactionHistory';

const LIFI_BATCH_STATUS_POLL_INTERVAL_MS = 1_000;

export type UseTransactionHistoryResult = {
  transactions: MergedTransaction[];
  loading: boolean;
  completed: boolean;
  error: unknown;
  failedChainPairs: ChainPair[];
  failedTxs: FailedTx[];
  pause: () => void;
  resume: () => void;
  retryFailedTxs: () => void;
  addPendingTransaction: (tx: MergedTransaction) => void;
  updateTransaction: (tx: MergedTransaction) => void;
  updatePendingTransaction: (tx: MergedTransaction) => Promise<void>;
};

const hasFailedTxs = (txPage?: { failedTxs: FailedTx[] }) => (txPage?.failedTxs.length ?? 0) > 0;

export type FailedTx = {
  // some withdrawals have no hash to show
  txId?: string;
  // the chain the tx hash lives on, for the explorer link
  txChainId: number;
  parentChainId: number;
  childChainId: number;
};

type TransformedTxPage = {
  transactions: MergedTransaction[];
  failedTxs: FailedTx[];
};

// `keepPreviousData` can show another search's pages, so each page keeps its address and filter
type TxPage = TransformedTxPage & {
  address: string;
  filterKey: string;
  // size of the list this page was sliced from, which the cached pages can't see change
  totalCount: number;
};

export type Deposit = Transaction;

export type Withdrawal = WithdrawalFromIndexer | WithdrawalInitiated | EthWithdrawal;

type DepositOrWithdrawal = Deposit | Withdrawal;

export type Transfer = DepositOrWithdrawal | MergedTransaction;

type ForceFetchReceivedStore = {
  forceFetchReceived: boolean;
  setForceFetchReceived: (forceFetchReceived: boolean) => void;
};

type LifiBatchResolution =
  | { kind: 'pending' }
  | { kind: 'rejected' }
  | { kind: 'retry' }
  | { kind: 'resolved'; transaction: LifiMergedTransaction };

function rejectLifiBatchTransaction(
  transaction: LifiMergedTransaction,
  batchId: string,
): LifiMergedTransaction | undefined {
  if (!transaction.lifiRoute) {
    return undefined;
  }

  const acceptedTxHash = getExecutedLifiRouteTxHash(transaction.lifiRoute);
  if (!acceptedTxHash) {
    return undefined;
  }

  return {
    ...transaction,
    txId: transaction.txId === batchId ? acceptedTxHash : transaction.txId,
    lifiRoute: rejectLifiRouteBatchId({ route: transaction.lifiRoute, batchId }),
  };
}

export const useForceFetchReceived = create<ForceFetchReceivedStore>((set) => ({
  forceFetchReceived: false,
  setForceFetchReceived: (forceFetchReceived) => set({ forceFetchReceived }),
}));

function getTransactionTimestamp(tx: Transfer) {
  if (isLifiTransfer(tx)) {
    return normalizeTimestamp(tx.createdAt ?? 0);
  }

  if (isCctpTransfer(tx)) {
    return normalizeTimestamp(tx.createdAt ?? 0);
  }

  if (isOftTransfer(tx)) {
    return normalizeTimestamp(tx.createdAt ?? 0);
  }

  if (isDeposit(tx)) {
    return normalizeTimestamp(tx.timestampCreated ?? 0);
  }

  if (isWithdrawalFromIndexer(tx)) {
    return normalizeTimestamp(tx.l2BlockTimestamp);
  }

  return normalizeTimestamp(tx.timestamp?.toNumber() ?? 0);
}

function sortByTimestampDescending(a: Transfer, b: Transfer) {
  return getTransactionTimestamp(b) - getTransactionTimestamp(a);
}

function isWithdrawalFromIndexer(tx: Withdrawal): tx is WithdrawalFromIndexer {
  return tx.source === 'subgraph';
}

function isDeposit(tx: DepositOrWithdrawal): tx is Deposit {
  return tx.direction === 'deposit';
}

async function transformTransaction(tx: Transfer): Promise<MergedTransaction> {
  // LifiTransaction are already MergedTransaction
  if (isLifiTransfer(tx)) {
    return tx;
  }

  const parentProvider = getProviderForChainId(tx.parentChainId);
  const childProvider = getProviderForChainId(tx.childChainId);

  if (isCctpTransfer(tx)) {
    return tx;
  }

  if (isOftTransfer(tx)) {
    return await updateAdditionalLayerZeroData(tx);
  }

  if (isDeposit(tx)) {
    return transformDeposit(await updateAdditionalDepositData(tx));
  }

  let withdrawal: L2ToL1EventResultPlus | undefined;

  if (isWithdrawalFromIndexer(tx)) {
    withdrawal = await mapWithdrawalFromIndexerToL2ToL1EventResult({
      withdrawal: tx,
      l1Provider: parentProvider,
      l2Provider: childProvider,
    });
  } else {
    if (isTokenWithdrawal(tx)) {
      withdrawal = await mapTokenWithdrawalFromEventLogsToL2ToL1EventResult({
        result: tx,
        l1Provider: parentProvider,
        l2Provider: childProvider,
      });
    } else {
      withdrawal = await mapETHWithdrawalToL2ToL1EventResult({
        event: tx,
        l1Provider: parentProvider,
        l2Provider: childProvider,
      });
    }
  }

  if (withdrawal) {
    return transformWithdrawal(withdrawal);
  }

  // Throw user friendly error in case we catch it and display in the UI.
  throw new Error(
    'An error has occurred while fetching a transaction. Please try again later or contact the support.',
  );
}

// One tx that fails to load (RPC error, missing receipt) must not fail the whole page.
export async function transformTransactionsPage(
  txs: Transfer[],
  transform: (tx: Transfer) => Promise<MergedTransaction> = transformTransaction,
): Promise<TransformedTxPage> {
  const results = await Promise.allSettled(txs.map(transform));
  const page: TransformedTxPage = { transactions: [], failedTxs: [] };
  const errors: unknown[] = [];

  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      page.transactions.push(result.value);
      return;
    }

    const tx = txs[i]!;
    errors.push(result.reason);
    page.failedTxs.push({
      txId: getTxIdFromTransaction(tx),
      txChainId: getTxChainId(tx),
      parentChainId: Number(tx.parentChainId),
      childChainId: Number(tx.childChainId),
    });
  });

  // one report per page, so an outage doesn't send an event per tx
  if (page.failedTxs.length > 0) {
    logger.warn(errors);
    captureSentryErrorWithExtraData({
      error: errors[0],
      originFunction: 'useTransactionHistory transformTransactionsPage',
      additionalData: { failedTxCount: String(page.failedTxs.length) },
      // strings, since Sentry flattens context objects nested deeper than 3 levels
      context: {
        failedTxs: page.failedTxs.map(
          (tx, i) =>
            `${tx.txId ?? 'unknown'} (${tx.parentChainId} <> ${tx.childChainId}): ${
              errors[i] instanceof Error ? errors[i].message : String(errors[i])
            }`,
        ),
      },
    });
  }

  return page;
}

function getTxChainId(tx: Transfer) {
  if (isCctpTransfer(tx) || isOftTransfer(tx) || isLifiTransfer(tx)) {
    return tx.sourceChainId;
  }
  return Number(isDeposit(tx) ? tx.parentChainId : tx.childChainId);
}

function getTxPageSize(page: TxPage) {
  return page.transactions.length + page.failedTxs.length;
}

function getTxIdFromTransaction(tx: Transfer) {
  if (isCctpTransfer(tx) || isOftTransfer(tx) || isLifiTransfer(tx)) {
    return tx.txId;
  }
  if (isDeposit(tx)) {
    return tx.txID;
  }
  if (isWithdrawalFromIndexer(tx)) {
    return tx.l2TxHash;
  }
  if (isTokenWithdrawal(tx)) {
    return tx.txHash;
  }
  return tx.l2TxHash ?? tx.transactionHash;
}

function getCacheKeyFromTransaction(tx: Transfer) {
  const txId = getTxIdFromTransaction(tx);
  if (!txId) {
    return undefined;
  }

  if (isLifiTransfer(tx)) {
    return `lifi-${tx.sourceChainId}-${tx.destinationChainId}-${normalizeTransactionId(txId)}`;
  }

  const base = `${tx.parentChainId}-${txId.toLowerCase()}`;

  // For token withdrawals from event logs, include _l2ToL1Id to preserve batch events
  if ('_l2ToL1Id' in tx && tx._l2ToL1Id) {
    return `${base}-${(tx._l2ToL1Id as BigNumber).toString()}`;
  }
  // For ETH withdrawals from event logs, include position
  if ('position' in tx && (tx as { position: BigNumber }).position) {
    return `${base}-${(tx as { position: BigNumber }).position.toString()}`;
  }
  // For subgraph withdrawals, include the entity id (unique per event)
  if ('source' in tx && tx.source === 'subgraph' && 'id' in tx) {
    return `${base}-${(tx as WithdrawalFromIndexer).id}`;
  }
  return base;
}

const UNKNOWN_LIFI_TOKEN_SYMBOL = 'Unknown';

function mergeLifiTransaction({
  existingTx,
  incomingTx,
}: {
  existingTx: LifiMergedTransaction;
  incomingTx: LifiMergedTransaction;
}): LifiMergedTransaction {
  const existingSnapshot = getLifiTransactionSnapshot(existingTx);
  const incomingSnapshot = getLifiTransactionSnapshot(incomingTx);
  if (!existingSnapshot || !incomingSnapshot) {
    return getLifiTransferDisplayStatus({
      ...existingTx,
      ...incomingTx,
      lifiRoute: existingTx.lifiRoute ?? incomingTx.lifiRoute,
    });
  }

  const { parentChainId, childChainId, isDepositMode } = getNetworksRelationship({
    sourceChainId: incomingTx.sourceChainId,
    destinationChainId: incomingTx.destinationChainId,
  });
  const incomingFromToken =
    incomingSnapshot.fromAmount.token.symbol === UNKNOWN_LIFI_TOKEN_SYMBOL
      ? undefined
      : incomingSnapshot.fromAmount.token;
  const incomingToAmount =
    incomingTx.toAmount?.token.symbol === UNKNOWN_LIFI_TOKEN_SYMBOL
      ? undefined
      : incomingTx.toAmount;
  const routeStepCount =
    existingTx.lifiRoute?.steps.length ?? existingTx.lifiRouteSteps?.length ?? 0;
  const hasRouteHistory = routeStepCount > 0;
  const preserveRouteAmounts = routeStepCount > 1;
  const preserveToAmount = hasRouteHistory && (!!existingTx.lifiRoute || preserveRouteAmounts);
  const existingToAmount = hasRouteHistory ? existingSnapshot.toAmount : existingTx.toAmount;
  const incomingTool = incomingSnapshot.toolsDetails[0];
  const existingTool = existingSnapshot.toolsDetails[0];

  return getLifiTransferDisplayStatus({
    ...existingTx,
    ...incomingTx,
    txId: hasRouteHistory ? existingTx.txId : incomingTx.txId,
    parentChainId,
    childChainId,
    direction: isDepositMode ? 'deposit' : 'withdraw',
    isWithdrawal: !isDepositMode,
    resolvedAt: incomingTx.resolvedAt ?? existingTx.resolvedAt,
    destinationTxId: incomingTx.destinationTxId ?? existingTx.destinationTxId,
    durationMs: Number.isFinite(incomingSnapshot.durationMs)
      ? incomingSnapshot.durationMs
      : existingSnapshot.durationMs,
    fromAmount: preserveRouteAmounts
      ? existingSnapshot.fromAmount
      : {
          amount: incomingSnapshot.fromAmount.amount || existingSnapshot.fromAmount.amount,
          amountUSD:
            incomingSnapshot.fromAmount.amountUSD || existingSnapshot.fromAmount.amountUSD || '0',
          token: {
            address: incomingFromToken?.address || existingSnapshot.fromAmount.token.address || '',
            decimals:
              incomingFromToken?.decimals || existingSnapshot.fromAmount.token.decimals || 0,
            logoURI: incomingFromToken?.logoURI || existingSnapshot.fromAmount.token.logoURI || '',
            symbol:
              incomingFromToken?.symbol ||
              existingSnapshot.fromAmount.token.symbol ||
              UNKNOWN_LIFI_TOKEN_SYMBOL,
          },
        },
    toAmount: preserveToAmount ? existingSnapshot.toAmount : (incomingToAmount ?? existingToAmount),
    toolsDetails: hasRouteHistory
      ? existingSnapshot.toolsDetails
      : [
          {
            key: incomingTool.key || existingTool.key || '',
            name: incomingTool.name || existingTool.name || '',
            logoURI: incomingTool.logoURI || existingTool.logoURI || '',
          },
        ],
    lifiRoute: existingTx.lifiRoute ?? incomingTx.lifiRoute,
  });
}

function getLifiRouteIdentities(txs: Transfer[]) {
  const identities = new Map<string, string>();
  for (const tx of txs) {
    if (!isLifiTransfer(tx)) continue;
    const identity = getCacheKeyFromTransaction(tx);
    if (!identity) continue;
    const steps = tx.lifiRoute ? getLifiRouteHistorySteps(tx.lifiRoute) : (tx.lifiRouteSteps ?? []);
    for (const step of steps) {
      const toChainId = step.displaySteps.at(-1)?.toAmount.chainId ?? tx.destinationChainId;
      for (const process of step.execution?.process ?? []) {
        if (
          LIFI_TRANSFER_PROCESS_TYPES.has(process.type) &&
          !isPendingLifiProcessId(process) &&
          isValidLifiTransactionHash(process.txHash)
        ) {
          identities.set(
            `lifi-${step.fromChainId}-${toChainId}-${normalizeTransactionId(process.txHash)}`,
            identity,
          );
        }
      }
    }
  }
  return identities;
}

// remove the duplicates from the transactions passed
function dedupeTransactions(txs: Transfer[]) {
  const identities = getLifiRouteIdentities(txs);
  const transactionsByCacheKey = new Map<string | undefined, Transfer>();

  for (const tx of txs) {
    const key = getCacheKeyFromTransaction(tx);
    const cacheKey = key ? (identities.get(key) ?? key) : key;
    const existingTx = transactionsByCacheKey.get(cacheKey);

    if (existingTx && isLifiTransfer(existingTx) && isLifiTransfer(tx)) {
      transactionsByCacheKey.set(cacheKey, mergeLifiTransaction({ existingTx, incomingTx: tx }));
      continue;
    }

    transactionsByCacheKey.set(cacheKey, tx);
  }

  return Array.from(transactionsByCacheKey.values());
}

export function getDedupedTransactionsForPagination({
  fetchedTransactions,
  cachedDeposits,
  cachedLifiTransactions,
}: {
  fetchedTransactions: Transfer[];
  cachedDeposits: Transfer[];
  cachedLifiTransactions: Transfer[];
}) {
  return dedupeTransactions([
    ...cachedLifiTransactions,
    ...fetchedTransactions,
    ...cachedDeposits,
  ]).sort(sortByTimestampDescending);
}

function getMergedTransactionIdentity(tx: MergedTransaction) {
  const normalizedTxId = normalizeTransactionId(tx.txId);

  if (isLifiTransfer(tx)) {
    return `lifi-${tx.sourceChainId}-${tx.destinationChainId}-${normalizedTxId}`;
  }

  return `${tx.parentChainId}-${tx.childChainId}-${normalizedTxId}`;
}

function isTransactionForAddress(tx: MergedTransaction, address?: Address) {
  // make sure txs are for the current account, we can have a mismatch when switching accounts for a bit
  return addressesEqual(tx.sender, address) || addressesEqual(tx.destination, address);
}

export function mergeTransactions({
  address,
  newTransactions = [],
  fetchedTransactions = [],
}: {
  address?: Address;
  newTransactions?: MergedTransaction[];
  fetchedTransactions?: MergedTransaction[][];
}) {
  const flattenedFetchedTransactions = fetchedTransactions.flat();
  const identities = getLifiRouteIdentities(
    [...newTransactions, ...flattenedFetchedTransactions].filter((tx) =>
      isTransactionForAddress(tx, address),
    ),
  );
  const getIdentity = (tx: MergedTransaction) => {
    const identity = getMergedTransactionIdentity(tx);
    return identities.get(identity) ?? identity;
  };
  const fetchedByIdentity = new Map<string, MergedTransaction[]>();

  for (const tx of flattenedFetchedTransactions) {
    if (!isTransactionForAddress(tx, address)) {
      continue;
    }

    const identity = getIdentity(tx);
    const existingTransactions = fetchedByIdentity.get(identity) ?? [];

    if (isLifiTransfer(tx)) {
      const [existingTx] = existingTransactions;
      fetchedByIdentity.set(
        identity,
        existingTx && isLifiTransfer(existingTx)
          ? [mergeLifiTransaction({ existingTx, incomingTx: tx })]
          : [tx],
      );
      continue;
    }

    fetchedByIdentity.set(identity, [...existingTransactions, tx]);
  }

  const pendingOnlyTransactions = newTransactions.filter((tx) => {
    if (!isTransactionForAddress(tx, address)) {
      return false;
    }

    const fetchedTransactionsWithSameIdentity = fetchedByIdentity.get(getIdentity(tx)) ?? [];
    const [fetchedTx] = fetchedTransactionsWithSameIdentity;

    if (isLifiTransfer(tx) && fetchedTx && isLifiTransfer(fetchedTx)) {
      fetchedByIdentity.set(getIdentity(tx), [
        mergeLifiTransaction({ existingTx: tx, incomingTx: fetchedTx }),
      ]);
      return false;
    }

    return !fetchedTransactionsWithSameIdentity.some((fetchedTx) => {
      if (isLifiTransfer(fetchedTx) && isLifiTransfer(tx)) {
        return getIdentity(fetchedTx) === getIdentity(tx);
      }

      return isSameTransaction(
        { ...fetchedTx, txId: normalizeTransactionId(fetchedTx.txId) },
        { ...tx, txId: normalizeTransactionId(tx.txId) },
      );
    });
  });

  return [...Array.from(fetchedByIdentity.values()).flat(), ...pendingOnlyTransactions].sort(
    (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
  );
}

export async function fetchWithdrawalsInBatches(
  params: FetchWithdrawalsParams & {
    batchSizeBlocks?: number;
  },
): Promise<Withdrawal[]> {
  const latestBlockNumber = params.toBlock ?? (await params.l2Provider.getBlockNumber());

  let fromBlock = params.fromBlock ?? 1;
  const toBlock = params.toBlock ?? latestBlockNumber;

  if (toBlock < fromBlock) {
    throw new Error(`toBlock (${toBlock}) cannot be lower than fromBlock (${fromBlock})`);
  }

  const childChainId = (await params.l2Provider.getNetwork()).chainId;
  const { isOrbitChain } = isNetwork(childChainId);

  // Note: same logic present inside `fetchWithdrawals` function, but this gates
  // even earlier, before the batches are sliced.
  //
  // Zero sender nonce on an Orbit chain means the address has no L3 activity,
  // so it can't have initiated any withdrawals. Escape before slicing into batches
  // to avoid firing the per-batch nonce/subgraph/block-number calls hundreds of
  // times. `forceFetchReceived` opts out (e.g., SCWs).
  if (isOrbitChain && params.sender && !params.forceFetchReceived) {
    const senderNonce = await backOff(() =>
      getNonce(params.sender, { provider: params.l2Provider }),
    );
    if (senderNonce === 0) {
      return [];
    }

    // For self-withdrawals on Orbit chains (sender == receiver), the user
    // can't have any withdrawals before their first L2 tx. Binary-search
    // for that block (~log2(latestBlock) RPCs) and use it as the lower bound
    // to skip empty pre-history.
    //
    // Only do this when BATCH_FETCH_BLOCKS is small. With a batch size in the
    // millions (~a handful of total batches), the ~25 sequential probe calls
    // cost more than they save. On chains with a small batch size (hundreds or
    // thousands of batches), the savings dominate.
    const SMALL_BATCH_SIZE_THRESHOLD = 100_000;
    const batchSizeIsSmall =
      typeof params.batchSizeBlocks === 'number' &&
      params.batchSizeBlocks <= SMALL_BATCH_SIZE_THRESHOLD;

    // Apply when there are no separate receiver queries to worry about:
    // either receiver is undefined (e.g., SCW connected to child chain — only
    // sent txns are fetched), or receiver == sender (EOA self-withdrawal).
    if (batchSizeIsSmall && (!params.receiver || addressesEqual(params.sender, params.receiver))) {
      const firstBlock = await findFirstBlockWithNonce({
        address: params.sender,
        provider: params.l2Provider,
        latestBlock: latestBlockNumber,
      });
      if (firstBlock > fromBlock) {
        fromBlock = Math.max(0, firstBlock - 1);
      }
    }
  }

  const batchSizeBlocks = params.batchSizeBlocks ?? 5_000_000;
  const batchCount = Math.ceil((toBlock - fromBlock) / batchSizeBlocks);
  const lastIndexedBlock = await fetchLatestIndexedBlockNumber(childChainId);

  // Max parallel fetches to avoid 429 errors
  const limit = pLimit(10);

  const promises = Array.from({ length: batchCount }, (_, i) => {
    // Math.min makes sure we don't fetch above toBlock
    const fromBlockForBatch = Math.min(fromBlock + i * batchSizeBlocks, toBlock);
    const toBlockForBatch = Math.min(fromBlockForBatch + batchSizeBlocks, toBlock);

    return limit(async () => {
      performance.mark(`withdrawal batch start chainId:${childChainId} ${i}/${batchCount}`);
      const result = await fetchWithdrawals({
        ...params,
        fromBlock: fromBlockForBatch,
        toBlock: toBlockForBatch,
        lastIndexedBlock,
      });
      performance.mark(`withdrawal batch end chainId:${childChainId} ${i}/${batchCount}`);
      return result;
    });
  });

  const results = await Promise.all(promises);

  return results.flat();
}

// SWR cache for pending transactions initiated in the current session.
// Does not fetch; only reads/writes the `new_tx_list` cache. Use this instead
// of `useTransactionHistory` when a component only needs to add a pending tx.
export const useAddPendingTransactions = (address: Address | undefined) => {
  const { data: newTransactionsData, mutate: mutateNewTransactionsData } = useSWRImmutable<
    MergedTransaction[]
  >(address ? ['new_tx_list', normalizeAddress(address)] : null);

  const addPendingTransaction = useCallback(
    (tx: MergedTransaction) => {
      if (!isTxPending(tx)) {
        return;
      }

      mutateNewTransactionsData((currentNewTransactions) => {
        if (!currentNewTransactions) {
          return [tx];
        }

        return [
          tx,
          ...currentNewTransactions.filter((currentTx) => !isSameTransaction(currentTx, tx)),
        ];
      });
    },
    [mutateNewTransactionsData],
  );

  const updatePendingTransaction = useCallback(
    (tx: MergedTransaction) => {
      mutateNewTransactionsData(
        (currentNewTransactions) =>
          currentNewTransactions?.map((currentTx) =>
            isSameTransaction(currentTx, tx) ? tx : currentTx,
          ),
        false,
      );
    },
    [mutateNewTransactionsData],
  );

  return {
    newTransactionsData,
    mutateNewTransactionsData,
    addPendingTransaction,
    updatePendingTransaction,
  };
};

/**
 * Fetches transaction history only for deposits and withdrawals, without their statuses.
 * `chainFilter` is the debounced filter owned by `useTransactionHistory`, so the SWR keys
 * and the fetcher always see the same settled value.
 */
const useTransactionHistoryWithoutStatuses = (
  address: Address | undefined,
  chainFilter: TxHistoryChainFilter,
) => {
  const { account } = useWalletForEcosystem('evm');
  const [isTestnetMode] = useIsTestnetMode();
  const evmAddress = address && ecosystems.evm.address.isValid(address) ? address : undefined;
  const { accountType, isLoading: isLoadingAccountType } = useAccountType(evmAddress ?? '');
  const isSmartContractWallet = accountType === 'smart-contract-wallet';
  const { isFeatureDisabled } = useDisabledFeatures();
  const isTxHistoryEnabled = !isFeatureDisabled(DisabledFeatures.TX_HISTORY);

  const forceFetchReceived = useForceFetchReceived((state) => state.forceFetchReceived);

  const chainFilterKey = getChainFilterKey(chainFilter);

  const cctpTransfersMainnet = useCctpFetching({
    walletAddress: evmAddress,
    l1ChainId: ChainId.Ethereum,
    l2ChainId: ChainId.ArbitrumOne,
    pageNumber: 0,
    pageSize: isTxHistoryEnabled ? 1000 : 0,
    type: 'all',
  });

  const cctpTransfersTestnet = useCctpFetching({
    walletAddress: evmAddress,
    l1ChainId: ChainId.Sepolia,
    l2ChainId: ChainId.ArbitrumSepolia,
    pageNumber: 0,
    pageSize: isTxHistoryEnabled ? 1000 : 0,
    type: 'all',
  });

  const combinedCctpMainnetTransfers = [
    ...(cctpTransfersMainnet.deposits?.completed || []),
    ...(cctpTransfersMainnet.withdrawals?.completed || []),
    ...(cctpTransfersMainnet.deposits?.pending || []),
    ...(cctpTransfersMainnet.withdrawals?.pending || []),
  ];

  const combinedCctpTestnetTransfers = [
    ...(cctpTransfersTestnet.deposits?.completed || []),
    ...(cctpTransfersTestnet.withdrawals?.completed || []),
    ...(cctpTransfersTestnet.deposits?.pending || []),
    ...(cctpTransfersTestnet.withdrawals?.pending || []),
  ];

  const cctpLoading =
    cctpTransfersMainnet.isLoadingDeposits ||
    cctpTransfersMainnet.isLoadingWithdrawals ||
    cctpTransfersTestnet.isLoadingDeposits ||
    cctpTransfersTestnet.isLoadingWithdrawals;

  // Scoped to the mode being displayed: both hooks always run, so combining all
  // four would let a testnet indexer outage blank out mainnet history.
  const activeCctpTransfers = isTestnetMode ? cctpTransfersTestnet : cctpTransfersMainnet;
  const cctpError = activeCctpTransfers.depositsError ?? activeCctpTransfers.withdrawalsError;

  const { transactions: oftTransfers, isLoading: oftLoading } = useOftTransactionHistory({
    walletAddress: isTxHistoryEnabled ? evmAddress : undefined,
    isTestnet: isTestnetMode,
  });
  const { data: lifiHistoryTransfers, isLoading: lifiHistoryLoading } = useLifiTransactionHistory({
    walletAddress:
      isTxHistoryEnabled && !isSmartContractWallet && !isTestnetMode ? address : undefined,
  });

  const connectedChainId = account.chainId;
  const canFetch = canFetchTransactionHistory({
    address: evmAddress,
    isLoadingAccountType,
    isTxHistoryEnabled,
    isSmartContractWallet,
    connectedChainId,
  });
  // SCW history is network-specific, so scope the cache by the connected chain
  // to revalidate on network switch. EOA history is network-agnostic.
  const smartContractWalletChainScope = isSmartContractWallet ? connectedChainId : undefined;

  // Each pair's failure is cached with the list it emptied, so the warning
  // always describes the list on screen.
  const fetcher = useCallback(
    async (type: 'deposits' | 'withdrawals'): Promise<ChainPairFetch<DepositOrWithdrawal>[]> => {
      if (!canFetch) {
        return [];
      }

      return Promise.all(
        getMultiChainFetchList()
          .filter((chainPair) => {
            // Only fetch chain pairs touching a selected chain — the same rule
            // as the display filter, so the fetch list and the shown
            // transactions can't disagree.
            if (
              !matchesChainFilter({
                filter: chainFilter,
                sourceChainId: chainPair.parentChainId,
                destinationChainId: chainPair.childChainId,
              })
            ) {
              return false;
            }

            if (isSmartContractWallet) {
              if (typeof connectedChainId === 'undefined') {
                return false;
              }
              // only fetch txs from the connected network
              return [chainPair.parentChainId, chainPair.childChainId].includes(connectedChainId);
            }

            return isNetwork(chainPair.parentChainId).isTestnet === isTestnetMode;
          })
          .map(async (chainPair) => {
            // SCW address is tied to a specific network
            // that's why we need to limit shown txs either to sent or received funds
            // otherwise we'd display funds for a different network, which could be someone else's account
            const isConnectedToParentChain = chainPair.parentChainId === connectedChainId;

            const includeSentTxs = shouldIncludeSentTxs({
              type,
              isSmartContractWallet,
              isConnectedToParentChain,
            });

            const includeReceivedTxs = shouldIncludeReceivedTxs({
              type,
              isSmartContractWallet,
              isConnectedToParentChain,
            });
            try {
              const batchSizeBlocks = BATCH_FETCH_BLOCKS[chainPair.childChainId];

              const withdrawalFn =
                typeof batchSizeBlocks === 'number' ? fetchWithdrawalsInBatches : fetchWithdrawals;

              const fetcherFn = type === 'deposits' ? fetchDeposits : withdrawalFn;

              // else, fetch deposits or withdrawals
              const transfers = await fetcherFn({
                sender: includeSentTxs ? evmAddress : undefined,
                receiver: includeReceivedTxs ? evmAddress : undefined,
                l1Provider: getProviderForChainId(chainPair.parentChainId),
                parentChainId: chainPair.parentChainId,
                l2Provider: getProviderForChainId(chainPair.childChainId),
                pageNumber: 0,
                pageSize: 1000,
                forceFetchReceived,
                batchSizeBlocks,
              });

              return { chainPair, transfers, failed: false };
            } catch {
              return { chainPair, transfers: [], failed: true };
            }
          }),
      );
    },
    [
      evmAddress,
      canFetch,
      connectedChainId,
      forceFetchReceived,
      isSmartContractWallet,
      isTestnetMode,
      chainFilter,
    ],
  );

  const {
    data: depositsData,
    error: depositsError,
    isLoading: depositsLoading,
  } = useSWRImmutable(
    canFetch
      ? [
          'tx_list',
          'deposits',
          evmAddress,
          isTestnetMode,
          smartContractWalletChainScope,
          chainFilterKey,
        ]
      : null,
    () => fetcher('deposits'),
  );

  const {
    data: withdrawalsData,
    error: withdrawalsError,
    isLoading: withdrawalsLoading,
  } = useSWRImmutable(
    canFetch
      ? [
          'tx_list',
          'withdrawals',
          evmAddress,
          isTestnetMode,
          forceFetchReceived,
          smartContractWalletChainScope,
          chainFilterKey,
        ]
      : null,
    () => fetcher('withdrawals'),
  );

  const deposits = (depositsData || []).flatMap((fetch) => fetch.transfers);

  const withdrawals = (withdrawalsData || []).flatMap((fetch) => fetch.transfers);
  const lifiHistoryTransactions = lifiHistoryTransfers || [];

  // CCTP, OFT and LiFi are fetched by single API calls rather than the scoped
  // chain-pair fan-out, so filter them here — before pagination — to keep
  // unrelated transfers from consuming page slots and per-tx mapping work.
  const matchesSelectedChains = (tx: MergedTransaction) =>
    matchesChainFilter({
      filter: chainFilter,
      sourceChainId: tx.sourceChainId,
      destinationChainId: tx.destinationChainId,
    });

  // merge deposits and withdrawals and sort them by date
  const transactions: Transfer[] = [
    ...deposits,
    ...withdrawals,
    ...(isTestnetMode ? combinedCctpTestnetTransfers : combinedCctpMainnetTransfers).filter(
      matchesSelectedChains,
    ),
    ...oftTransfers.filter(matchesSelectedChains),
    ...lifiHistoryTransactions.filter(matchesSelectedChains),
  ].flat();

  return {
    data: transactions,
    loading:
      isLoadingAccountType ||
      depositsLoading ||
      withdrawalsLoading ||
      cctpLoading ||
      oftLoading ||
      lifiHistoryLoading,
    error: depositsError ?? withdrawalsError ?? cctpError,
    failedChainPairs: getFailedChainPairs([...(depositsData || []), ...(withdrawalsData || [])]),
  };
};

const trackedTxHashSearches = new Set<string>();

/**
 * Resolves a source chain tx hash directly from its receipt instead of
 * fetching the full address history, so it stays fast on chains where that
 * fetch requires long event-log scans (e.g. Edu Chain). Only the chains
 * selected in the chain filter are searched.
 */
function useTransactionHistoryByTxHash(chainFilter: TxHistoryChainFilter) {
  const [isTestnetMode] = useIsTestnetMode();
  const { sanitizedTxHash: txHash } = useTxHashSearchState();

  const { data, error, isLoading, mutate } = useSWRImmutable(
    typeof txHash !== 'undefined' && isValidTransactionId(txHash)
      ? ([
          normalizeTransactionId(txHash),
          isTestnetMode,
          getChainFilterKey(chainFilter),
          'txHashSearch',
        ] as const)
      : null,
    async ([_txHash, _isTestnetMode]) => {
      const matchesFilter = (chainPair: ChainPair) =>
        matchesChainFilter({
          filter: chainFilter,
          sourceChainId: chainPair.parentChainId,
          destinationChainId: chainPair.childChainId,
        });

      const chainPairs = getMultiChainFetchList().filter(
        (chainPair) =>
          matchesFilter(chainPair) &&
          isNetwork(chainPair.parentChainId).isTestnet === _isTestnetMode,
      );
      // the probe set spans every route type, so it is wider than the canonical pairs
      const probeChainIds = [
        ...new Set(
          getTxHistoryRoutes({ isTestnetMode: _isTestnetMode })
            .filter(matchesFilter)
            .flatMap((chainPair) => [chainPair.parentChainId, chainPair.childChainId]),
        ),
      ];

      const transfers = await fetchTransactionsByTxHash({
        txHash: _txHash,
        chainPairs,
        probeChainIds,
        isTestnetMode: _isTestnetMode,
      });

      const transactions = await Promise.all(
        transfers.map((transfer) =>
          transformTransaction(transfer).catch((transformError) => {
            captureSentryErrorWithExtraData({
              error: transformError,
              originFunction: 'useTransactionHistoryByTxHash transformTransaction',
            });
            return null;
          }),
        ),
      );

      const results = transactions
        .filter((tx): tx is MergedTransaction => tx !== null)
        // CCTP/OFT/LiFi lookups are not chain-pair scoped, so apply the
        // chain filter to their results, same as the address history does
        .filter((tx) =>
          isCctpTransfer(tx) || isOftTransfer(tx) || isLifiTransfer(tx)
            ? matchesChainFilter({
                filter: chainFilter,
                sourceChainId: tx.sourceChainId,
                destinationChainId: tx.destinationChainId,
              })
            : true,
        )
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));

      // once per hash, so refetches and status polls do not count again
      if (!trackedTxHashSearches.has(_txHash)) {
        trackedTxHashSearches.add(_txHash);
        trackEvent('Tx Hash Search Result', {
          found: results.length > 0,
          sourceChainId: results[0]?.sourceChainId,
          isTestnetMode: _isTestnetMode,
        });
      }

      return results;
    },
    {
      shouldRetryOnError: false,
    },
  );

  return {
    transactions: data ?? [],
    loading: isLoading,
    completed: true,
    error,
    failedChainPairs: [],
    failedTxs: [],
    pause: () => {},
    resume: () => {},
    retryFailedTxs: () => {},
    addPendingTransaction: () => {},
    updateTransaction: (newTx: MergedTransaction) => {
      void mutate(
        (transactions) => transactions?.map((tx) => (isSameTransaction(tx, newTx) ? newTx : tx)),
        false,
      );
    },
    updatePendingTransaction: async () => {
      await mutate();
    },
  };
}

/**
 * Maps additional info to previously fetches transaction history, starting with the earliest data.
 * This is done in small batches to safely meet RPC limits.
 */
export const useTransactionHistory = (
  searchedAddress: Address | undefined,
  // TODO: look for a solution to this. It's used for now so that useEffect that handles pagination runs only a single instance.
  { runFetcher: runFetcherProp = false } = {},
): UseTransactionHistoryResult => {
  // a tx hash search disables the address pipeline and returns the hash result
  const { isTxHashSearch } = useTxHashSearchState();
  const address = isTxHashSearch ? undefined : searchedAddress;
  const runFetcher = !isTxHashSearch && runFetcherProp;
  const [isTestnetMode] = useIsTestnetMode();
  const { account } = useWalletForEcosystem('evm');
  const { connector } = useAccount();
  const wagmiConfig = useConfig();
  const connectedAddress = account.address;
  const evmAddress = address && ecosystems.evm.address.isValid(address) ? address : undefined;
  const { accountType, isLoading: isLoadingAccountType } = useAccountType(evmAddress ?? '');
  const isSmartContractWallet = accountType === 'smart-contract-wallet';

  const { isFeatureDisabled } = useDisabledFeatures();
  const isTxHistoryEnabled = !isFeatureDisabled(DisabledFeatures.TX_HISTORY);

  const chainFilter = useTxHistoryChainFilter();
  // Debounced so rapid switching in the open filter popover coalesces into a
  // single fetch fan-out. The debounce lives here — next to the instant filter
  // it lags behind — so the settling window below can be derived from both.
  const debouncedChainFilter = useDebounce(chainFilter, 500);
  const txHashSearchResult = useTransactionHistoryByTxHash(debouncedChainFilter);
  const debouncedChainFilterKey = getChainFilterKey(debouncedChainFilter);
  // While the debounce settles, fetch inputs (debounced) and display filtering
  // (instant) disagree; surface that window as loading so the table shows a
  // loader instead of a settled empty state.
  const isChainFilterSettling = debouncedChainFilterKey !== getChainFilterKey(chainFilter);

  const lifiTransactions = useLifiMergedTransactionCacheStore((state) => state.transactions);
  const updateLifiTransactionInCache = useLifiMergedTransactionCacheStore(
    (state) => state.updateTransaction,
  );
  const removeLifiTransactionFromCache = useLifiMergedTransactionCacheStore(
    (state) => state.removeTransaction,
  );
  // max number of transactions mapped in parallel
  const MAX_BATCH_SIZE = 3;
  // Pause fetching after specified number of days. User can resume fetching to get another batch.
  const PAUSE_SIZE_DAYS = 30;

  const [fetching, setFetching] = useState(true);
  const retryFailedPagesRef = useRef(false);
  const [retryRequested, setRetryRequested] = useState(false);
  const [pauseCount, setPauseCount] = useState(0);

  const {
    data,
    loading: isLoadingTxsWithoutStatus,
    error,
    failedChainPairs,
  } = useTransactionHistoryWithoutStatuses(address, debouncedChainFilter);

  const getCacheKey = useCallback(
    (pageNumber: number, prevPage: TxPage | null) => {
      if (prevPage) {
        if (getTxPageSize(prevPage) === 0) {
          // THIS is the last page
          return null;
        }
      }

      // The filter key is part of the key because the cached deposits and LiFi
      // transactions reach the page builder via closure: a filter change must
      // rebuild the pages even when the fetched `data` is content-identical.
      return address && !isLoadingTxsWithoutStatus && !isLoadingAccountType
        ? (['complete_tx_list', address, pageNumber, data, debouncedChainFilterKey] as const)
        : null;
    },
    [address, isLoadingTxsWithoutStatus, data, isLoadingAccountType, debouncedChainFilterKey],
  );
  // `data` is a new array on every render, so `getCacheKey` is too. Status updates read it through
  // a ref, so their callbacks keep their identity and polling isn't reset by unrelated renders.
  const getCacheKeyRef = useRef(getCacheKey);
  getCacheKeyRef.current = getCacheKey;

  const depositsFromCache = useMemo(() => {
    if (isLoadingAccountType || !account.chainId || !isTxHistoryEnabled) {
      return [];
    }
    return getDepositsWithoutStatusesFromCache(address)
      .filter((tx) => isNetwork(tx.parentChainId).isTestnet === isTestnetMode)
      .filter((tx) =>
        matchesChainFilter({
          filter: chainFilter,
          sourceChainId: tx.parentChainId,
          destinationChainId: tx.childChainId,
        }),
      )
      .filter((tx) => {
        const chainPairExists = getMultiChainFetchList().some((chainPair) => {
          return (
            chainPair.parentChainId === tx.parentChainId &&
            chainPair.childChainId === tx.childChainId
          );
        });

        if (!chainPairExists) {
          // chain pair doesn't exist in the fetch list but exists in cached transactions
          // this could happen if user made a transfer with a custom Orbit chain and then removed the network
          // we don't want to include these txs as it would cause tx history errors
          return false;
        }

        if (isSmartContractWallet) {
          if (!account.chainId) {
            return false;
          }
          // only include txs for the connected network
          return tx.parentChainId === account.chainId;
        }
        return true;
      });
  }, [
    address,
    isTestnetMode,
    isLoadingAccountType,
    isSmartContractWallet,
    account.chainId,
    isTxHistoryEnabled,
    chainFilter,
  ]);

  const lifiTransactionsFromCache = useMemo(() => {
    if (
      !useLifiMergedTransactionCacheStore.persist.hasHydrated() ||
      !address ||
      !isTxHistoryEnabled
    ) {
      return [];
    }

    return getCachedLifiTransactions(lifiTransactions, address).filter(
      (tx) =>
        tx.showInHistory !== false &&
        matchesChainFilter({
          filter: chainFilter,
          sourceChainId: tx.sourceChainId,
          destinationChainId: tx.destinationChainId,
        }),
    );
  }, [address, lifiTransactions, isTxHistoryEnabled, chainFilter]);

  const { mutate: mutateSWRCache } = useSWRConfig();
  const {
    data: txPages,
    error: txPagesError,
    size: page,
    setSize: setPage,
    mutate: mutateTxPages,
    isValidating,
    isLoading: isLoadingFirstPage,
  } = useSWRInfinite(
    getCacheKey,
    async ([, _address, _page, _data, _filterKey]): Promise<TxPage> => {
      // we get cached data and dedupe here because we need to ensure _data never mutates
      // otherwise, if we added a new tx to cache, it would return a new reference and cause the SWR key to update, resulting in refetching
      // duplicates may occur when txs are taken from the local storage
      // we don't use Set because it wouldn't dedupe objects with different reference (we fetch them from different sources)
      // LiFi history is fetched from the API and local cache; putting cache first lets fresher API records win.
      const dedupedTransactions = getDedupedTransactionsForPagination({
        fetchedTransactions: _data,
        cachedDeposits: depositsFromCache,
        cachedLifiTransactions: lifiTransactionsFromCache,
      });

      const startIndex = _page * MAX_BATCH_SIZE;
      const endIndex = startIndex + MAX_BATCH_SIZE;

      return {
        ...(await transformTransactionsPage(dedupedTransactions.slice(startIndex, endIndex))),
        address: _address,
        filterKey: _filterKey,
        totalCount: dedupedTransactions.length,
      };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      shouldRetryOnError: false,
      refreshWhenOffline: false,
      refreshWhenHidden: false,
      revalidateFirstPage: false,
      keepPreviousData: true,
      dedupingInterval: 1_000_000,
    },
  );

  // based on an example from SWR
  // https://swr.vercel.app/examples/infinite-loading
  const isLoadingMore =
    page > 0 && typeof txPages !== 'undefined' && typeof txPages[page - 1] === 'undefined';

  const completed =
    !isLoadingFirstPage &&
    typeof txPages !== 'undefined' &&
    txPages.at(-1)?.totalCount ===
      txPages.reduce((count, txPage) => count + getTxPageSize(txPage), 0);

  // transfers initiated by the user during the current session
  // we store it separately as there are a lot of side effects when mutating SWRInfinite
  const { newTransactionsData, mutateNewTransactionsData, addPendingTransaction } =
    useAddPendingTransactions(address);

  const transactions: MergedTransaction[] = useMemo(() => {
    // The fetch inputs are scoped with the debounced selection, so this filter
    // keeps already-built pages consistent with the instant selection during
    // the debounce window. Transfers initiated this session (newTransactions)
    // are exempt so a just-submitted transfer is always visible.
    const filteredTxPages = txPages?.map((txPage) =>
      txPage.transactions.filter((tx) =>
        matchesChainFilter({
          filter: chainFilter,
          sourceChainId: tx.sourceChainId,
          destinationChainId: tx.destinationChainId,
        }),
      ),
    );

    return mergeTransactions({
      address,
      newTransactions: newTransactionsData,
      fetchedTransactions: filteredTxPages,
    });
  }, [newTransactionsData, txPages, address, chainFilter]);

  const failedTxs = (txPages ?? [])
    .filter((txPage) => txPage.address === address && txPage.filterKey === debouncedChainFilterKey)
    .flatMap((txPage) => txPage.failedTxs)
    .filter((tx) =>
      matchesChainFilter({
        filter: chainFilter,
        sourceChainId: tx.parentChainId,
        destinationChainId: tx.childChainId,
      }),
    )
    // a tx submitted this session is already listed from local state
    .filter(
      (failedTx) =>
        !newTransactionsData?.some(
          (tx) =>
            tx.txId.toLowerCase() === failedTx.txId?.toLowerCase() &&
            tx.parentChainId === failedTx.parentChainId &&
            tx.childChainId === failedTx.childChainId,
        ),
    );

  const updateCachedTransaction = useCallback(
    (newTx: MergedTransaction) => {
      if (isLifiTransfer(newTx)) {
        updateLifiTransactionInCache(newTx);
      }

      // check if tx is a new transaction initiated by the user, and update it
      const foundInNewTransactions =
        typeof newTransactionsData?.find((oldTx) => isSameTransaction(oldTx, newTx)) !==
        'undefined';

      if (foundInNewTransactions) {
        // replace the existing tx with the new tx
        mutateNewTransactionsData((txs) =>
          txs?.map((oldTx) => {
            return { ...(isSameTransaction(oldTx, newTx) ? newTx : oldTx) };
          }),
        );
      }

      // the same tx can also exist in the paginated history (txPages, seeded from the
      // localStorage deposits cache), and mergeTransactions displays that copy, so it
      // must be updated too
      mutateTxPages((prevTxPages) => {
        if (!prevTxPages) {
          return;
        }

        let pageNumberToUpdate = 0;

        // search cache for the tx to update
        while (
          !prevTxPages[pageNumberToUpdate]?.transactions.find((oldTx) =>
            isSameTransaction(oldTx, newTx),
          )
        ) {
          pageNumberToUpdate++;

          if (pageNumberToUpdate > prevTxPages.length) {
            // tx not found
            return prevTxPages;
          }
        }

        const oldPageToUpdate = prevTxPages[pageNumberToUpdate];

        if (!oldPageToUpdate) {
          return prevTxPages;
        }

        // replace the old tx with the new tx
        const updatedPage = {
          ...oldPageToUpdate,
          transactions: oldPageToUpdate.transactions.map((oldTx) => {
            return isSameTransaction(oldTx, newTx) ? newTx : oldTx;
          }),
        };

        // `setPage` rebuilds the pages from each page's own cache entry, which this mutation
        // doesn't reach, so update that entry too or the next `setPage` brings the old tx back
        const pageKey = getCacheKeyRef.current(
          pageNumberToUpdate,
          prevTxPages[pageNumberToUpdate - 1] ?? null,
        );
        if (pageKey) {
          void mutateSWRCache(pageKey, updatedPage, { revalidate: false });
        }

        // all old pages including the new updated page
        const newTxPages = [
          ...prevTxPages.slice(0, pageNumberToUpdate),
          updatedPage,
          ...prevTxPages.slice(pageNumberToUpdate + 1),
        ];

        return newTxPages;
      }, false);
    },
    [
      mutateNewTransactionsData,
      mutateSWRCache,
      mutateTxPages,
      newTransactionsData,
      updateLifiTransactionInCache,
    ],
  );

  const removeCachedTransaction = useCallback(
    (tx: LifiMergedTransaction) => {
      removeLifiTransactionFromCache(tx);
      mutateNewTransactionsData(
        (transactions) => transactions?.filter((existing) => !isSameTransaction(existing, tx)),
        false,
      );
      mutateTxPages(
        (pages) =>
          pages?.map((txPage) => ({
            ...txPage,
            transactions: txPage.transactions.filter(
              (existing) => !isSameTransaction(existing, tx),
            ),
          })),
        false,
      );
    },
    [mutateNewTransactionsData, mutateTxPages, removeLifiTransactionFromCache],
  );

  const resolveLifiBatch = useCallback(
    async (transaction: LifiMergedTransaction, batchId: string): Promise<LifiBatchResolution> => {
      if (!connector || !transaction.lifiRoute) {
        return { kind: 'retry' };
      }

      try {
        const callsStatus = await getCallsStatus(wagmiConfig, { connector, id: batchId });
        if (callsStatus.status === 'pending') {
          return { kind: 'pending' };
        }

        const txHash = callsStatus.receipts?.at(-1)?.transactionHash;
        if (
          !txHash ||
          callsStatus.status !== 'success' ||
          callsStatus.receipts?.some((receipt) => receipt.status === 'reverted')
        ) {
          return { kind: 'rejected' };
        }

        const txLink = `${getExplorerUrl(callsStatus.chainId ?? transaction.sourceChainId)}/tx/${txHash}`;
        const lifiRoute = resolveLifiRouteBatchId({
          route: transaction.lifiRoute,
          batchId,
          txHash,
          txLink,
        });
        return {
          kind: 'resolved',
          transaction: {
            ...transaction,
            txId: transaction.showInHistory === false ? txHash : transaction.txId,
            showInHistory: true,
            lifiRoute,
          },
        };
      } catch (error) {
        return { kind: isBundleRejectedError(error) ? 'rejected' : 'retry' };
      }
    },
    [connector, wagmiConfig],
  );

  const reconcileLifiBatchTransaction = useCallback(
    async (tx: LifiMergedTransaction, signal: AbortSignal) => {
      const batchIds = getPendingLifiRouteBatchIds(tx.lifiRoute);
      if (
        batchIds.length === 0 ||
        !tx.lifiRoute ||
        !address ||
        !connectedAddress ||
        !addressesEqual(address, connectedAddress)
      ) {
        return;
      }

      let updatedTransaction = tx;
      for (const batchId of batchIds) {
        // eslint-disable-next-line no-await-in-loop -- Each batch updates the route used by the next.
        const resolution = await resolveLifiBatch(updatedTransaction, batchId);
        if (signal.aborted) {
          return;
        }
        if (resolution.kind === 'resolved') {
          updatedTransaction = resolution.transaction;
        } else if (resolution.kind === 'rejected') {
          const rejectedTransaction = rejectLifiBatchTransaction(updatedTransaction, batchId);
          if (!rejectedTransaction) {
            removeCachedTransaction(tx);
            return;
          }
          updatedTransaction = rejectedTransaction;
        }
      }

      if (updatedTransaction !== tx) {
        if (tx.showInHistory === false && updatedTransaction.showInHistory !== false) {
          addPendingTransaction(updatedTransaction);
        }
        updateCachedTransaction(updatedTransaction);
      }
    },
    [
      addPendingTransaction,
      address,
      connectedAddress,
      removeCachedTransaction,
      resolveLifiBatch,
      updateCachedTransaction,
    ],
  );

  useEffect(() => {
    if (!runFetcher || !isTxHistoryEnabled || !connector) {
      return;
    }
    const transactionsWithPendingBatches = address
      ? getCachedLifiTransactions(lifiTransactions, address).filter(
          (tx) => getPendingLifiRouteBatchIds(tx.lifiRoute).length > 0,
        )
      : [];
    if (transactionsWithPendingBatches.length === 0) {
      return;
    }

    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const reconcileTransactions = async () => {
      await Promise.all(
        transactionsWithPendingBatches.map((tx) =>
          reconcileLifiBatchTransaction(tx, controller.signal),
        ),
      );
      if (!controller.signal.aborted) {
        timeoutId = setTimeout(reconcileTransactions, LIFI_BATCH_STATUS_POLL_INTERVAL_MS);
      }
    };

    void reconcileTransactions();

    return () => {
      controller.abort();
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    };
  }, [
    address,
    connector,
    isTxHistoryEnabled,
    lifiTransactions,
    reconcileLifiBatchTransaction,
    runFetcher,
  ]);

  const updatePendingTransaction = useCallback(
    async (tx: MergedTransaction) => {
      if (!isTxPending(tx)) {
        // if not pending we don't need to check for status, we accept whatever status is passed in
        updateCachedTransaction(tx);
        return;
      }

      if (isOftTransfer(tx)) {
        const updatedOftTransfer = await getUpdatedOftTransfer(tx);
        updateCachedTransaction(updatedOftTransfer);
        return;
      }

      if (tx.isCctp) {
        const updatedCctpTransfer = await getUpdatedCctpTransfer(tx);
        updateCachedTransaction(updatedCctpTransfer);
        return;
      }

      if (isLifiTransfer(tx)) {
        const cachedTransaction = getCachedLifiTransactions(
          useLifiMergedTransactionCacheStore.getState().transactions,
          tx.sender ?? '',
        ).find((existing) => isSameTransaction(existing, tx));
        const updatedLifiTransfer = await getUpdatedLifiTransfer(cachedTransaction ?? tx);
        const currentTransaction = getCachedLifiTransactions(
          useLifiMergedTransactionCacheStore.getState().transactions,
          tx.sender ?? '',
        ).find((existing) => isSameTransaction(existing, tx));
        // SDK updates can arrive while the status request is in flight.
        if (currentTransaction !== cachedTransaction) {
          return;
        }
        updateCachedTransaction(getLifiTransferDisplayStatus(updatedLifiTransfer));
        return;
      }

      // ETH or token withdrawal
      if (tx.isWithdrawal) {
        const updatedWithdrawal = await getUpdatedWithdrawal(tx);
        updateCachedTransaction(updatedWithdrawal);
        return;
      }

      // eth deposits (either via eth deposit messages or retryable tickets)
      if (tx.assetType === AssetType.ETH) {
        const updatedEthDeposit = await getUpdatedEthDeposit(tx);
        updateCachedTransaction(updatedEthDeposit);
        return;
      }

      // token deposits (via retryable tickets)
      const updatedRetryableDeposit = await getUpdatedRetryableDeposit(tx);
      updateCachedTransaction(updatedRetryableDeposit);
    },
    [updateCachedTransaction],
  );

  // `setPage` changes with the loaded data and the chain filter, which must not reset pagination
  const setPageRef = useRef(setPage);
  setPageRef.current = setPage;
  useEffect(() => {
    if (!runFetcher || !address) return;
    setPageRef.current(1);
    setPauseCount(0);
    setFetching(true);
    retryFailedPagesRef.current = false;
  }, [address, runFetcher, debouncedChainFilterKey]);

  useEffect(() => {
    if (!txPages || !fetching || !runFetcher || isValidating) {
      return;
    }

    const firstPage = txPages[0];
    const lastPage = txPages[txPages.length - 1];

    if (
      !firstPage ||
      !lastPage ||
      lastPage.address !== address ||
      lastPage.filterKey !== debouncedChainFilterKey
    ) {
      return;
    }

    // a page where every tx failed has no tx to read, so look across the loaded txs
    const loadedTxs = txPages.flatMap((txPage) => txPage.transactions);

    // `keepPreviousData` shows the previous address's pages until the new ones load
    const newestTx = loadedTxs[0];
    if (newestTx && !isTransactionForAddress(newestTx, address)) {
      return;
    }

    // Retry pages with failed txs (e.g. after an RPC outage) only once the new page has loaded.
    // A retry running alongside a page fetch gets dropped, or fetches the new page twice.
    if (retryFailedPagesRef.current && txPages.length === page) {
      retryFailedPagesRef.current = false;
      const newPageNumber = txPages.length - 1;
      void mutateTxPages((pages) => pages, {
        revalidate: (txPage?: TxPage, pageKey?: unknown) =>
          Array.isArray(pageKey) && pageKey[2] !== newPageNumber && hasFailedTxs(txPage),
      });
      return;
    }

    // if a full page is fetched, we need to fetch more
    const shouldFetchNextPage = getTxPageSize(lastPage) === MAX_BATCH_SIZE;

    if (!shouldFetchNextPage) {
      setFetching(false);
      return;
    }

    // two whole pages failing in a row usually means an outage, so wait for the user instead of
    // paging on. One failed page can be a single broken chain with healthy txs behind it.
    const prevPage = txPages[txPages.length - 2];
    if (lastPage.transactions.length === 0 && prevPage?.transactions.length === 0) {
      pause();
      return;
    }

    const oldestTx = loadedTxs.at(-1);

    // with no tx loaded yet there is no date to pause on, so keep paging
    if (oldestTx) {
      const oldestTxDaysAgo = dayjs().diff(dayjs(oldestTx.createdAt ?? 0), 'days');

      const nextPauseThresholdDays = (pauseCount + 1) * PAUSE_SIZE_DAYS;
      const shouldPause = oldestTxDaysAgo >= nextPauseThresholdDays;

      if (shouldPause) {
        pause();
        setPauseCount((prevPauseCount) => prevPauseCount + 1);
        return;
      }
    }

    // make sure we don't over-fetch
    if (page === txPages.length) {
      setPage((prevPage) => prevPage + 1);
    }
  }, [
    txPages,
    setPage,
    page,
    pauseCount,
    fetching,
    runFetcher,
    isValidating,
    address,
    debouncedChainFilterKey,
    mutateTxPages,
  ]);

  useEffect(() => {
    if (typeof error !== 'undefined') {
      logger.warn(error);
      captureSentryErrorWithExtraData({
        error,
        originFunction: 'useTransactionHistoryWithoutStatuses',
      });
    }

    if (typeof txPagesError !== 'undefined') {
      logger.warn(txPagesError);
      captureSentryErrorWithExtraData({
        error: txPagesError,
        originFunction: 'useTransactionHistory',
      });
    }
  }, [error, txPagesError]);

  // a retry running alongside a page fetch gets dropped, so wait for the fetch to finish
  useEffect(() => {
    if (!retryRequested || isValidating) {
      return;
    }
    setRetryRequested(false);
    void mutateTxPages((pages) => pages, { revalidate: hasFailedTxs });
  }, [retryRequested, isValidating, mutateTxPages]);

  function pause() {
    setFetching(false);
  }

  function resume() {
    setFetching(true);
    retryFailedPagesRef.current = !!txPages?.some(hasFailedTxs);
    setPage((prevPage) => prevPage + 1);
  }

  function retryFailedTxs() {
    setRetryRequested(true);
  }

  if (isTxHashSearch) {
    return txHashSearchResult;
  }

  if (isLoadingTxsWithoutStatus || error) {
    return {
      transactions: newTransactionsData || [],
      loading: isLoadingTxsWithoutStatus,
      error,
      failedChainPairs: [],
      failedTxs: [],
      completed: true,
      pause,
      resume,
      retryFailedTxs,
      addPendingTransaction,
      updateTransaction: updateCachedTransaction,
      updatePendingTransaction,
    };
  }

  return {
    transactions,
    loading: isLoadingFirstPage || isLoadingMore || isChainFilterSettling,
    completed: completed && !isChainFilterSettling,
    error: txPagesError ?? error,
    failedChainPairs,
    failedTxs,
    pause,
    resume,
    retryFailedTxs,
    addPendingTransaction,
    updateTransaction: updateCachedTransaction,
    updatePendingTransaction,
  };
};
