import { constants } from 'ethers';
import { describe, expect, it, vi } from 'vitest';

import * as lifiCrossTransfers from '../../hooks/useLifiCrossTransferRoute';
import { ChainId } from '../../types/ChainId';
import { CommonAddress } from '../../util/CommonAddressUtils';
import {
  type RouteTokenCase,
  type TokenExpectation,
  type TokenPanelExpectations,
  apeTokenExpectation,
  ethTokenExpectation,
  expectTokenButtonContent,
  expectTokenPanelContent,
  nativeApeTokenExpectation,
  nativeEthTokenExpectation,
  renderTransferPanel,
  setDestinationToken,
  setSourceToken,
  setupTransferPanelLifiIntegrationSuite,
  tokenExpectationsByChain,
} from './TransferPanel.integration.helpers';

type DefaultTokenCase = {
  sourceChain: RouteTokenCase['sourceChain'];
  destinationChain: RouteTokenCase['destinationChain'];
  sourceToken: TokenExpectation;
  destinationToken: TokenExpectation;
  /**
   * Leading rows of the source panel, in order: the native currency, then the tokens the route
   * pins. LiFi orders the rows below them, and the panel only renders the rows in view, so a LiFi
   * change can push any other token out of the panel.
   */
  expectedSourcePanelTokens: TokenPanelExpectations;
  /** Leading rows of the destination panel, in order. */
  expectedDestinationPanelTokens: TokenPanelExpectations;
};

// The Ethereum pair falls back to Ethereum's logo; the Robinhood pair uses Robinhood's logo.
const ethereumUsdgTokenExpectation = {
  ...tokenExpectationsByChain.Ethereum.USDG,
  logoURI:
    'https://static.debank.com/image/eth_token/logo_url/0xe343167631d89b6ffc58b88d6b7fb0228795491d/4cbeae5d28b9db12bcf655fae7a328bb.png',
};
const arbitrumUsdgTokenExpectation = {
  ...tokenExpectationsByChain.RobinhoodChain.USDG,
  contract: CommonAddress.ArbitrumOne.USDG,
};
const arbitrumUsdgWithEthereumLogo = {
  ...arbitrumUsdgTokenExpectation,
  logoURI: ethereumUsdgTokenExpectation.logoURI,
};

const defaultTokenCases: DefaultTokenCase[] = [
  {
    sourceChain: 'robinhood-chain',
    destinationChain: 'apechain',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'apechain',
    destinationChain: 'robinhood-chain',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'base',
    destinationChain: 'apechain',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'base',
    destinationChain: 'arbitrum-one',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation],
    expectedDestinationPanelTokens: [nativeEthTokenExpectation],
  },
  {
    sourceChain: 'arbitrum-one',
    destinationChain: 'apechain',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'apechain',
    destinationChain: 'arbitrum-one',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'ethereum',
    destinationChain: 'apechain',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'apechain',
    destinationChain: 'ethereum',
    sourceToken: apeTokenExpectation,
    destinationToken: apeTokenExpectation,
    expectedSourcePanelTokens: [nativeApeTokenExpectation],
    expectedDestinationPanelTokens: [nativeApeTokenExpectation],
  },
  {
    sourceChain: 'ethereum',
    destinationChain: 'robinhood-chain',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation, tokenExpectationsByChain.Ethereum.USDG],
    expectedDestinationPanelTokens: [
      nativeEthTokenExpectation,
      tokenExpectationsByChain.RobinhoodChain.USDG,
    ],
  },
  {
    sourceChain: 'arbitrum-one',
    destinationChain: 'robinhood-chain',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation, arbitrumUsdgTokenExpectation],
    expectedDestinationPanelTokens: [
      nativeEthTokenExpectation,
      tokenExpectationsByChain.RobinhoodChain.USDG,
    ],
  },
  {
    sourceChain: 'ethereum',
    destinationChain: 'arbitrum-one',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation, ethereumUsdgTokenExpectation],
    expectedDestinationPanelTokens: [nativeEthTokenExpectation, arbitrumUsdgWithEthereumLogo],
  },
  {
    sourceChain: 'arbitrum-one',
    destinationChain: 'ethereum',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation, arbitrumUsdgWithEthereumLogo],
    expectedDestinationPanelTokens: [nativeEthTokenExpectation, ethereumUsdgTokenExpectation],
  },
  {
    sourceChain: 'base',
    destinationChain: 'robinhood-chain',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation],
    expectedDestinationPanelTokens: [
      nativeEthTokenExpectation,
      tokenExpectationsByChain.RobinhoodChain.USDG,
    ],
  },
  {
    sourceChain: 'robinhood-chain',
    destinationChain: 'ethereum',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [nativeEthTokenExpectation],
    expectedDestinationPanelTokens: [nativeEthTokenExpectation],
  },
  {
    sourceChain: 'robinhood-chain',
    destinationChain: 'arbitrum-one',
    sourceToken: ethTokenExpectation,
    destinationToken: ethTokenExpectation,
    expectedSourcePanelTokens: [
      nativeEthTokenExpectation,
      tokenExpectationsByChain.RobinhoodChain.USDG,
    ],
    expectedDestinationPanelTokens: [nativeEthTokenExpectation, arbitrumUsdgTokenExpectation],
  },
];

async function assertDefaultTokenCase({
  sourceChain,
  destinationChain,
  sourceToken,
  destinationToken,
  expectedSourcePanelTokens,
  expectedDestinationPanelTokens,
}: DefaultTokenCase) {
  await renderTransferPanel({
    sourceChain,
    destinationChain,
  });

  await expectTokenButtonContent({
    isDestination: false,
    tokenExpectation: sourceToken,
  });
  await expectTokenButtonContent({
    isDestination: true,
    tokenExpectation: destinationToken,
  });

  await expectTokenPanelContent({
    isDestination: false,
    symbolsInOrder: expectedSourcePanelTokens.map(({ symbol }) => symbol),
    tokenExpectations: expectedSourcePanelTokens,
  });
  await expectTokenPanelContent({
    isDestination: true,
    symbolsInOrder: expectedDestinationPanelTokens.map(({ symbol }) => symbol),
    tokenExpectations: expectedDestinationPanelTokens,
  });
}

describe.sequential('TransferPanel LiFi Integration - Default Token', () => {
  setupTransferPanelLifiIntegrationSuite();

  it.each([
    {
      sourceName: 'Ethereum',
      sourceChain: 'ethereum',
      sourceChainId: ChainId.Ethereum,
      usdc: CommonAddress.Ethereum.USDC,
    },
    {
      sourceName: 'Arbitrum One',
      sourceChain: 'arbitrum-one',
      sourceChainId: ChainId.ArbitrumOne,
      usdc: CommonAddress.ArbitrumOne.USDC,
    },
  ] as const)(
    'defaults $sourceName USDC to ETH on Robinhood when no supported USDC pair exists',
    async ({ sourceChain, sourceChainId, usdc }) => {
      const quoteSpy = vi.spyOn(lifiCrossTransfers, 'useLifiCrossTransfersRoute');
      const sourceUsdc = {
        ...tokenExpectationsByChain.Ethereum.USDC,
        contract: usdc,
        logoURI:
          'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png',
      };

      await renderTransferPanel({
        sourceChain,
        destinationChain: 'robinhood-chain',
      });
      await setSourceToken(sourceUsdc);
      expect(quoteSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          fromChainId: sourceChainId,
          fromToken: usdc,
          toChainId: ChainId.RobinhoodChain,
          toToken: constants.AddressZero,
        }),
      );
      await expectTokenButtonContent({
        isDestination: true,
        tokenExpectation: ethTokenExpectation,
      });
      await expectTokenPanelContent({
        isDestination: true,
        symbolsToContain: ['ETH', 'USDG'],
        symbolsToExclude: ['USDC'],
        tokenExpectations: [
          nativeEthTokenExpectation,
          tokenExpectationsByChain.RobinhoodChain.USDG,
        ],
      });
      // Fails from swr 2.4.2 on: the destination token picker doesn't reopen after a token
      // was chosen. That's why swr is pinned to exactly 2.4.1 in packages/app and
      // packages/arb-token-bridge-ui. 2.4.2 only changed vercel/swr#4252 (double-unsubscribe
      // guard) and vercel/swr#4271 (suspense status). The cause on our side isn't known yet.
      await setDestinationToken(tokenExpectationsByChain.RobinhoodChain.USDG);
      await expectTokenButtonContent({
        isDestination: true,
        tokenExpectation: tokenExpectationsByChain.RobinhoodChain.USDG,
      });
      expect(quoteSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ toToken: CommonAddress.RobinhoodChain.USDG }),
      );
      await setDestinationToken(nativeEthTokenExpectation);
      await expectTokenButtonContent({
        isDestination: true,
        tokenExpectation: ethTokenExpectation,
      });
      quoteSpy.mockRestore();
    },
  );

  it.each(defaultTokenCases)(
    'opens source and destination token panels with expected entries for default token transfer: $sourceChain -> $destinationChain',
    assertDefaultTokenCase,
  );

  it.each([
    {
      sourceChain: 'arbitrum-one' as const,
      chainId: ChainId.ArbitrumOne,
      address: CommonAddress.ArbitrumOne.USDC,
    },
    {
      sourceChain: 'ethereum' as const,
      chainId: ChainId.Ethereum,
      address: CommonAddress.Ethereum.USDC,
    },
  ])(
    'defaults a saved $sourceChain USDC destination to ETH on Robinhood',
    async ({ sourceChain, chainId, address }) => {
      const quoteSpy = vi.spyOn(lifiCrossTransfers, 'useLifiCrossTransfersRoute');
      await renderTransferPanel({
        sourceChain,
        destinationChain: 'robinhood-chain',
        token: address,
        destinationToken: address,
      });

      await expectTokenButtonContent({
        isDestination: false,
        tokenExpectation: {
          symbol: 'USDC',
          logoURI:
            'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png',
        },
      });
      await expectTokenButtonContent({
        isDestination: true,
        tokenExpectation: ethTokenExpectation,
      });
      expect(quoteSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          fromChainId: chainId,
          fromToken: address,
          toChainId: ChainId.RobinhoodChain,
          toToken: constants.AddressZero,
        }),
      );
      quoteSpy.mockRestore();
    },
  );
});
