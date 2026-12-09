import { ParentToChildMessageStatus } from '@arbitrum/sdk';
import type { RouteExtended } from '@lifi/sdk';
import * as lifiSdk from '@lifi/sdk';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import bs58 from 'bs58';
import { BigNumber } from 'ethers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Config } from 'wagmi';

import { useTransactionHistoryAddressStore } from '../../components/TransactionHistory/TransactionHistorySearchBar';
import * as transactionHelpers from '../../components/TransactionHistory/helpers';
import { useTransactionHistoryChainFilterStore } from '../../components/TransactionHistory/useTransactionHistoryChainFilterStore';
import {
  DepositStatus,
  LifiMergedTransaction,
  MergedTransaction,
  WithdrawalStatus,
} from '../../state/app/state';
import {
  createBridgeTestWrapper,
  createConnectedWagmiConfig,
} from '../../test-utils/bridge-test-wrapper';
import {
  createMockLifiBatchedTransaction,
  createMockLifiPartialTransaction,
  createMockLifiTransaction,
} from '../../test-utils/lifi';
import type { Transaction } from '../../types/Transactions';
import type { EvmAddress, SolanaAddress } from '../../util/AddressUtils';
import { getLifiRouteHistorySteps, getLifiTransactionSnapshot } from '../../util/LifiRouteUtils';
import {
  getPendingLifiRouteBatchIds,
  rejectLifiRouteBatchId,
  resolveLifiRouteBatchId,
} from '../../util/LifiTransactionStatus';
import { defaultWalletContextValue } from '../../wallet/WalletContext';
import { AssetType } from '../arbTokenBridge.types';
import {
  prepareLifiTransactionForStorage,
  useLifiMergedTransactionCacheStore,
} from '../useLifiMergedTransactionCacheStore';
import {
  getDedupedTransactionsForPagination,
  mergeTransactions,
  useTransactionHistory,
} from '../useTransactionHistory';

const wallets = {
  WALLET_MULTIPLE_TX: '0x1798440327d78ebb19db0c8999e2368eaed8f413',
  WALLET_SINGLE_TX: '0x6d051646D4A9df8679E9AD3429e70415f75f6499',
  WALLET_EMPTY: '0xa5801D65537dF15e90D284E5E917AE84e3F3201c',
} as const;

const MERGE_TEST_ADDRESS = '0x1111111111111111111111111111111111111111';
const batchId32Bytes = '0x5f4e4b452a390f349b7fc1f7b9b1666da36199b342de010996606ac8cea5ace1';
const secondBatchId = '0x3ed2270c44494ccfa9c60daf655e7879d71c83a594c523ee17f80a659aa0d281';
const resolvedBatchTxHash = '0xa0231341aef0576cd9467d1506011d1dd041167762db0d2b1657678e3c0c5255';
const secondResolvedBatchTxHash =
  '0x9c25709d07f1cc9d852ce00ad0c5fcd1264690575ca104ded691cbc2f3bf6ee2';
const acceptedSourceTxHash = '0x7aca61daf6b90259aa8e40a57cba32a234650fa681691c53a0de09187226694c';

const getCallsStatusMock = vi.hoisted(() => vi.fn());
const depositHistory = vi.hoisted(() => ({
  deposits: [] as Transaction[],
  failingTxIds: new Set<string>(),
  transformedTxIds: [] as string[],
}));

vi.mock('@lifi/sdk', async (importActual) => ({
  ...(await importActual<typeof import('@lifi/sdk')>()),
  getStatus: vi.fn(),
}));

const mergeTestBaseTx = {
  asset: 'ETH',
  assetType: AssetType.ETH,
  blockNum: null,
  resolvedAt: null,
  uniqueId: null as BigNumber | null,
  value: '1',
  tokenAddress: null,
  parentChainId: 1,
  childChainId: 42161,
  sourceChainId: 1,
  destinationChainId: 42161,
  sender: MERGE_TEST_ADDRESS,
  destination: MERGE_TEST_ADDRESS,
};

const lifiTestBaseTx: LifiMergedTransaction = {
  ...mergeTestBaseTx,
  txId: '0xlifi',
  createdAt: 1_700_000_000_000,
  direction: 'deposit',
  status: WithdrawalStatus.UNCONFIRMED,
  destinationStatus: WithdrawalStatus.UNCONFIRMED,
  isWithdrawal: false,
  isLifi: true,
  tokenAddress: '0x0000000000000000000000000000000000000000',
  depositStatus: DepositStatus.LIFI_DEFAULT_STATE,
  toolsDetails: [{ key: 'across', name: 'Across', logoURI: '' }],
  durationMs: 0,
  fromAmount: {
    amount: '1',
    amountUSD: '1',
    token: {
      address: '0x0000000000000000000000000000000000000000',
      decimals: 18,
      logoURI: '',
      symbol: 'ETH',
    },
  },
  toAmount: {
    amount: '1',
    amountUSD: '1',
    token: {
      address: '0x0000000000000000000000000000000000000000',
      decimals: 18,
      logoURI: '',
      symbol: 'ETH',
    },
  },
  destinationTxId: null,
};

const unknownLifiDestinationAmount: LifiMergedTransaction['toAmount'] = {
  amount: '0',
  amountUSD: '0',
  token: {
    address: '0x0000000000000000000000000000000000000000',
    decimals: 0,
    logoURI: '',
    symbol: 'Unknown',
  },
};

/**
 * Creates a test case configuration for transaction history testing.
 * @param config - Test case configuration
 * @param config.key - The wallet key from the wallets object to use for testing
 * @param config.enabled - Whether the transaction history feature is enabled
 * @param config.expectedPagesTxCounts - Array of expected transaction counts for each paginated batch
 * @returns Test case object with the provided configuration
 */
const createTestCase = ({
  key,
  enabled,
  expectedPagesTxCounts,
}: {
  key: keyof typeof wallets;
  enabled: boolean;
  expectedPagesTxCounts: number[];
}) => ({ key, enabled, expectedPagesTxCounts });

function createWalletWrapper(
  address: EvmAddress,
  {
    enabled = true,
    config,
    history = [],
  }: { enabled?: boolean; config?: Config; history?: LifiMergedTransaction[] } = {},
) {
  return createBridgeTestWrapper({
    query: {
      sourceChain: 1,
      destinationChain: 42161,
      disabledFeatures: enabled ? '' : 'tx-history',
    },
    wallets: {
      ...defaultWalletContextValue,
      evm: {
        ...defaultWalletContextValue.evm,
        isConnected: true,
        account: { ecosystem: 'evm', address, chainId: 1, status: 'connected' },
      },
    },
    wagmiConfig: config,
    cacheEntries: [[[address, 'useLifiTransactionHistory'], history]],
  });
}

vi.mock('../../token-bridge-sdk/utils', async (actual) => ({
  ...(await actual<typeof import('../../token-bridge-sdk/utils')>()),
  getProviderForChainId: (chainId: number) => ({
    getNetwork: async () => ({ chainId }),
    getBlockNumber: async () => 0,
    getTransactionCount: async () => 0,
  }),
}));

vi.mock('../../util/deposits/fetchDeposits', () => ({
  fetchDeposits: async ({
    parentChainId,
    l2Provider,
  }: {
    parentChainId: number;
    l2Provider: { getNetwork: () => Promise<{ chainId: number }> };
  }) => {
    const { chainId } = await l2Provider.getNetwork();
    return depositHistory.deposits.filter(
      (tx) => tx.parentChainId === parentChainId && tx.childChainId === chainId,
    );
  },
}));
vi.mock('../../util/deposits/helpers', async (importActual) => ({
  ...(await importActual<typeof import('../../util/deposits/helpers')>()),
  updateAdditionalDepositData: async (tx: Transaction) => {
    depositHistory.transformedTxIds.push(tx.txID);
    // an RPC round trip, so a page fetch and a retry can overlap
    await new Promise((resolve) => setTimeout(resolve, 20));
    if (depositHistory.failingTxIds.has(tx.txID)) {
      throw new Error('RPC unavailable');
    }
    return tx;
  },
}));
vi.mock('../../util/withdrawals/fetchWithdrawals', () => ({ fetchWithdrawals: async () => [] }));

vi.mock('@wagmi/core', async (importActual) => ({
  ...(await importActual()),
  getCallsStatus: getCallsStatusMock,
}));

function createDepositTestTransaction(index: number): Transaction {
  return {
    type: 'deposit-l1',
    status: 'success',
    direction: 'deposit',
    source: 'event_logs',
    value: '1',
    assetName: 'ETH',
    assetType: AssetType.ETH,
    sender: MERGE_TEST_ADDRESS,
    destination: MERGE_TEST_ADDRESS,
    txID: `0x${String(index).padStart(64, '0')}`,
    timestampCreated: String(Date.now() - index * 60_000),
    l1NetworkID: '1',
    l2NetworkID: '42161',
    parentChainId: 1,
    childChainId: 42161,
    parentToChildMsgData: {
      status: ParentToChildMessageStatus.REDEEMED,
      retryableCreationTxID: `0x${String(index).padStart(64, '0')}`,
      fetchingUpdate: false,
    },
  };
}

function createBatchedLifiTestTransaction(routeId: string): LifiMergedTransaction {
  return {
    ...lifiTestBaseTx,
    txId: routeId,
    showInHistory: false,
    lifiRoute: {
      id: routeId,
      steps: [
        {
          execution: {
            process: [
              {
                type: 'CROSS_CHAIN',
                status: 'PENDING',
                txHash: batchId32Bytes,
                txType: 'batched',
              },
            ],
          },
        },
      ],
    } as unknown as LifiMergedTransaction['lifiRoute'],
  };
}

function createMixedLifiTestTransaction(routeId: string): LifiMergedTransaction {
  const transaction = createBatchedLifiTestTransaction(routeId);
  return {
    ...transaction,
    txId: acceptedSourceTxHash,
    showInHistory: true,
    lifiRoute: {
      ...transaction.lifiRoute,
      steps: [
        {
          execution: {
            status: 'DONE',
            process: [{ type: 'CROSS_CHAIN', status: 'DONE', txHash: acceptedSourceTxHash }],
          },
        },
        ...(transaction.lifiRoute?.steps ?? []),
      ],
    } as NonNullable<LifiMergedTransaction['lifiRoute']>,
  };
}

describe.sequential('useTransactionHistory', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify({ data: url.includes('/cctp/') ? { pending: [], completed: [] } : [] }),
          ),
      ),
    );
    useLifiMergedTransactionCacheStore.setState({ transactions: {} });
  });

  it.each([MERGE_TEST_ADDRESS, '0x9481eF9e2CA814fc94676dEa3E8c3097B06b3a33'] as const)(
    'keeps newer SDK progress during status polling for %s',
    async (address) => {
      const transaction = {
        ...lifiTestBaseTx,
        txId: acceptedSourceTxHash,
        sender: address,
        destination: address,
      };
      useLifiMergedTransactionCacheStore.setState({
        transactions: { [address.toLowerCase()]: [transaction] },
      });
      let releaseStatus = () => {};
      const statusResponse = new Promise<void>((resolve) => {
        releaseStatus = resolve;
      });
      vi.spyOn(transactionHelpers, 'getUpdatedLifiTransfer').mockImplementation(async (tx) => {
        await statusResponse;
        return tx;
      });
      const { result } = renderHook(() => useTransactionHistory(address), {
        wrapper: createWalletWrapper(address),
      });

      const pendingUpdate = result.current.updatePendingTransaction(transaction);
      const completedTransaction = {
        ...transaction,
        status: WithdrawalStatus.CONFIRMED,
        destinationStatus: WithdrawalStatus.CONFIRMED,
      };
      await act(async () => {
        useLifiMergedTransactionCacheStore.getState().updateTransaction(completedTransaction);
        releaseStatus();
        await pendingUpdate;
      });

      expect(
        useLifiMergedTransactionCacheStore.getState().transactions[address.toLowerCase()],
      ).toEqual([completedTransaction]);
    },
  );

  it('retries failed pages on resume and keeps the loaded and newly loaded transactions', async () => {
    depositHistory.deposits = Array.from({ length: 10 }, (_, index) =>
      createDepositTestTransaction(index + 1),
    );
    depositHistory.deposits.slice(3, 9).forEach((tx) => depositHistory.failingTxIds.add(tx.txID));

    try {
      const { result } = renderHook(
        () => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }),
        { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS) },
      );

      await waitFor(() => expect(result.current.failedTxs).toHaveLength(6));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.transactions).toHaveLength(3);
      expect(result.current.completed).toBe(false);

      depositHistory.failingTxIds.clear();
      act(() => result.current.resume());

      await waitFor(() => {
        expect(result.current.failedTxs).toHaveLength(0);
        expect(result.current.transactions).toHaveLength(10);
      });
      expect(result.current.transactions.map((tx) => tx.txId).sort()).toEqual(
        depositHistory.deposits.map((tx) => tx.txID).sort(),
      );
      expect(result.current.completed).toBe(true);
    } finally {
      depositHistory.deposits = [];
      depositHistory.failingTxIds.clear();
    }
  });

  it('fetches the new page once when resuming during an outage, then retries at the end of the list', async () => {
    depositHistory.deposits = Array.from({ length: 10 }, (_, index) =>
      createDepositTestTransaction(index + 1),
    );
    depositHistory.deposits.slice(3).forEach((tx) => depositHistory.failingTxIds.add(tx.txID));

    try {
      const { result } = renderHook(
        () => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }),
        { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS) },
      );

      await waitFor(() => expect(result.current.failedTxs).toHaveLength(6));
      await waitFor(() => expect(result.current.loading).toBe(false));

      depositHistory.transformedTxIds = [];
      act(() => result.current.resume());

      await waitFor(() => expect(result.current.failedTxs).toHaveLength(7));
      await waitFor(() => {
        const timesTransformed = (txId: string) =>
          depositHistory.transformedTxIds.filter((id) => id === txId).length;
        expect(timesTransformed(depositHistory.deposits[9]!.txID)).toBe(1);
        depositHistory.deposits
          .slice(3, 9)
          .forEach((tx) => expect(timesTransformed(tx.txID)).toBe(1));
      });
      expect(result.current.transactions).toHaveLength(3);
      await waitFor(() => expect(result.current.completed).toBe(true));

      depositHistory.failingTxIds.clear();
      act(() => result.current.retryFailedTxs());

      await waitFor(() => {
        expect(result.current.failedTxs).toHaveLength(0);
        expect(result.current.transactions).toHaveLength(10);
      });
    } finally {
      depositHistory.deposits = [];
      depositHistory.failingTxIds.clear();
      depositHistory.transformedTxIds = [];
    }
  });

  it('keeps the status update callback across renders', async () => {
    const { result, rerender } = renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS),
    });
    await waitFor(() => expect(result.current.loading).toBe(false));
    const { updatePendingTransaction } = result.current;

    rerender();

    expect(result.current.updatePendingTransaction).toBe(updatePendingTransaction);
  });

  it('keeps a LiFi transfer completed when the history mounts again', async () => {
    const pending = { ...lifiTestBaseTx, txId: acceptedSourceTxHash, createdAt: Date.now() };
    const completed = {
      ...pending,
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.CONFIRMED,
    };
    useLifiMergedTransactionCacheStore.getState().addTransaction(pending);
    vi.spyOn(transactionHelpers, 'getUpdatedLifiTransfer').mockResolvedValue(completed);
    const wrapper = createWalletWrapper(MERGE_TEST_ADDRESS);
    const renderHistory = () =>
      renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
        wrapper,
      });

    const { result, unmount } = renderHistory();
    await waitFor(() => expect(result.current.transactions).toHaveLength(1));
    await act(async () => {
      await result.current.updatePendingTransaction(pending);
    });
    expect(result.current.transactions.map(transactionHelpers.isTxCompleted)).toEqual([true]);
    unmount();

    // Leaving the history tab and coming back resets its pages from the SWR cache
    const { result: remounted } = renderHistory();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(remounted.current.transactions.map(transactionHelpers.isTxCompleted)).toEqual([true]);
  });

  it('shows the rejected destination batch instead of an older pending history page', () => {
    const pending = createMockLifiBatchedTransaction();
    if (!pending.lifiRoute) throw new Error('Expected a saved route');
    const rejected = {
      ...pending,
      lifiRoute: rejectLifiRouteBatchId({
        route: pending.lifiRoute,
        batchId: `0x${'3'.repeat(64)}`,
      }),
    };
    const [displayed] = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      newTransactions: [rejected],
      fetchedTransactions: [[pending]],
    });
    if (!displayed) throw new Error('Expected the accepted source transaction in history');
    expect(transactionHelpers.isTxFailed(displayed)).toBe(true);
    expect(displayed).toMatchObject({ lifiRoute: rejected.lifiRoute });
  });

  it('preserves a rejected destination batch after a stale poll and reload', async () => {
    const pending = createMockLifiBatchedTransaction();
    if (!pending.lifiRoute) throw new Error('Expected a saved route');
    const rejected = {
      ...pending,
      lifiRoute: rejectLifiRouteBatchId({
        route: pending.lifiRoute,
        batchId: `0x${'3'.repeat(64)}`,
      }),
    };
    useLifiMergedTransactionCacheStore.getState().addTransaction(rejected);
    vi.mocked(lifiSdk.getStatus).mockResolvedValue({
      status: 'PENDING',
      substatus: 'WAIT_DESTINATION_TRANSACTION',
      tool: 'relay',
      sending: {
        txHash: pending.txId,
        chainId: pending.sourceChainId,
        txLink: `https://arbiscan.io/tx/${pending.txId}`,
      },
      receiving: { chainId: pending.destinationChainId },
    });
    const { result, unmount } = renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS),
    });

    await act(async () => {
      await result.current.updatePendingTransaction(pending);
    });
    unmount();
    const persisted = localStorage.getItem('lifi-merged-transaction-cache');
    if (!persisted) throw new Error('Expected persisted transaction history');
    useLifiMergedTransactionCacheStore.setState({ transactions: {} });
    localStorage.setItem('lifi-merged-transaction-cache', persisted);
    await useLifiMergedTransactionCacheStore.persist.rehydrate();

    const [reloaded] =
      useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
    if (!reloaded) throw new Error('Expected the source transaction to survive reload');
    expect(transactionHelpers.isTxFailed(reloaded)).toBe(true);
    expect(reloaded.lifiRoute).toEqual(rejected.lifiRoute);
    expect(transactionHelpers.isTxPending(reloaded)).toBe(false);
  });

  it('polls wallet batches only from the history fetcher', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockImplementation(() => new Promise(() => {}));
    const transaction = createBatchedLifiTestTransaction('single-poller');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(
      () => {
        useTransactionHistory(MERGE_TEST_ADDRESS);
        useTransactionHistory(MERGE_TEST_ADDRESS);
      },
      { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }) },
    );

    await act(async () => {});
    expect(getCallsStatusMock).not.toHaveBeenCalled();

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
    });
    await waitFor(() => expect(getCallsStatusMock).toHaveBeenCalled());
  });

  it('reconciles hidden wallet batches stored under a legacy lowercase address key', async () => {
    const address = '0x9481eF9e2CA814fc94676dEa3E8c3097B06b3a33';
    const cacheKey = address.toLowerCase();
    const config = createConnectedWagmiConfig(address);
    getCallsStatusMock.mockResolvedValue({
      chainId: 1,
      receipts: [{ transactionHash: resolvedBatchTxHash }],
      status: 'success',
    });
    useLifiMergedTransactionCacheStore.setState({ transactions: { [cacheKey]: [] } });
    useLifiMergedTransactionCacheStore.getState().addTransaction({
      ...createBatchedLifiTestTransaction('legacy-address-batch'),
      sender: address,
      destination: address,
    });

    const { unmount } = renderHook(() => useTransactionHistory(address, { runFetcher: true }), {
      wrapper: createWalletWrapper(address, { config }),
    });
    await waitFor(() => {
      const [transaction] =
        useLifiMergedTransactionCacheStore.getState().transactions[cacheKey] ?? [];
      expect(transaction?.txId).toBe(resolvedBatchTxHash);
      expect(transaction?.showInHistory).toBe(true);
    });
    expect(getCallsStatusMock).toHaveBeenCalled();
    unmount();
  });

  it('replaces a cached batch id with the final route transaction hash', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockResolvedValue({
      chainId: 1,
      receipts: [{ transactionHash: resolvedBatchTxHash }],
      status: 'success',
    });
    const transaction = createBatchedLifiTestTransaction('batch-route');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
    });

    await waitFor(() => {
      const [updatedTransaction] =
        useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
      expect(updatedTransaction?.txId).toBe(resolvedBatchTxHash);
      expect(updatedTransaction?.lifiRoute?.steps[0]?.execution?.process[0]).toMatchObject({
        txHash: resolvedBatchTxHash,
        txLink: `https://etherscan.io/tx/${resolvedBatchTxHash}`,
      });
    });
  });

  it.each([
    { status: 'failure', receiptStatus: 'success' },
    { status: 'success', receiptStatus: 'reverted' },
  ])(
    'fails a destination batch with unsuccessful receipts: %s',
    async ({ status, receiptStatus }) => {
      const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
      getCallsStatusMock.mockResolvedValue({
        status,
        chainId: 1,
        receipts: [{ transactionHash: resolvedBatchTxHash, status: receiptStatus }],
      });
      const transaction = createMixedLifiTestTransaction('failed-receipt');
      useLifiMergedTransactionCacheStore.setState({
        transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
      });
      renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
        wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
      });
      await waitFor(() => {
        const updated =
          useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS]?.[0];
        expect(updated?.txId).toBe(acceptedSourceTxHash);
        expect(updated?.lifiRoute?.steps[1]?.execution?.status).toBe('FAILED');
      });
    },
  );

  it('keeps an accepted route transaction when a later wallet batch is rejected', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockRejectedValue(new Error('bundle id is unknown'));
    const transaction = createMixedLifiTestTransaction('mixed-rejected-batch-route');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
    });

    await waitFor(() => {
      const [updatedTransaction] =
        useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
      expect(updatedTransaction?.txId).toBe(acceptedSourceTxHash);
      expect(updatedTransaction?.lifiRoute?.steps[1]?.execution).toMatchObject({
        status: 'FAILED',
        process: [expect.objectContaining({ status: 'FAILED' })],
      });
      expect(updatedTransaction?.lifiRoute?.steps[1]?.execution?.process[0]).not.toHaveProperty(
        'txHash',
      );
    });
  });

  it('keeps the first accepted transaction as route identity when a later batch resolves', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockResolvedValue({
      chainId: 1,
      receipts: [{ transactionHash: resolvedBatchTxHash }],
      status: 'success',
    });
    const transaction = createMixedLifiTestTransaction('mixed-resolved-batch-route');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
    });

    await waitFor(() => {
      const [updatedTransaction] =
        useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
      expect(updatedTransaction?.txId).toBe(acceptedSourceTxHash);
      expect(updatedTransaction?.lifiRoute?.steps[1]?.execution?.process[0]?.txHash).toBe(
        resolvedBatchTxHash,
      );
    });
  });

  it('resolves every batch id stored on one route', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockImplementation((_config, { id }: { id: string }) =>
      Promise.resolve({
        chainId: 1,
        receipts: [
          {
            transactionHash:
              id === batchId32Bytes ? resolvedBatchTxHash : secondResolvedBatchTxHash,
          },
        ],
        status: 'success',
      }),
    );
    const transaction = createBatchedLifiTestTransaction('two-batch-route');
    transaction.lifiRoute?.steps[0]?.execution?.process.push({
      type: 'SWAP',
      status: 'PENDING',
      txHash: secondBatchId,
      txType: 'batched',
      startedAt: 1,
    });
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }),
    });

    await waitFor(() => {
      const [updatedTransaction] =
        useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
      expect(updatedTransaction?.txId).toBe(resolvedBatchTxHash);
      expect(updatedTransaction?.lifiRoute?.steps[0]?.execution?.process).toEqual([
        expect.objectContaining({ txHash: resolvedBatchTxHash }),
        expect.objectContaining({ txHash: secondResolvedBatchTxHash }),
      ]);
    });
  });

  it('keeps a wallet batch hidden until its receipt transaction hash is available', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    let batchHasReceipt = false;
    getCallsStatusMock.mockImplementation(() => {
      if (batchHasReceipt) {
        return Promise.resolve({
          chainId: 1,
          receipts: [{ transactionHash: resolvedBatchTxHash }],
          status: 'success',
        });
      }
      return Promise.resolve({ receipts: [], status: 'pending' });
    });
    const transaction = createBatchedLifiTestTransaction('mined-hidden-batch');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    const { result } = renderHook(
      () => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }),
      { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }) },
    );

    await waitFor(() => expect(getCallsStatusMock).toHaveBeenCalled());
    expect(useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS]).toEqual([
      transaction,
    ]);
    expect(result.current.transactions).not.toContainEqual(transaction);

    batchHasReceipt = true;
    await waitFor(
      () => {
        const [promotedTransaction] =
          useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS] ?? [];
        expect(promotedTransaction?.txId).toBe(resolvedBatchTxHash);
        expect(promotedTransaction?.showInHistory).toBe(true);
        expect(promotedTransaction?.lifiRoute?.steps[0]?.execution?.process[0]).toMatchObject({
          txHash: resolvedBatchTxHash,
          txLink: `https://etherscan.io/tx/${resolvedBatchTxHash}`,
        });
        expect(result.current.transactions).toEqual(
          expect.arrayContaining([expect.objectContaining({ txId: resolvedBatchTxHash })]),
        );
      },
      { timeout: 3_000 },
    );
  });

  it.each([
    ['removes a hidden route after rejection', 'bundle id is unknown', false],
    ['keeps a hidden route after a transient error', 'request timed out', true],
  ])('%s', async (_name, errorMessage, shouldKeepRoute) => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    getCallsStatusMock.mockRejectedValue(new Error(errorMessage));
    const transaction = createBatchedLifiTestTransaction('hidden-batch');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    const { result } = renderHook(
      () => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }),
      { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }) },
    );

    await waitFor(() => {
      expect(getCallsStatusMock).toHaveBeenCalled();
      expect(
        useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS],
      ).toEqual(shouldKeepRoute ? [transaction] : []);
    });
    expect(result.current.transactions).not.toContainEqual(transaction);
  });

  it('keeps a wallet batch hidden while pending and removes it after rejection', async () => {
    const wagmiConfig = createConnectedWagmiConfig(MERGE_TEST_ADDRESS);
    let batchWasRejected = false;
    getCallsStatusMock.mockImplementation(() => {
      if (batchWasRejected) {
        return Promise.reject(new Error('bundle id is unknown'));
      }
      return Promise.resolve({ receipts: [], status: 'pending' });
    });
    const transaction = createBatchedLifiTestTransaction('pending-then-rejected-batch');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    const { result } = renderHook(
      () => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }),
      { wrapper: createWalletWrapper(MERGE_TEST_ADDRESS, { config: wagmiConfig }) },
    );

    await waitFor(() => expect(getCallsStatusMock).toHaveBeenCalled());
    expect(useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS]).toEqual([
      transaction,
    ]);
    expect(result.current.transactions).not.toContainEqual(transaction);

    batchWasRejected = true;
    await waitFor(
      () => {
        expect(
          useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS],
        ).toEqual([]);
      },
      { timeout: 3_000 },
    );
    expect(result.current.transactions).not.toContainEqual(transaction);
  });

  it('does not reconcile a cached batch while viewing a different wallet', async () => {
    const connectedAddress = wallets.WALLET_EMPTY;
    const transaction = createBatchedLifiTestTransaction('another-wallet-batch-route');
    useLifiMergedTransactionCacheStore.setState({
      transactions: { [MERGE_TEST_ADDRESS]: [transaction] },
    });

    renderHook(() => useTransactionHistory(MERGE_TEST_ADDRESS, { runFetcher: true }), {
      wrapper: createWalletWrapper(connectedAddress, {
        config: createConnectedWagmiConfig(connectedAddress),
      }),
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(getCallsStatusMock).not.toHaveBeenCalled();
    expect(useLifiMergedTransactionCacheStore.getState().transactions[MERGE_TEST_ADDRESS]).toEqual([
      transaction,
    ]);
  });

  it.each([
    createTestCase({
      key: 'WALLET_MULTIPLE_TX',
      enabled: false,
      expectedPagesTxCounts: [0],
    }),
    // skipping it for now because it is not working as expected even going to the UI manually
    // createTestCase({
    //   key: 'WALLET_SINGLE_TX',
    //   enabled: true,
    //   expectedPagesTxCounts: [1]
    // }),
    createTestCase({
      key: 'WALLET_SINGLE_TX',
      enabled: false,
      expectedPagesTxCounts: [0],
    }),
  ])(
    'fetches history for key:$key enabled:$enabled expectedPagesTxCounts:$expectedPagesTxCounts',
    async ({ key, enabled, expectedPagesTxCounts }) => {
      const address = wallets[key];

      if (!address) {
        throw new Error(`Wallet ${key} not found. Make sure it's added to the list of wallets.`);
      }

      const history = Array.from(
        { length: key === 'WALLET_MULTIPLE_TX' ? 5 : key === 'WALLET_SINGLE_TX' ? 1 : 0 },
        (_, index) =>
          createMockLifiTransaction({
            sender: address,
            destination: address,
            txId: `0x${String(index + 1).padStart(64, '0')}`,
            createdAt: Date.now() - (31 + index) * 24 * 60 * 60 * 1000,
          }),
      );
      const { result } = renderHook(() => useTransactionHistory(address, { runFetcher: true }), {
        wrapper: createWalletWrapper(address, { enabled, history }),
      });

      // fetch each batch
      for (let page = 0; page < expectedPagesTxCounts.length; page++) {
        // initial fetch starts immediately
        if (page > 0) {
          act(() => {
            result.current.resume();
          });
        }

        // eslint-disable-next-line no-await-in-loop
        await waitFor(
          () => {
            // fetching finished
            expect(result.current.loading).toBe(false);
          },
          { timeout: 3_000 },
        );

        // total results so far
        expect(result.current.transactions).toHaveLength(Number(expectedPagesTxCounts[page]));
      }

      // finally, no more transactions left to be fetched
      expect(result.current.completed).toBe(true);
    },
  );
});

describe('mergeTransactions', () => {
  it('dedupes a pending session tx once the same tx appears in fetched history', () => {
    const pendingTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_200,
      txId: '0xabc',
      direction: 'deposit',
      status: 'success',
      isWithdrawal: false,
      depositStatus: DepositStatus.L1_PENDING,
    };

    const fetchedTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_100,
      txId: '0xabc',
      direction: 'deposit',
      status: 'success',
      isWithdrawal: false,
      depositStatus: DepositStatus.L2_SUCCESS,
    };

    const transactions = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      newTransactions: [pendingTx],
      fetchedTransactions: [[fetchedTx]],
    });

    expect(transactions).toEqual([fetchedTx]);
  });

  it('keeps batched fetched withdrawals with the same tx id but different unique ids', () => {
    const firstFetchedTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_300,
      txId: '0xbatched',
      direction: 'withdraw',
      status: WithdrawalStatus.UNCONFIRMED,
      isWithdrawal: true,
      uniqueId: BigNumber.from(1),
    };

    const secondFetchedTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_200,
      txId: '0xbatched',
      direction: 'withdraw',
      status: WithdrawalStatus.UNCONFIRMED,
      isWithdrawal: true,
      uniqueId: BigNumber.from(2),
    };

    const pendingTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_400,
      txId: '0xbatched',
      direction: 'withdraw',
      status: WithdrawalStatus.UNCONFIRMED,
      isWithdrawal: true,
      uniqueId: null,
    };

    const transactions = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      newTransactions: [pendingTx],
      fetchedTransactions: [[firstFetchedTx, secondFetchedTx]],
    });

    expect(transactions).toEqual([firstFetchedTx, secondFetchedTx]);
  });

  it('keeps distinct transactions and sorts them, newest first', () => {
    const olderTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_000,
      txId: '0xolder',
      direction: 'withdraw',
      status: WithdrawalStatus.UNCONFIRMED,
      isWithdrawal: true,
    };

    const newerTx: MergedTransaction = {
      ...mergeTestBaseTx,
      createdAt: 1_700_000_000_500,
      txId: '0xnewer',
      direction: 'withdraw',
      status: WithdrawalStatus.UNCONFIRMED,
      isWithdrawal: true,
    };

    const transactions = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      newTransactions: [olderTx],
      fetchedTransactions: [[newerTx]],
    });

    expect(transactions).toEqual([newerTx, olderTx]);
  });

  it('dedupes fetched LiFi rows and keeps cached destination token metadata over pending API unknown metadata', () => {
    const cachedLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-duplicate',
      durationMs: 12_000,
      parentChainId: 42161,
      childChainId: 1,
      toolsDetails: [{ key: 'glacis', name: 'Glacis', logoURI: 'https://example.com/glacis.png' }],
      fromAmount: {
        ...lifiTestBaseTx.fromAmount!,
        token: {
          ...lifiTestBaseTx.fromAmount!.token,
          logoURI: 'https://example.com/source-token.png',
        },
      },
      toAmount: {
        amount: '99',
        amountUSD: '9',
        token: {
          address: '0x2222222222222222222222222222222222222222',
          decimals: 18,
          logoURI: 'https://example.com/token.png',
          symbol: 'APE',
        },
      },
    };
    const pendingApiLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-duplicate',
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      durationMs: 0,
      toolsDetails: [{ key: 'glacis', name: 'glacis', logoURI: '' }],
      fromAmount: {
        ...lifiTestBaseTx.fromAmount!,
        amount: '2',
        amountUSD: '2',
        token: {
          ...lifiTestBaseTx.fromAmount!.token,
          logoURI: '',
        },
      },
      toAmount: unknownLifiDestinationAmount,
    };

    const transactions = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      fetchedTransactions: [[cachedLifiTx, pendingApiLifiTx]],
    });

    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      txId: '0xlifi-duplicate',
      parentChainId: 1,
      childChainId: 42161,
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      durationMs: 0,
      toolsDetails: [
        {
          ...pendingApiLifiTx.toolsDetails?.[0],
          logoURI: cachedLifiTx.toolsDetails?.[0]?.logoURI,
        },
      ],
      fromAmount: {
        ...pendingApiLifiTx.fromAmount,
        token: cachedLifiTx.fromAmount!.token,
      },
      toAmount: cachedLifiTx.toAmount,
    });
  });

  it('falls back to the cached LiFi duration when the API duration is invalid', () => {
    const cachedLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-invalid-duration',
      durationMs: 12_000,
    };
    const apiLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-invalid-duration',
      durationMs: Number.NaN,
    };

    const transactions = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      fetchedTransactions: [[cachedLifiTx, apiLifiTx]],
    });

    expect(transactions[0]).toMatchObject({ durationMs: 12_000 });
  });
});

describe('getDedupedTransactionsForPagination', () => {
  it('refreshes API-only output without turning a received amount into a quote', () => {
    const tx = prepareLifiTransactionForStorage(createMockLifiPartialTransaction());
    const receivedAmount = tx.lifiRouteSteps?.at(-1)?.displaySteps.at(-1)?.toAmount;
    if (!receivedAmount) throw new Error('Missing fixture received output');
    tx.lifiRouteSteps = undefined;
    tx.toAmount = undefined;
    tx.receivedAmount = receivedAmount;
    const corrected = { ...receivedAmount, amount: '8103481105' };

    const [merged] = getDedupedTransactionsForPagination({
      cachedLifiTransactions: [tx],
      fetchedTransactions: [{ ...tx, receivedAmount: corrected }],
      cachedDeposits: [],
    });

    expect(merged).toMatchObject({ toAmount: undefined, receivedAmount: corrected });
    if (!merged || !('isLifi' in merged) || !merged.isLifi) {
      throw new Error('Expected LiFi transaction');
    }
    expect(getLifiTransactionSnapshot(merged)?.toAmount).toEqual(corrected);
  });

  it.each([false, true])(
    'preserves the original quote when received history refreshes, compact=%s',
    (compact) => {
      const route = createMockLifiPartialTransaction();
      const cached = compact ? prepareLifiTransactionForStorage(route) : route;
      const receivedAmount = getLifiRouteHistorySteps(route.lifiRoute)[0]?.displaySteps.at(
        -1,
      )?.toAmount;
      const [merged] = getDedupedTransactionsForPagination({
        cachedLifiTransactions: [cached],
        fetchedTransactions: [
          {
            ...prepareLifiTransactionForStorage(route),
            lifiRouteSteps: undefined,
            toAmount: undefined,
            receivedAmount,
          },
        ],
        cachedDeposits: [],
      });
      expect(merged).toMatchObject({
        toAmount: { amount: '8126613689', token: { symbol: 'USDG' } },
        receivedAmount,
      });
    },
  );

  it.each([false, true])(
    'refreshes an older compact record, API quote available=%s',
    (hasQuote) => {
      const tx = prepareLifiTransactionForStorage(createMockLifiPartialTransaction());
      const quotedAmount = tx.toAmount;
      if (!quotedAmount) throw new Error('Missing fixture quote');
      const receivedAmount = tx.lifiRouteSteps?.at(-1)?.displaySteps.at(-1)?.toAmount;
      tx.toAmount = { ...quotedAmount, amount: '16206962210' };
      const [merged] = getDedupedTransactionsForPagination({
        cachedLifiTransactions: [tx],
        fetchedTransactions: [
          {
            ...tx,
            lifiRouteSteps: undefined,
            toAmount: hasQuote ? quotedAmount : undefined,
            receivedAmount,
          },
        ],
        cachedDeposits: [],
      });
      expect(merged).toMatchObject({
        toAmount: hasQuote ? quotedAmount : tx.toAmount,
        receivedAmount,
      });
    },
  );

  it.each([undefined, 'FAILED', 'PENDING', 'DONE'] as const)(
    'keeps the final quote regardless of destination step status=%s',
    (swapStatus) => {
      const sourceToken = {
        address: '0x0000000000000000000000000000000000000000',
        decimals: 18,
        logoURI: '',
        symbol: 'ETH',
        chainId: 1,
        name: 'Ether',
        priceUSD: '2000',
      };
      const intermediateToken = { ...sourceToken, chainId: 42161 };
      const finalToken = {
        ...intermediateToken,
        address: '0x2222222222222222222222222222222222222222',
        decimals: 6,
        symbol: 'USDC',
        name: 'USD Coin',
        logoURI: 'https://example.com/usdc.png',
        priceUSD: '1',
      };
      const step: RouteExtended['steps'][number] = {
        id: 'bridge',
        type: 'lifi',
        tool: 'across',
        toolDetails: { key: 'across', name: 'Across', logoURI: '' },
        includedSteps: [],
        action: {
          fromChainId: 1,
          fromAmount: '1000000000000000000',
          fromToken: sourceToken,
          toChainId: 42161,
          toToken: intermediateToken,
        },
        estimate: {
          tool: 'across',
          fromAmount: '1000000000000000000',
          toAmount: '990000000000000000',
          toAmountMin: '980000000000000000',
          approvalAddress: sourceToken.address,
          executionDuration: 60,
        },
        execution: { status: 'DONE', process: [], startedAt: 1_700_000_000_000 },
      };
      const lifiRoute: RouteExtended = {
        id: 'multistep-route',
        insurance: { state: 'NOT_INSURABLE', feeAmountUsd: '0' },
        fromChainId: 1,
        fromAmount: step.action.fromAmount,
        fromAmountUSD: '2000',
        fromToken: sourceToken,
        toChainId: 42161,
        toAmount: '1900000000',
        toAmountMin: '1800000000',
        toAmountUSD: '1900',
        toToken: finalToken,
        steps: [
          step,
          {
            ...step,
            id: 'swap',
            action: {
              ...step.action,
              fromChainId: 42161,
              fromToken: intermediateToken,
              toToken: finalToken,
            },
            estimate: { ...step.estimate, toAmount: '1900000000', toAmountUSD: '1900' },
            execution: swapStatus
              ? {
                  status: swapStatus,
                  process: [],
                  startedAt: 1_700_000_060_000,
                  toAmount: swapStatus === 'DONE' ? '1890000000' : '990000000000000000',
                  toToken:
                    swapStatus === 'DONE'
                      ? { ...finalToken, symbol: 'EXEC', name: 'Execution token', logoURI: '' }
                      : intermediateToken,
                }
              : undefined,
          },
        ],
      };
      const transactions = getDedupedTransactionsForPagination({
        fetchedTransactions: [
          {
            ...lifiTestBaseTx,
            toAmount: {
              amount: '990000000000000000',
              amountUSD: '1980',
              token: intermediateToken,
            },
          },
        ],
        cachedDeposits: [],
        cachedLifiTransactions: [{ ...lifiTestBaseTx, lifiRoute }],
      });

      expect(transactions).toHaveLength(1);
      expect(transactions[0]).toMatchObject({
        toAmount: {
          amount: '1900000000',
          token: finalToken,
        },
      });
    },
  );

  it('dedupes local LiFi cache when API history returns the same transaction', () => {
    const cachedRoute = {
      id: 'cached-route',
      steps: [{}, {}],
    } as unknown as LifiMergedTransaction['lifiRoute'];
    const cachedLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      status: WithdrawalStatus.UNCONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      lifiRoute: cachedRoute,
    };
    const apiLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.CONFIRMED,
      destinationTxId: '0xdestination',
    };

    const transactions = getDedupedTransactionsForPagination({
      fetchedTransactions: [apiLifiTx],
      cachedDeposits: [],
      cachedLifiTransactions: [cachedLifiTx],
    });

    expect(transactions).toEqual([
      {
        ...apiLifiTx,
        lifiRoute: cachedRoute,
      },
    ]);
  });

  it('keeps a resumable cached LiFi route pending when API history reports its first step as done', () => {
    const cachedRoute = {
      id: 'cached-multi-step-route',
      steps: [
        {
          execution: {
            status: 'DONE',
            process: [{ type: 'CROSS_CHAIN', status: 'DONE' }],
          },
        },
        {},
      ],
    } as unknown as LifiMergedTransaction['lifiRoute'];
    const cachedLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      status: WithdrawalStatus.UNCONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      createdAt: Date.now(),
      lifiRoute: cachedRoute,
    };
    const apiLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.CONFIRMED,
      createdAt: Date.now(),
    };

    const [transaction] = getDedupedTransactionsForPagination({
      fetchedTransactions: [apiLifiTx],
      cachedDeposits: [],
      cachedLifiTransactions: [cachedLifiTx],
    });

    expect(transaction).toMatchObject({
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      lifiRoute: cachedRoute,
    });
  });

  it('dedupes local LiFi cache with pending API history that has unknown destination token metadata', () => {
    const cachedLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-pending-unknown',
      parentChainId: 42161,
      childChainId: 1,
      toolsDetails: [{ key: 'glacis', name: 'Glacis', logoURI: 'https://example.com/glacis.png' }],
      fromAmount: {
        ...lifiTestBaseTx.fromAmount!,
        token: {
          ...lifiTestBaseTx.fromAmount!.token,
          logoURI: 'https://example.com/source-token.png',
        },
      },
      toAmount: {
        amount: '99',
        amountUSD: '9',
        token: {
          address: '0x2222222222222222222222222222222222222222',
          decimals: 18,
          logoURI: 'https://example.com/token.png',
          symbol: 'APE',
        },
      },
    };
    const pendingApiLifiTx: LifiMergedTransaction = {
      ...lifiTestBaseTx,
      txId: '0xlifi-pending-unknown',
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      toolsDetails: [{ key: 'glacis', name: 'glacis', logoURI: '' }],
      fromAmount: {
        ...lifiTestBaseTx.fromAmount!,
        amount: '2',
        amountUSD: '2',
        token: {
          ...lifiTestBaseTx.fromAmount!.token,
          logoURI: '',
        },
      },
      toAmount: unknownLifiDestinationAmount,
    };

    const transactions = getDedupedTransactionsForPagination({
      fetchedTransactions: [pendingApiLifiTx],
      cachedDeposits: [],
      cachedLifiTransactions: [cachedLifiTx],
    });

    expect(transactions).toHaveLength(1);
    expect(transactions[0]).toMatchObject({
      txId: '0xlifi-pending-unknown',
      parentChainId: 1,
      childChainId: 42161,
      status: WithdrawalStatus.CONFIRMED,
      destinationStatus: WithdrawalStatus.UNCONFIRMED,
      toolsDetails: [
        {
          ...pendingApiLifiTx.toolsDetails?.[0],
          logoURI: cachedLifiTx.toolsDetails?.[0]?.logoURI,
        },
      ],
      fromAmount: {
        ...pendingApiLifiTx.fromAmount,
        token: cachedLifiTx.fromAmount!.token,
      },
      toAmount: cachedLifiTx.toAmount,
    });
  });
});

describe.sequential('LiFi recovered route history', () => {
  function completedRoute() {
    const tx = createMockLifiBatchedTransaction();
    if (!tx.lifiRoute) throw new Error('Missing fixture route');
    const swap = tx.lifiRoute.steps[1];
    if (!swap?.execution) throw new Error('Missing fixture swap');
    swap.action.toToken = { ...swap.action.toToken, symbol: 'SPY', address: `0x${'9'.repeat(40)}` };
    swap.toolDetails = { key: 'fly', name: 'Fly', logoURI: '' };
    swap.execution.status = 'DONE';
    swap.execution.toAmount = '12345';
    swap.execution.process = [
      {
        type: 'SWAP',
        status: 'DONE',
        startedAt: 1,
        txHash: resolvedBatchTxHash,
        txLink: 'https://example.com/tx',
      },
    ];
    tx.destinationStatus = WithdrawalStatus.CONFIRMED;
    tx.toAmount = undefined;
    return tx;
  }

  it('preserves compact final output and tools when merging bridge history', () => {
    const compact = prepareLifiTransactionForStorage(completedRoute());
    const bridge = { ...createMockLifiBatchedTransaction(), lifiRoute: undefined };
    const [merged] = getDedupedTransactionsForPagination({
      cachedLifiTransactions: [compact],
      fetchedTransactions: [bridge],
      cachedDeposits: [],
    });
    expect(merged).toMatchObject({
      toAmount: compact.toAmount,
      toolsDetails: compact.toolsDetails,
    });
  });

  it.each([false, true])(
    'matches a bridge hash to the initial swap identity, compact=%s',
    (compact) => {
      const tx = completedRoute();
      if (!tx.lifiRoute) throw new Error('Missing fixture route');
      const bridgeHash = tx.txId;
      tx.txId = acceptedSourceTxHash;
      const bridge = {
        ...createMockLifiBatchedTransaction(),
        lifiRoute: undefined,
        txId: bridgeHash,
      };
      const local = compact ? prepareLifiTransactionForStorage(tx) : tx;
      const paginated = getDedupedTransactionsForPagination({
        cachedLifiTransactions: [local],
        fetchedTransactions: [bridge],
        cachedDeposits: [],
      });
      expect(paginated).toHaveLength(1);
      expect(paginated[0]).toMatchObject({ txId: acceptedSourceTxHash });
      const session = mergeTransactions({
        address: MERGE_TEST_ADDRESS,
        newTransactions: [local],
        fetchedTransactions: [[bridge]],
      });
      expect(session).toHaveLength(1);
      expect(session[0]?.txId).toBe(acceptedSourceTxHash);
    },
  );

  it('finishes a recovered destination swap using its own status and actual output', async () => {
    const tx = createMockLifiBatchedTransaction();
    if (!tx.lifiRoute) throw new Error('Missing fixture route');
    const batchId = getPendingLifiRouteBatchIds(tx.lifiRoute)[0];
    if (!batchId) throw new Error('Missing fixture batch');
    tx.lifiRoute = resolveLifiRouteBatchId({
      route: tx.lifiRoute,
      batchId,
      txHash: resolvedBatchTxHash,
      txLink: 'https://example.com/tx',
    });
    vi.mocked(lifiSdk.getStatus).mockResolvedValue({
      status: 'DONE',
      substatus: 'COMPLETED',
      receiving: {
        amount: '12345',
        token: tx.lifiRoute.steps[1]?.action.toToken,
        chainId: tx.destinationChainId,
      },
    } as Awaited<ReturnType<typeof lifiSdk.getStatus>>);
    const updated = await transactionHelpers.getUpdatedLifiTransfer(tx);
    expect(lifiSdk.getStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({
        txHash: resolvedBatchTxHash,
        fromChain: String(tx.destinationChainId),
        toChain: String(tx.destinationChainId),
      }),
    );
    expect(updated.destinationStatus).toBe(WithdrawalStatus.CONFIRMED);
    expect(updated.lifiRoute?.steps[1]?.execution?.process.at(-1)?.status).toBe('DONE');
    expect(updated.toAmount?.amount).toBe('1000000');
    expect(updated.lifiRoute?.steps[1]?.execution?.toAmount).toBe('12345');
    expect(prepareLifiTransactionForStorage(updated).lifiRoute).toBeUndefined();
  });
  it('records a recovered failed destination swap without failing the completed source', async () => {
    const tx = createMockLifiBatchedTransaction();
    if (!tx.lifiRoute) throw new Error('Missing fixture route');
    const batchId = getPendingLifiRouteBatchIds(tx.lifiRoute)[0];
    if (!batchId) throw new Error('Missing fixture batch');
    tx.lifiRoute = resolveLifiRouteBatchId({
      route: tx.lifiRoute,
      batchId,
      txHash: resolvedBatchTxHash,
      txLink: 'https://example.com/tx',
    });
    vi.mocked(lifiSdk.getStatus).mockResolvedValue({
      status: 'FAILED',
      sending: { txHash: resolvedBatchTxHash, chainId: tx.destinationChainId, timestamp: 1 },
    } as Awaited<ReturnType<typeof lifiSdk.getStatus>>);
    const updated = await transactionHelpers.getUpdatedLifiTransfer(tx);
    expect(updated.status).toBe(WithdrawalStatus.CONFIRMED);
    expect(updated.destinationStatus).toBe(WithdrawalStatus.FAILURE);
    expect(updated.lifiRoute?.steps[1]?.execution?.status).toBe('FAILED');
    expect(prepareLifiTransactionForStorage(updated).lifiRoute).toBeDefined();
  });
});

describe('signature deduplication', () => {
  it('dedupes an API signature against the same case-sensitive route process', () => {
    const signature = bs58.encode(Uint8Array.from({ length: 64 }, (_, index) => index + 1));
    const cached = createMockLifiBatchedTransaction();
    const step = cached.lifiRoute?.steps[0];
    if (!step || !cached.lifiRoute) throw new Error('Expected an executable fixture route');
    step.action.fromChainId = 1151111081099710;
    step.action.fromToken.chainId = 1151111081099710;
    step.execution = {
      status: 'DONE',
      startedAt: 1,
      process: [{ type: 'CROSS_CHAIN', status: 'DONE', startedAt: 1, txHash: signature }],
    };
    cached.sourceChainId = 1151111081099710;
    cached.parentChainId = 1151111081099710;
    cached.txId = 'local-route-id';
    const fetched = { ...cached, txId: signature, lifiRoute: undefined };

    expect(
      getDedupedTransactionsForPagination({
        fetchedTransactions: [fetched],
        cachedDeposits: [],
        cachedLifiTransactions: [cached],
      }),
    ).toHaveLength(1);
  });

  it('keeps signatures that differ only in case apart while merging provider catch-up', () => {
    const tx = {
      ...lifiTestBaseTx,
      txId: bs58.encode(Uint8Array.from({ length: 64 }, (_, index) => index + 1)),
      sourceChainId: 1151111081099710,
      parentChainId: 1151111081099710,
    };
    const differentCase = { ...tx, txId: tx.txId.toLowerCase() };
    const completed = { ...tx, destinationStatus: WithdrawalStatus.CONFIRMED };
    const merged = mergeTransactions({
      address: MERGE_TEST_ADDRESS,
      newTransactions: [tx, differentCase],
      fetchedTransactions: [[completed]],
    });
    expect(merged).toHaveLength(2);
    expect(merged).toContainEqual(expect.objectContaining(completed));
    expect(
      getDedupedTransactionsForPagination({
        fetchedTransactions: [completed, differentCase],
        cachedDeposits: [],
        cachedLifiTransactions: [tx],
      }),
    ).toHaveLength(2);
  });
});

const solanaFirstAddress = bs58.encode(new Uint8Array(32).fill(1)) as SolanaAddress;
const solanaSecondAddress = bs58.encode(new Uint8Array(32).fill(2)) as SolanaAddress;

function solanaTransactions(address: string, count: number, createdAt: number) {
  return Array.from({ length: count }, (_, index) =>
    createMockLifiTransaction({
      sender: address,
      destination: address,
      txId: bs58.encode(new Uint8Array(64).fill(index + 1)),
      sourceChainId: 1151111081099710,
      destinationChainId: 42161,
      createdAt: createdAt - index,
    }),
  );
}

function createSolanaWalletWrapper(address: SolanaAddress) {
  return createBridgeTestWrapper({
    query: { sourceChain: 1, destinationChain: 42161 },
    wallets: {
      ...defaultWalletContextValue,
      solana: {
        ...defaultWalletContextValue.solana,
        isConnected: true,
        account: { ecosystem: 'solana', address, status: 'connected' },
      },
    },
  });
}

describe.sequential('history address switches', () => {
  afterEach(() => {
    cleanup();
    useTransactionHistoryChainFilterStore.setState({
      selection: null,
      selectionDefaultChainId: undefined,
    });
    vi.unstubAllGlobals();
    useTransactionHistoryAddressStore.getState().resetSearch();
    useLifiMergedTransactionCacheStore.setState({ transactions: {} });
  });

  it('loads Solana LiFi history without an EVM wallet and resumes pagination after a search switch', async () => {
    useTransactionHistoryChainFilterStore
      .getState()
      .setSelection({ chainIds: [1151111081099710], isTestnetMode: false });
    const old = solanaTransactions(solanaFirstAddress, 4, Date.now() - 40 * 24 * 60 * 60 * 1000);
    const recent = solanaTransactions(solanaSecondAddress, 4, Date.now());
    const fetchHistory = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://localhost');
      expect(url.pathname).toBe('/api/crosschain-transfers/lifi/transactions');
      const data = url.searchParams.get('wallet') === solanaFirstAddress ? old : recent;
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchHistory);
    const { result, rerender } = renderHook(
      ({ address }) => useTransactionHistory(address, { runFetcher: true }),
      {
        initialProps: { address: solanaFirstAddress },
        wrapper: createSolanaWalletWrapper(solanaFirstAddress),
      },
    );

    await waitFor(() => expect(result.current.transactions).toHaveLength(3));
    await act(async () => {});
    expect(result.current.completed).toBe(false);
    expect(result.current.loading).toBe(false);

    rerender({ address: solanaSecondAddress });
    await waitFor(() => expect(result.current.transactions).toHaveLength(4));
    expect(result.current.transactions.every((tx) => tx.sender === solanaSecondAddress)).toBe(true);
    expect(result.current.completed).toBe(true);
    expect(fetchHistory).toHaveBeenCalledTimes(2);
  });

  it('ignores an older address response that arrives after the new search', async () => {
    useTransactionHistoryChainFilterStore
      .getState()
      .setSelection({ chainIds: [1151111081099710], isTestnetMode: false });
    let releaseFirst: (response: Response) => void = () => {
      throw new Error('Request not started');
    };
    const firstResponse = new Promise<Response>((resolve) => {
      releaseFirst = resolve;
    });
    const fetchHistory = vi.fn((input: string) => {
      const url = new URL(input, 'http://localhost');
      return url.searchParams.get('wallet') === solanaFirstAddress
        ? firstResponse
        : Promise.resolve(
            new Response(
              JSON.stringify({ data: solanaTransactions(solanaSecondAddress, 1, Date.now()) }),
            ),
          );
    });
    vi.stubGlobal('fetch', fetchHistory);
    const { result, rerender } = renderHook(
      ({ address }) => useTransactionHistory(address, { runFetcher: true }),
      {
        initialProps: { address: solanaFirstAddress },
        wrapper: createSolanaWalletWrapper(solanaFirstAddress),
      },
    );
    await waitFor(() => expect(fetchHistory).toHaveBeenCalledTimes(1));
    rerender({ address: solanaSecondAddress });
    await waitFor(() => expect(result.current.transactions[0]?.sender).toBe(solanaSecondAddress));
    await act(async () => {
      releaseFirst(
        new Response(
          JSON.stringify({ data: solanaTransactions(solanaFirstAddress, 1, Date.now()) }),
        ),
      );
      await firstResponse;
    });
    expect(result.current.transactions.map((tx) => tx.sender)).toEqual([solanaSecondAddress]);
  });
});
