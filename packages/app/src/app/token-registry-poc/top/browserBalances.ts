import { PublicClient, createPublicClient, http } from 'viem';

import { readBalancesWithClient } from '@/app/src/token-registry/balanceReader';
import {
  HeldToken,
  HeldTokens,
  SERVER_BALANCE_CHAIN_IDS,
  TopFile,
  TopToken,
  tokenKey,
} from '@/app/src/token-registry/registryFiles';
import { Address } from '@/app/src/token-registry/types';
import { initializeBridgeNetworks, rpcURLs } from '@/bridge/util/networks';

// The prices endpoint takes up to this many tokens.
const PRICE_REQUEST_LIMIT = 20;

const clients = new Map<number, PublicClient>();

function getClient(chainId: number): PublicClient | undefined {
  const existing = clients.get(chainId);
  if (existing) {
    return existing;
  }
  // Registers the Orbit chains' RPC URLs.
  initializeBridgeNetworks();
  const url = rpcURLs[chainId];
  if (!url) {
    return undefined;
  }
  const client = createPublicClient({ transport: http(url) });
  clients.set(chainId, client);
  return client;
}

async function readChain(account: Address, tokens: TopToken[]): Promise<HeldToken[]> {
  const chainId = tokens[0]?.chainId;
  const client = chainId === undefined ? undefined : getClient(chainId);
  if (!client) {
    throw new Error(`No RPC URL configured for chain ${chainId}`);
  }
  const balances = await readBalancesWithClient({
    client,
    account,
    tokens: tokens.map((token) => token.address as Address),
  });
  return tokens.flatMap((token, index) => {
    const balance = balances[index];
    return balance === undefined || balance === 0n
      ? []
      : [{ ...token, balance: balance.toString() }];
  });
}

// The balances on the chains outside SERVER_BALANCE_CHAIN_IDS. top.json holds every token of these
// chains, so one call per chain reads them all through the chain's own RPC. The held tokens then
// get their prices from the prices endpoint.
export async function fetchBrowserBalances([topUrl, account, pricesUrl]: readonly [
  string,
  Address,
  string,
  string,
]): Promise<HeldTokens> {
  const response = await fetch(topUrl);
  if (!response.ok) {
    throw new Error(`top.json answered ${response.status}`);
  }
  const top = (await response.json()) as TopFile;
  const tokensByChain = new Map<number, TopToken[]>();
  for (const token of top.tokens) {
    if (!SERVER_BALANCE_CHAIN_IDS.includes(token.chainId)) {
      tokensByChain.set(token.chainId, [...(tokensByChain.get(token.chainId) ?? []), token]);
    }
  }

  const results = await Promise.all(
    [...tokensByChain].map(async ([chainId, tokens]) => {
      try {
        return { chainId, tokens: await readChain(account, tokens) };
      } catch {
        // An RPC that fails or refuses the state override hides that chain's balances only.
        return { chainId, tokens: null };
      }
    }),
  );
  const tokens = results.flatMap((result) => result.tokens ?? []);
  const failedChainIds = results.flatMap((result) => (result.tokens ? [] : [result.chainId]));
  if (tokens.length === 0) {
    return { tokens, failedChainIds };
  }

  const keys = tokens.slice(0, PRICE_REQUEST_LIMIT).map(tokenKey);
  const pricesResponse = await fetch(
    `${pricesUrl}?${new URLSearchParams({ tokens: keys.join(',') })}`,
  );
  const prices: Record<string, number> = pricesResponse.ok ? await pricesResponse.json() : {};
  return {
    tokens: tokens.map((token) => {
      const priceUSD = prices[tokenKey(token)];
      return priceUSD === undefined ? token : { ...token, priceUSD };
    }),
    failedChainIds,
  };
}

// The server's and the browser's reads together.
export function mergeHoldings(
  server: HeldTokens | undefined,
  browser: HeldTokens | undefined,
): HeldTokens | undefined {
  if (!server && !browser) {
    return undefined;
  }
  return {
    tokens: [...(server?.tokens ?? []), ...(browser?.tokens ?? [])],
    failedChainIds: [...(server?.failedChainIds ?? []), ...(browser?.failedChainIds ?? [])],
  };
}
