import { readBalancesWithClient } from '../balanceReader';
import { Address } from '../types';
import { getPublicClient } from './publicClient';

// The balance of each token, in order. The native token's address reads the native balance.
export function readBalances({
  chainId,
  account,
  tokens,
}: {
  chainId: number;
  account: Address;
  tokens: Address[];
}): Promise<readonly bigint[]> {
  return readBalancesWithClient({ client: getPublicClient(chainId), account, tokens });
}
