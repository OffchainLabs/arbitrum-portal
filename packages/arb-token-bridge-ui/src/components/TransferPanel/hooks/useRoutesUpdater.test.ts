import { describe, expect, it, vi } from 'vitest';

import type { LifiCrosschainTransfersRoute } from '../../../app/api/crosschain-transfers/lifi';
import { ERC20BridgeToken, TokenType } from '../../../hooks/arbTokenBridge.types';
import { ChainId } from '../../../types/ChainId';
import { CommonAddress } from '../../../util/CommonAddressUtils';
import {
  GetEligibleRoutesParams,
  getEligibleRoutes,
  getSelectedRouteForAvailableRoutes,
  hasEligibleAlternativeRoute,
  hasLowLifiLiquidity,
} from './useRoutesUpdater';

vi.mock('../../../app/api/crosschain-transfers/utils', () => ({
  getTokenOverride: vi.fn(() => ({})),
  isValidLifiTransfer: vi.fn(() => true),
}));

vi.mock('../../../util/featureFlag', () => ({
  isLifiEnabled: vi.fn(() => true),
}));

vi.mock('../../../util/networks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../util/networks')>();

  return {
    ...actual,
    isNetwork: vi.fn((chainId) =>
      chainId === 4663
        ? { ...actual.isNetwork(chainId), isTestnet: false }
        : actual.isNetwork(chainId),
    ),
  };
});

const baseToken: ERC20BridgeToken = {
  address: '0x0000000000000000000000000000000000000001',
  decimals: 18,
  listIds: new Set(),
  name: 'Token',
  symbol: 'TOKEN',
  type: TokenType.ERC20,
};

const baseParams: GetEligibleRoutesParams = {
  isOftV2Transfer: false,
  isBatchTransfer: false,
  amount: '1',
  sourceChainId: ChainId.Ethereum,
  destinationChainId: ChainId.ArbitrumOne,
  selectedToken: baseToken,
  destinationToken: null,
  isArbitrumCanonicalTransfer: true,
  tokensFromLists: {},
};

describe('getEligibleRoutes', () => {
  it('keeps canonical and LiFi routes for Ethereum USDC deposits', () => {
    expect(getEligibleRoutes(baseParams)).toEqual(['lifi', 'arbitrum']);
  });

  it('keeps canonical and LiFi routes for USDC.e withdrawals', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        sourceChainId: ChainId.ArbitrumOne,
        destinationChainId: ChainId.Ethereum,
      }),
    ).toEqual(['lifi', 'arbitrum']);
  });

  it('offers only LiFi when either selected token is LiFi-only', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        selectedToken: {
          ...baseToken,
          lifiOnlyChainId: ChainId.Ethereum,
        },
      }),
    ).toEqual(['lifi']);
  });

  it('keeps LiFi available when the canonical route does not support the token', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        isArbitrumCanonicalTransfer: false,
      }),
    ).toEqual(['lifi']);
  });

  it('does not offer the canonical route for Arbitrum native USDC withdrawals', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        sourceChainId: ChainId.ArbitrumOne,
        destinationChainId: ChainId.Ethereum,
        isArbitrumCanonicalTransfer: false,
      }),
    ).toEqual(['lifi']);
  });

  it('offers no route when no alternative is eligible', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        sourceChainId: ChainId.ArbitrumSepolia,
        destinationChainId: ChainId.Sepolia,
        isArbitrumCanonicalTransfer: false,
      }),
    ).toEqual([]);
  });

  it('offers only the canonical route for canonical VIRTUAL withdrawals', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        sourceChainId: ChainId.RobinhoodChain,
        destinationChainId: ChainId.Ethereum,
        selectedToken: {
          ...baseToken,
          address: CommonAddress.Ethereum.VIRTUAL,
          l2Address: CommonAddress.RobinhoodChain.VIRTUAL_CANONICAL,
        },
      }),
    ).toEqual(['arbitrum']);
  });

  it('offers only LiFi for VIRTUAL deposits to Robinhood Chain', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        destinationChainId: ChainId.RobinhoodChain,
        selectedToken: {
          ...baseToken,
          address: CommonAddress.Ethereum.VIRTUAL,
          l2Address: CommonAddress.RobinhoodChain.VIRTUAL_CANONICAL,
        },
        isArbitrumCanonicalTransfer: false,
      }),
    ).toEqual(['lifi']);
  });

  it('offers only LiFi for regular VIRTUAL withdrawals', () => {
    expect(
      getEligibleRoutes({
        ...baseParams,
        sourceChainId: ChainId.RobinhoodChain,
        destinationChainId: ChainId.Ethereum,
        selectedToken: {
          ...baseToken,
          address: CommonAddress.RobinhoodChain.VIRTUAL,
          lifiOnlyChainId: ChainId.RobinhoodChain,
        },
        isArbitrumCanonicalTransfer: false,
      }),
    ).toEqual(['lifi']);
  });
});

describe('hasEligibleAlternativeRoute', () => {
  it.each([
    {
      route: 'OFT',
      isOftV2Transfer: true,
      sourceChainId: ChainId.Sepolia,
      destinationChainId: ChainId.ArbitrumSepolia,
    },
    {
      route: 'LiFi',
      sourceChainId: ChainId.Ethereum,
      destinationChainId: ChainId.ArbitrumOne,
    },
  ])('returns true when $route is eligible', (params) => {
    expect(
      hasEligibleAlternativeRoute({
        ...baseParams,
        ...params,
      }),
    ).toBe(true);
  });

  it('returns false when only the canonical route is eligible', () => {
    expect(
      hasEligibleAlternativeRoute({
        ...baseParams,
        isBatchTransfer: true,
      }),
    ).toBe(false);

    expect(
      hasEligibleAlternativeRoute({
        ...baseParams,
        sourceChainId: ChainId.Sepolia,
        destinationChainId: ChainId.ArbitrumSepolia,
      }),
    ).toBe(false);
  });
});

describe('getSelectedRouteForAvailableRoutes', () => {
  it('replaces a stale selection with an available route', () => {
    expect(
      getSelectedRouteForAvailableRoutes('oftV2', [
        {
          type: 'arbitrum',
          amountReceived: '1',
        },
      ]),
    ).toBe('arbitrum');
  });

  it('clears a stale selection when no route remains', () => {
    expect(getSelectedRouteForAvailableRoutes('oftV2', [])).toBeUndefined();
  });
});

describe('hasLowLifiLiquidity', () => {
  const params = {
    eligibleRouteTypes: ['lifi'] as const,
    isLoading: false,
    error: undefined,
  };

  it('returns false when LiFi returned a route', () => {
    expect(
      hasLowLifiLiquidity({
        ...params,
        eligibleRouteTypes: [...params.eligibleRouteTypes],
        routes: [{} as LifiCrosschainTransfersRoute],
      }),
    ).toBe(false);
  });

  it('returns true only after LiFi returned an empty route list', () => {
    expect(
      hasLowLifiLiquidity({
        ...params,
        eligibleRouteTypes: [...params.eligibleRouteTypes],
        routes: [],
      }),
    ).toBe(true);
    expect(
      hasLowLifiLiquidity({
        ...params,
        eligibleRouteTypes: [...params.eligibleRouteTypes],
        routes: undefined,
      }),
    ).toBe(false);
  });
});
