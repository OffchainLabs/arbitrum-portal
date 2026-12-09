import { fetchBridgeHistory } from '../txHistory/fetchBridgeHistory';
import { isChildChainIndexed } from '../txHistory/sources';

export type WithdrawalFromIndexer = {
  id: string;
  type: 'EthWithdrawal' | 'TokenWithdrawal';
  sender: string;
  receiver: string;
  ethValue: string;
  l1Token?: {
    id: string;
  };
  tokenAmount: string;
  isClassic: boolean;
  l2BlockTimestamp: string;
  l2TxHash: string;
  l2BlockNum: string;
  direction: 'withdrawal';
  source: 'subgraph';
  parentChainId: number;
  childChainId: number;
};

/**
 * Fetches initiated withdrawals (ETH + Token) from the indexer in range of [fromBlock, toBlock] and pageParams.
 *
 * @param query Query params
 * @param query.sender Address that initiated the withdrawal
 * @param query.receiver Address that received the funds
 * @param query.fromBlock Start at this block number (including)
 * @param query.toBlock Stop at this block number (including)
 * @param query.l2ChainId ChainId for the L2 network
 * @param query.pageSize Fetch these many records from the indexer
 * @param query.pageNumber Fetch records starting [pageNumber * pageSize] records
 * @param query.searchString Searches records through the l2TxHash
 */
export async function fetchWithdrawalsFromIndexer({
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
  toBlock: number;
  l2ChainId: number;
  pageSize?: number;
  pageNumber?: number;
  searchString?: string;
}): Promise<WithdrawalFromIndexer[]> {
  if (!isChildChainIndexed(Number(l2ChainId))) {
    return [];
  }

  if (fromBlock >= toBlock) {
    // if fromBlock > toBlock or both are equal / 0
    return [];
  }

  return fetchBridgeHistory<WithdrawalFromIndexer>({
    route: 'withdrawals',
    query: { sender, receiver, fromBlock, toBlock, l2ChainId, pageSize, pageNumber, searchString },
  });
}
