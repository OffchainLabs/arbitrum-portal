// Default token cases for the TransferPanel.default-tokens*.integration.test.tsx files. They run
// one at a time, so they are split across files that CI runs in parallel.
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

export const defaultTokenCases: DefaultTokenCase[] = [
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

/** Ethereum <-> Arbitrum One list every bridged token, which takes up to ~2 min to render. */
export function isFullTokenListCase({ sourceChain, destinationChain }: DefaultTokenCase) {
  const chains = [sourceChain, destinationChain];
  return chains.includes('ethereum') && chains.includes('arbitrum-one');
}

export const defaultTokenCaseTitle =
  'opens source and destination token panels with expected entries for default token transfer: $sourceChain -> $destinationChain';

export async function assertDefaultTokenCase({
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
