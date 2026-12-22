import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchBridgeIndexer, IndexerUpstreamError } from '../ServerIndexerFetch';

const header = 'x-bridge-indexer-secret';
const production = 'https://indexer.example';
const staging = 'https://staging-indexer.example';
const primary = 'a'.repeat(40);
const secondary = 'b'.repeat(40);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.sequential('fetchBridgeIndexer', () => {
  it('uses only the configured origin credential and rejects redirects', async () => {
    vi.stubEnv(
      'BRIDGE_INDEXER_SECRETS_BY_ORIGIN',
      JSON.stringify({ [production]: primary, [staging]: secondary }),
    );
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response());
    vi.stubGlobal('fetch', fetchMock);
    for (const origin of [production, staging, 'http://localhost:42069']) {
      await fetchBridgeIndexer(origin, '/api/v1/proxy-auth/canary', {
        headers: { [header]: 'caller' },
      });
    }
    expect(fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get(header))).toEqual([
      primary,
      secondary,
      null,
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => init?.redirect)).toEqual([
      'error',
      'error',
      undefined,
    ]);
  });

  it('fails before fetch for an insecure credential target and maps upstream rejection', async () => {
    vi.stubEnv(
      'BRIDGE_INDEXER_SECRETS_BY_ORIGIN',
      JSON.stringify({ 'http://indexer.example': primary }),
    );
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, {
        status: 401,
        headers: { 'WWW-Authenticate': 'BridgeIndexer' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      fetchBridgeIndexer('http://indexer.example', '/api/v1/bridge-history/deposits'),
    ).rejects.toBeInstanceOf(IndexerUpstreamError);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(
      fetchBridgeIndexer(production, '/api/v1/bridge-history/deposits'),
    ).rejects.toBeInstanceOf(IndexerUpstreamError);
  });

  it('preserves credential-free HTTP and unrelated 401 responses', async () => {
    vi.stubEnv('BRIDGE_INDEXER_SECRETS_BY_ORIGIN', undefined);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await fetchBridgeIndexer(
      'http://indexer.internal:8080',
      '/api/bridge-history/withdrawals',
      {
        headers: { [header]: primary },
        redirect: 'follow',
      },
    );
    expect(response.status).toBe(401);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('follow');
    expect(new Headers(init?.headers).has(header)).toBe(false);
  });
});
