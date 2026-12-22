import { NextRequest, NextResponse } from 'next/server';

import { fetchBridgeIndexer } from '../../api-utils/ServerIndexerFetch';
import { getIndexerApiUrl } from '../../api-utils/ServerIndexerUtils';
import { getChildChainId } from './indexer';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' };
  if (process.env.BRIDGE_INDEXER_CANARY_ENABLED !== '1') {
    return new NextResponse(null, { status: 404, headers });
  }
  const chainId = getChildChainId(request.nextUrl.searchParams);
  if (chainId === undefined) return new NextResponse(null, { status: 400, headers });
  const base = getIndexerApiUrl(chainId);
  if (base) {
    try {
      const response = await fetchBridgeIndexer(base, '/api/v1/proxy-auth/canary', {
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 204) return new NextResponse(null, { status: 204, headers });
    } catch {
      // Keep diagnostics confined to the upstream service.
    }
  }
  return new NextResponse(null, { status: 502, headers });
}
