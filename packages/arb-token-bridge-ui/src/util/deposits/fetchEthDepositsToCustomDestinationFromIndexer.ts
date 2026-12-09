import { fetchBridgeHistory } from '../txHistory/fetchBridgeHistory';
import { isChildChainIndexed } from '../txHistory/sources';

export type FetchEthDepositsToCustomDestinationFromIndexerResult = {
  receiver: string;
  sender: string;
  timestamp: string;
  transactionHash: string;
  type: 'EthDeposit';
  isClassic: boolean;
  id: string;
  ethValue: string;
  blockCreatedAt: string;
};

/**
 * Fetches initiated retryable deposits (ETH transfers to custom destination) from the indexer in range of [fromBlock, toBlock] and pageParams.
 *
 * @param query Query params
 * @param query.sender Address that initiated the deposit
 * @param query.receiver Address that received the funds
 * @param query.fromBlock Start at this block number (including)
 * @param query.toBlock Stop at this block number (including)
 * @param query.l2ChainId Chain id for the L2 network
 * @param query.pageSize Fetch these many records from the indexer
 * @param query.pageNumber Fetch records starting [pageNumber * pageSize] records
 * @param query.searchString Searches records through the l1TxHash
 */

export const fetchEthDepositsToCustomDestinationFromIndexer = async ({
  sender,
  receiver,
  fromBlock,
  toBlock,
  l2ChainId,
  pageSize = 10,
  pageNumber = 0,
  searchString = '',
}: {
  sender?: string;
  receiver?: string;
  fromBlock: number;
  toBlock?: number;
  l2ChainId: number;
  pageSize?: number;
  pageNumber?: number;
  searchString?: string;
}): Promise<FetchEthDepositsToCustomDestinationFromIndexerResult[]> => {
  if (!isChildChainIndexed(Number(l2ChainId))) {
    return [];
  }

  if (toBlock && fromBlock >= toBlock) {
    // if fromBlock > toBlock or both are equal / 0
    return [];
  }

  return fetchBridgeHistory<FetchEthDepositsToCustomDestinationFromIndexerResult>({
    route: 'eth-deposits-custom-destination',
    query: { sender, receiver, fromBlock, toBlock, l2ChainId, pageSize, pageNumber, searchString },
  });
};
