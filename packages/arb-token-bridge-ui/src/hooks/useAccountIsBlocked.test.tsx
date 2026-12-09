import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createWalletTestWrapper } from '../test-utils/wallet-test-wrapper';
import type { EvmAddress, SolanaAddress } from '../util/AddressUtils';
import { defaultWalletContextValue } from '../wallet/WalletContext';
import type { EvmWalletHandle, SolanaWalletHandle, WalletContextValue } from '../wallet/types';
import { useAccountIsBlocked } from './useAccountIsBlocked';

vi.mock('../util/AnalyticsUtils', () => ({ trackEvent: vi.fn() }));
vi.mock('../util/CommonUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../util/CommonUtils')>()),
  isProductionEnvironment: true,
  isE2eTestingEnvironment: false,
}));
const evmAddress = '0x8576aCC5C05D6Ce88f4e49bf65BdF0C62F91353C' as EvmAddress;
const solanaAddress = 'So11111111111111111111111111111111111111112' as SolanaAddress;

const evm: EvmWalletHandle = {
  ...defaultWalletContextValue.evm,
  account: { ecosystem: 'evm', address: evmAddress, status: 'connected' },
  isConnected: true,
};
const solana: SolanaWalletHandle = {
  ...defaultWalletContextValue.solana,
  account: { ecosystem: 'solana', address: solanaAddress, status: 'connected' },
  isConnected: true,
};

function mockScreening(blockedAddresses: string[]) {
  const fetchMock = vi.fn(async (url: URL) => ({
    ok: true,
    json: async () => ({
      blocked: blockedAddresses.includes(url.searchParams.get('address') ?? ''),
    }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function screenedRequests(fetchMock: ReturnType<typeof mockScreening>) {
  return fetchMock.mock.calls.map(([url]) => ({
    address: url.searchParams.get('address'),
    chain: url.searchParams.get('chain'),
  }));
}

function renderUseAccountIsBlocked(wallets: WalletContextValue = { evm, solana }) {
  return renderHook(() => useAccountIsBlocked(), {
    wrapper: createWalletTestWrapper({ wallets, query: {} }),
  });
}

// The tests share the stubbed `fetch`
describe.sequential('useAccountIsBlocked', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SCREENING_API_ENDPOINT', 'https://screening.test/api/screenings');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('screens both wallets, the EVM one lowercased and the Solana one with its case', async () => {
    const fetchMock = mockScreening([]);

    const { result } = renderUseAccountIsBlocked();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.isBlocked).toBe(false));
    expect(screenedRequests(fetchMock)).toEqual(
      expect.arrayContaining([
        { address: evmAddress.toLowerCase(), chain: null },
        { address: solanaAddress, chain: 'solana' },
      ]),
    );
  });

  it('blocks the connection when only the EVM wallet is blocked', async () => {
    mockScreening([evmAddress.toLowerCase()]);

    const { result } = renderUseAccountIsBlocked();

    await waitFor(() => expect(result.current.isBlocked).toBe(true));
  });

  it('blocks the connection when only the Solana wallet is blocked', async () => {
    mockScreening([solanaAddress]);

    const { result } = renderUseAccountIsBlocked();

    await waitFor(() => expect(result.current.isBlocked).toBe(true));
  });

  it('screens only the connected wallet', async () => {
    const fetchMock = mockScreening([solanaAddress]);

    const { result } = renderUseAccountIsBlocked({ evm: defaultWalletContextValue.evm, solana });

    await waitFor(() => expect(result.current.isBlocked).toBe(true));
    expect(screenedRequests(fetchMock)).toEqual([{ address: solanaAddress, chain: 'solana' }]);
  });

  it('does not screen disconnected wallets', async () => {
    const fetchMock = mockScreening([]);

    const { result } = renderUseAccountIsBlocked(defaultWalletContextValue);

    await waitFor(() => expect(result.current.isBlocked).toBeFalsy());
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
