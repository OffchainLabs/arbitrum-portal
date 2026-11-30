import { PublicClient, createPublicClient, http } from 'viem';

import { PORTAL_DOMAIN } from '@/bridge/constants';
import { initializeBridgeNetworks, rpcURLs } from '@/bridge/util/networks';
import { getAlchemyRpcUrl } from '@/bridge/util/rpc/alchemy';
import { ProductionChainId } from '@/bridge/util/rpc/getRpcUrl';

import { SERVER_BALANCE_CHAIN_IDS } from '../registryFiles';

// A server-only Alchemy key, without the browser key's origin restriction. The chains that the
// server reads balances on all use Alchemy.
function getServerRpcUrl(chainId: number): string | undefined {
  const key = process.env.ALCHEMY_SERVER_KEY?.trim();
  return key && SERVER_BALANCE_CHAIN_IDS.includes(chainId)
    ? getAlchemyRpcUrl(chainId as ProductionChainId, key)
    : undefined;
}

// Without ALCHEMY_SERVER_KEY, the server uses the browser's Alchemy key, which only accepts the
// site's origins. A server request sends no Origin header, so Alchemy answers 403. As a PoC
// fallback, the server sends the origin the browser would: the deployment URL on a preview, the
// portal domain in production. Local dev sends none, and works with an unrestricted key.
function getRequestOrigin(): string | undefined {
  if (process.env.VERCEL_ENV === 'production') {
    return PORTAL_DOMAIN;
  }
  return process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined;
}

const clients = new Map<number, PublicClient>();

export function getPublicClient(chainId: number): PublicClient {
  const existing = clients.get(chainId);
  if (existing) {
    return existing;
  }

  // Registers the Orbit chains' RPC URLs.
  initializeBridgeNetworks();
  const serverUrl = getServerRpcUrl(chainId);
  const url = serverUrl ?? rpcURLs[chainId];
  if (!url) {
    throw new Error(`No RPC URL configured for chain ${chainId}`);
  }
  const origin = serverUrl ? undefined : getRequestOrigin();
  const client = createPublicClient({
    // An import reads a chain several times at once. A JSON-RPC batch sends those reads in one
    // HTTP request, and each read still gets its own result or error.
    transport: http(url, {
      batch: true,
      ...(origin ? { fetchOptions: { headers: { Origin: origin } } } : {}),
    }),
  });
  clients.set(chainId, client);
  return client;
}
