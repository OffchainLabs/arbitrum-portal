import { registerCustomArbitrumNetwork } from '@arbitrum/sdk';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { constants } from 'ethers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import * as nativeCurrencyService from '../services/nativeCurrency';
import { getNativeCurrencyPrice } from '../services/nativeCurrency';
import { createWalletTestWrapper } from '../test-utils/wallet-test-wrapper';
import { ChainId } from '../types/ChainId';
import { CommonAddress } from '../util/CommonAddressUtils';
import { getBridgeUiConfigForChain } from '../util/bridgeUiConfig';
import { getChainMetadata } from '../util/networkMetadata';
import { removeCustomChainFromLocalStorage, saveCustomChainToLocalStorage } from '../util/networks';
import orbitChainsData from '../util/orbitChainsData.json';
import { orbitMainnets } from '../util/orbitChainsList';
import { getWagmiChain } from '../util/wagmi/getWagmiChain';
import { SOLANA_NATIVE_TOKEN_ADDRESS } from '../wallet/ecosystems/solana';
import { useNativeCurrency, useNativeCurrencyForTransfer } from './useNativeCurrency';

vi.mock('../util/featureFlag', async (actual) => ({
  ...(await actual<typeof import('../util/featureFlag')>()),
  isLifiEnabled: () => true,
}));
vi.mock('../wallet/ecosystems/solana', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../wallet/ecosystems/solana')>();
  actual.solanaEcosystem.isEnabled = () => true;
  return actual;
});

vi.mock('../token-bridge-sdk/utils', async (actual) => ({
  ...(await actual<typeof import('../token-bridge-sdk/utils')>()),
  getProviderForChainId: (chainId: number) => ({ getNetwork: async () => ({ chainId }) }),
}));
vi.mock('../util/TokenUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../util/TokenUtils')>()),
  fetchErc20Data: async () => ({ name: 'ApeCoin', symbol: 'APE', decimals: 18 }),
}));
beforeAll(() => {
  const apeChain = orbitMainnets[ChainId.ApeChain];
  if (!apeChain) throw new Error('Missing ApeChain fixture');
  registerCustomArbitrumNetwork(apeChain);
});
afterEach(cleanup);

describe.sequential('useNativeCurrency', () => {
  beforeEach(() => {
    vi.spyOn(nativeCurrencyService, 'fetchNativeCurrency').mockRejectedValue(
      new Error('Unknown chain'),
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  it('keeps unknown chain records renderable when metadata cannot be fetched', () => {
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: 1, destinationChain: 42161 },
    });
    const { result } = renderHook(() => useNativeCurrency({ chainId: 999_999_999 }), { wrapper });
    expect(result.current).toMatchObject({ symbol: 'ETH', isCustom: false });
  });

  it.each([
    { chainId: ChainId.Ethereum, symbol: 'ETH', decimals: 18 },
    { chainId: ChainId.Solana, symbol: 'SOL', decimals: 9 },
    // EVM chains show ETH until their native currency loads
    { chainId: ChainId.ApeChain, symbol: 'ETH', decimals: 18 },
  ])('shows $symbol for chain $chainId while loading', ({ chainId, symbol, decimals }) => {
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: 1, destinationChain: 42161 },
    });
    const { result } = renderHook(() => useNativeCurrency({ chainId }), { wrapper });
    expect(result.current).toMatchObject({ symbol, decimals });
  });

  it('shows HYPE with its logo on Elysium while loading', () => {
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: ChainId.ArbitrumOne, destinationChain: ChainId.Elysium },
    });
    const { result } = renderHook(() => useNativeCurrency({ chainId: ChainId.Elysium }), {
      wrapper,
    });
    expect(result.current).toMatchObject({
      symbol: 'HYPE',
      decimals: 18,
      isCustom: false,
      logoUrl: getBridgeUiConfigForChain(ChainId.Elysium).nativeTokenData?.logoUrl,
    });
    expect(result.current.logoUrl).toBeDefined();
  });

  it('uses resolved custom gas token metadata', async () => {
    const customCurrency = {
      name: 'ApeCoin',
      symbol: 'APE',
      decimals: 18,
      isCustom: true as const,
      address: '0x4d224452801ACEd8B2F0aebE155379bb5D594381',
    };
    vi.mocked(nativeCurrencyService.fetchNativeCurrency).mockResolvedValue(customCurrency);
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: ChainId.Ethereum, destinationChain: ChainId.ApeChain },
    });
    const { result } = renderHook(() => useNativeCurrency({ chainId: ChainId.ApeChain }), {
      wrapper,
    });
    await waitFor(() => expect(result.current).toEqual(customCurrency));
    expect(nativeCurrencyService.fetchNativeCurrency).toHaveBeenCalledWith({
      chainId: ChainId.ApeChain,
      parentChainIdFromQueryParam: ChainId.Ethereum,
    });
  });

  it('preserves native currency symbols and decimals for existing chains', () => {
    const supportedChainIds = new Set([
      ...Object.values(ChainId).filter((chainId) => typeof chainId === 'number'),
      ...orbitChainsData.mainnet.map((chain) => chain.chainId),
      ...orbitChainsData.testnet.map((chain) => chain.chainId),
    ]);
    for (const chainId of supportedChainIds) {
      if (chainId === ChainId.Solana) continue;
      const expected = getWagmiChain(chainId).nativeCurrency;
      expect(getChainMetadata(chainId).nativeCurrency).toMatchObject({
        symbol: expected.symbol,
        decimals: expected.decimals,
      });
    }
  });

  it('updates native metadata when custom chains are saved and removed', async () => {
    const fixture = orbitChainsData.mainnet[0];
    if (!fixture) throw new Error('Missing custom chain fixture');
    const chain = {
      ...fixture,
      chainId: 987654321,
      nativeTokenData: {
        name: 'Custom gas',
        symbol: 'GAS',
        decimals: 18,
        address: '0x1111111111111111111111111111111111111111',
      },
      bridgeUiConfig: {
        ...fixture.bridgeUiConfig,
        nativeTokenData: { name: 'Custom gas', symbol: 'GAS' },
      },
    };
    try {
      saveCustomChainToLocalStorage(chain);
      const expected = getWagmiChain(chain.chainId).nativeCurrency;
      expect(expected).toMatchObject({ symbol: 'GAS', decimals: 18 });
      expect(getChainMetadata(chain.chainId).nativeCurrency).toMatchObject({
        name: expected.name,
        symbol: expected.symbol,
        decimals: expected.decimals,
      });
    } finally {
      removeCustomChainFromLocalStorage(chain.chainId);
    }
    expect(() => getChainMetadata(chain.chainId)).toThrow('Unexpected chain id');
  });
});

describe.sequential('transfer native currency', () => {
  it.each([
    [ChainId.ArbitrumOne, ChainId.ApeChain, CommonAddress.ArbitrumOne.APE],
    [ChainId.ApeChain, ChainId.ArbitrumOne, CommonAddress.ArbitrumOne.APE],
  ])('preserves the custom gas token for %s to %s', async (source, destination, address) => {
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: source, destinationChain: destination },
    });
    const { result } = renderHook(() => useNativeCurrencyForTransfer(), { wrapper });
    await waitFor(() => expect(result.current.isCustom).toBe(true));
    expect(result.current).toMatchObject({
      symbol: 'APE',
      decimals: 18,
      balanceDecimals: 18,
      nativeTokenChainId: ChainId.ApeChain,
      priceAddress: address.toLowerCase(),
    });

    const { result: eth } = renderHook(
      () => useNativeCurrencyForTransfer({ tokenAddress: constants.AddressZero }),
      { wrapper },
    );
    await waitFor(() =>
      expect(eth.current.nativeTokenChainId).toBe(
        source === ChainId.ApeChain ? destination : source,
      ),
    );
    expect(eth.current.symbol).toBe('ETH');
    expect(getNativeCurrencyPrice({ ...eth.current, tokensFromLists: {}, ethPrice: 2000 })).toBe(
      2000,
    );
  });

  it('keeps the same reference across renders once the currencies are loaded', async () => {
    const wrapper = createWalletTestWrapper({
      query: { sourceChain: ChainId.ArbitrumOne, destinationChain: ChainId.ApeChain },
    });
    const { result, rerender } = renderHook(() => useNativeCurrencyForTransfer(), { wrapper });
    await waitFor(() => {
      const previous = result.current;
      rerender();
      expect(result.current.isCustom).toBe(true);
      expect(result.current).toBe(previous);
    });
  });

  it.each([ChainId.ArbitrumOne, ChainId.ApeChain])(
    'keeps source SOL separate from the destination currency on %s',
    async (destination) => {
      const wrapper = createWalletTestWrapper({
        query: { sourceChain: ChainId.Solana, destinationChain: destination },
      });
      const { result } = renderHook(
        () => ({
          source: useNativeCurrencyForTransfer(),
          destination: useNativeCurrencyForTransfer({ isDestination: true }),
        }),
        { wrapper },
      );
      expect(result.current.source).toMatchObject({
        symbol: 'SOL',
        decimals: 9,
        balanceDecimals: 9,
        nativeTokenChainId: ChainId.Solana,
        priceAddress: SOLANA_NATIVE_TOKEN_ADDRESS,
      });
      expect(
        getNativeCurrencyPrice({
          ...result.current.source,
          tokensFromLists: {},
          ethPrice: 2000,
        }),
      ).toBeUndefined();
      await waitFor(() =>
        expect(result.current.destination.isCustom).toBe(destination === ChainId.ApeChain),
      );
      expect(result.current.destination).toMatchObject({
        symbol: destination === ChainId.ApeChain ? 'APE' : 'ETH',
        balanceDecimals: 18,
        nativeTokenChainId: destination,
      });
    },
  );

  // The destination box prices the received native currency with these price addresses
  it.each([
    [ChainId.ArbitrumOne, 'ETH', undefined, 2000],
    [ChainId.RobinhoodChain, 'ETH', undefined, 2000],
    [ChainId.ApeChain, 'APE', CommonAddress.ArbitrumOne.APE.toLowerCase(), 0.5],
  ])(
    'prices the native currency received from Solana on %s',
    async (destination, symbol, priceAddress, expectedPrice) => {
      const wrapper = createWalletTestWrapper({
        query: { sourceChain: ChainId.Solana, destinationChain: destination },
      });
      const { result } = renderHook(() => useNativeCurrencyForTransfer({ isDestination: true }), {
        wrapper,
      });
      await waitFor(() => expect(result.current.symbol).toBe(symbol));
      await waitFor(() => expect(result.current.priceAddress).toBe(priceAddress));
      const tokensFromLists = {
        [CommonAddress.ArbitrumOne.APE.toLowerCase()]: { priceUSD: 0.5 },
      } as unknown as Parameters<typeof getNativeCurrencyPrice>[0]['tokensFromLists'];
      expect(getNativeCurrencyPrice({ ...result.current, tokensFromLists, ethPrice: 2000 })).toBe(
        expectedPrice,
      );
    },
  );

  // LiFi lists each EVM chain's native token at the zero address, so it is APE on ApeChain
  it.each([
    [ChainId.ArbitrumOne, 'ETH'],
    [ChainId.ApeChain, 'APE'],
  ])(
    'labels the zero address destination token from Solana to %s as %s',
    async (destination, symbol) => {
      const wrapper = createWalletTestWrapper({
        query: { sourceChain: ChainId.Solana, destinationChain: destination },
      });
      const { result } = renderHook(
        () =>
          useNativeCurrencyForTransfer({
            isDestination: true,
            tokenAddress: constants.AddressZero,
          }),
        { wrapper },
      );
      await waitFor(() => expect(result.current.symbol).toBe(symbol));
      expect(result.current.nativeTokenChainId).toBe(destination);
    },
  );
});
