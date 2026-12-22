import { afterEach, expect, it, vi } from 'vitest';

import { GET } from './[type]';

afterEach(() => vi.unstubAllGlobals());

it('rejects an invalid wallet before contacting the authenticated indexer', async () => {
  const mockedFetch = vi.fn();
  vi.stubGlobal('fetch', mockedFetch);
  const result = await GET(
    new Request('https://portal.test/api/cctp/deposits?walletAddress=invalid'),
    {
      params: Promise.resolve({ type: 'deposits' }),
    },
  );
  expect(result.status).toBe(400);
  expect(mockedFetch).not.toHaveBeenCalled();
});
