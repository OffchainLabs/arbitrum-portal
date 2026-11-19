import { describe, expect, it } from 'vitest';

import {
  DestinationChain,
  RegistryChainFile,
  TopFile,
  getDestinationProviders,
  getNetworkReach,
} from '../registryFiles';
import {
  buildDestinationOptions,
  buildSourcesForDestination,
  findLinkedToken,
  isBatchDeposit,
  mergeChainFileParts,
  searchChainFiles,
  toHeldTokens,
  withDefault,
  withImportedTokens,
} from '../server/registryFiles';
import { NATIVE_TOKEN_ADDRESS, Token, toTokenId } from '../types';

const USDC_ETHEREUM = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const USDC_ARBITRUM = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const USDC_E_ARBITRUM = '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8';
const USDCX_ETHEREUM = '0x00000000000000000000000000000000000000e1';
const WBTC_ARBITRUM = '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f';

const ethereum: RegistryChainFile = {
  generatedAt: '',
  chainId: 1,
  tokens: [
    { address: NATIVE_TOKEN_ADDRESS, symbol: 'ETH', name: 'Ether', decimals: 18 },
    {
      address: USDC_ETHEREUM,
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      counterparts: { '42161': USDC_ARBITRUM },
    },
    { address: USDCX_ETHEREUM, symbol: 'USDCX', name: 'Wrapped thing', decimals: 6 },
  ],
};

const arbitrumOne: RegistryChainFile = {
  generatedAt: '',
  chainId: 42161,
  parentChainId: 1,
  tokens: [
    { address: NATIVE_TOKEN_ADDRESS, symbol: 'ETH', name: 'Ether', decimals: 18 },
    { address: USDC_ARBITRUM, symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    {
      address: USDC_E_ARBITRUM,
      symbol: 'USDC.e',
      name: 'Bridged USDC',
      decimals: 6,
      parentAddress: USDC_ETHEREUM,
    },
    { address: WBTC_ARBITRUM, symbol: 'WBTC', name: 'Wrapped BTC', decimals: 8 },
  ],
};

// One order across every chain, like the registry's file.
const top: TopFile = {
  generatedAt: '',
  tokens: [
    { chainId: 1, address: USDC_ETHEREUM, symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { chainId: 1, address: USDCX_ETHEREUM, symbol: 'USDCX', name: 'Wrapped thing', decimals: 6 },
    { chainId: 42161, address: WBTC_ARBITRUM, symbol: 'WBTC', name: 'Wrapped BTC', decimals: 8 },
    { chainId: 42161, address: USDC_ARBITRUM, symbol: 'USDC', name: 'USD Coin', decimals: 6 },
  ],
};

describe('sources for a selected destination', () => {
  const sources = (destinationTokenAddress: string, sourceFile = ethereum) =>
    buildSourcesForDestination({
      sourceFile,
      destinationFile: arbitrumOne,
      destinationTokenAddress,
      hasLifi: false,
      top,
    });
  it('finds the actual canonical source for the exact selected destination', () => {
    expect(sources(USDC_E_ARBITRUM).map((option) => option.sourceToken.address)).toEqual([
      USDC_ETHEREUM,
    ]);
    expect(sources(USDC_E_ARBITRUM)[0]?.destinationToken.providers).toEqual(['canonical']);
  });
  it('does not turn symbol or counterpart matches into routes', () => {
    expect(sources(USDC_ARBITRUM)).toEqual([]);
  });
  it('keeps OFT deposit restrictions when changing the source', () => {
    expect(
      sources(USDC_E_ARBITRUM, {
        ...ethereum,
        tokens: ethereum.tokens.map((token) => ({ ...token, canonicalBlockedChainIds: [42161] })),
      }),
    ).toEqual([]);
  });
  it('uses the parent ERC20 for a custom gas native destination', () => {
    const options = buildSourcesForDestination({
      sourceFile: arbitrumOne,
      destinationFile: {
        generatedAt: '',
        chainId: 660279,
        parentChainId: 42161,
        tokens: [
          {
            address: NATIVE_TOKEN_ADDRESS,
            parentAddress: WBTC_ARBITRUM,
            symbol: 'GAS',
            name: 'Gas asset',
            decimals: 18,
          },
        ],
      },
      destinationTokenAddress: NATIVE_TOKEN_ADDRESS,
      hasLifi: false,
      top,
    });
    expect(options.map((option) => option.sourceToken.address)).toEqual([WBTC_ARBITRUM]);
  });
  it('requires LiFi support on both tokens and the forward pair', () => {
    const params = {
      ...withLifi({
        sourceFile: ethereum,
        destinationFile: arbitrumOne,
        lifi: { fromTokens: [USDC_ETHEREUM], toTokens: [USDC_ARBITRUM] },
      }),
      destinationTokenAddress: USDC_ARBITRUM,
      top,
    };
    expect(buildSourcesForDestination(params).map((option) => option.sourceToken.address)).toEqual([
      USDC_ETHEREUM,
    ]);
    expect(buildSourcesForDestination({ ...params, hasLifi: false })).toEqual([]);
  });
});

type LifiTokens = { fromTokens: string[]; toTokens: string[] };

// The files flag the tokens LiFi routes, and the index the pairs it connects.
function withLifi({
  sourceFile,
  destinationFile,
  lifi,
}: {
  sourceFile: RegistryChainFile;
  destinationFile: RegistryChainFile;
  lifi?: LifiTokens;
}) {
  const flag = (file: RegistryChainFile, addresses: string[]): RegistryChainFile => ({
    ...file,
    tokens: file.tokens.map((token) =>
      addresses.includes(token.address) ? { ...token, isLifi: true } : token,
    ),
  });
  return {
    sourceFile: flag(sourceFile, lifi?.fromTokens ?? []),
    destinationFile: flag(destinationFile, lifi?.toTokens ?? []),
    hasLifi: lifi !== undefined,
  };
}

const depositLifi: LifiTokens = {
  fromTokens: [NATIVE_TOKEN_ADDRESS, USDC_ETHEREUM],
  toTokens: [NATIVE_TOKEN_ADDRESS, USDC_ARBITRUM, WBTC_ARBITRUM],
};

const keys = (tokens: { chainId: number; address: string }[]) =>
  tokens.map((token) => `${token.chainId}:${token.address}`);

describe('searchChainFiles', () => {
  it('uses registry network names for server-side mixed and network-only search', () => {
    const chains = [
      { chainId: 1, name: 'Ethereum' },
      { chainId: 42161, name: 'Arbitrum One' },
    ];
    expect(
      searchChainFiles({ chainFiles: [ethereum, arbitrumOne], top, chains, query: 'ethereum' }),
    ).toHaveLength(3);
    expect(
      keys(
        searchChainFiles({
          chainFiles: [ethereum, arbitrumOne],
          top,
          chains,
          query: 'usdc arbitrum one',
        }),
      ),
    ).toEqual([`42161:${USDC_ARBITRUM}`, `42161:${USDC_E_ARBITRUM}`]);
  });
  it('ranks exact symbols, then prefixes, then names, then the rank', () => {
    expect(
      keys(searchChainFiles({ chainFiles: [ethereum, arbitrumOne], top, query: 'usdc' })),
    ).toEqual([
      `1:${USDC_ETHEREUM}`,
      `42161:${USDC_ARBITRUM}`,
      // A ranked token comes before the tokens outside the top file.
      `1:${USDCX_ETHEREUM}`,
      `42161:${USDC_E_ARBITRUM}`,
    ]);
    expect(
      keys(searchChainFiles({ chainFiles: [ethereum, arbitrumOne], top, query: 'wrapped' })),
    ).toEqual([`1:${USDCX_ETHEREUM}`, `42161:${WBTC_ARBITRUM}`]);
  });

  it('finds tokens outside the top list, and matches an address exactly', () => {
    const [usdcE] = searchChainFiles({
      chainFiles: [ethereum, arbitrumOne],
      top,
      query: USDC_E_ARBITRUM.toUpperCase().replace('0X', '0x'),
    });
    expect(usdcE).toMatchObject({ chainId: 42161, address: USDC_E_ARBITRUM });
  });

  it('stops at the limit', () => {
    expect(
      searchChainFiles({ chainFiles: [ethereum, arbitrumOne], top, query: 'usdc', limit: 2 }),
    ).toHaveLength(2);
  });
});

describe('buildDestinationOptions', () => {
  it('sorts by top-file rank like the source list, and defaults to the same token', () => {
    const { options, defaultToken, canonicalToken, sameAssetTokens, lifi } =
      buildDestinationOptions({
        ...withLifi({ sourceFile: ethereum, destinationFile: arbitrumOne, lifi: depositLifi }),
        top,
        sourceTokenAddress: USDC_ETHEREUM,
      });
    expect(options.map((option) => [option.address, option.providers])).toEqual([
      [WBTC_ARBITRUM, ['lifi']],
      [USDC_ARBITRUM, ['lifi']],
      [NATIVE_TOKEN_ADDRESS, ['lifi']],
      [USDC_E_ARBITRUM, ['canonical']],
    ]);
    expect(defaultToken?.address).toBe(USDC_ARBITRUM);
    expect(canonicalToken?.address).toBe(USDC_E_ARBITRUM);
    expect(defaultToken?.isCounterpart).toBe(true);
    expect(canonicalToken?.isCounterpart).toBeUndefined();
    // The selection lists the same asset by name and covers the other LiFi tokens with the flag.
    expect(sameAssetTokens.map((option) => option.address)).toEqual([
      USDC_ARBITRUM,
      USDC_E_ARBITRUM,
    ]);
    expect(lifi).toBe(true);
  });

  it('ignores the LiFi flags on a pair that LiFi does not connect', () => {
    const { options, lifi } = buildDestinationOptions({
      ...withLifi({ sourceFile: ethereum, destinationFile: arbitrumOne, lifi: depositLifi }),
      hasLifi: false,
      top,
      sourceTokenAddress: USDC_ETHEREUM,
    });
    expect(options.map((option) => [option.address, option.providers])).toEqual([
      [USDC_E_ARBITRUM, ['canonical']],
    ]);
    expect(lifi).toBe(false);
  });

  it('withdraws to the parent token and sends Ether to Ether', () => {
    const build = (sourceTokenAddress: string) =>
      buildDestinationOptions({
        sourceFile: arbitrumOne,
        destinationFile: ethereum,
        hasLifi: false,
        top,
        sourceTokenAddress,
      }).options;
    expect(build(USDC_E_ARBITRUM).map((option) => option.address)).toEqual([USDC_ETHEREUM]);
    expect(build(NATIVE_TOKEN_ADDRESS)).toMatchObject([
      { address: NATIVE_TOKEN_ADDRESS, providers: ['canonical'] },
    ]);
    expect(build(WBTC_ARBITRUM)).toEqual([]);
  });
});

describe('buildDestinationOptions policy', () => {
  const USDC_ROBINHOOD = '0x80e0e24718dbfcad49ecaa6f1e6c89a190586ca8';
  const USDT_ETHEREUM = '0xdac17f958d2ee523a2206206994597c13d831ec7';
  const USDT0_ARBITRUM = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9';
  const PYUSD_ETHEREUM = '0x6c3ea9036406852006290770bedfcaba0e23a0e8';
  const PYUSD_CANONICAL_ARBITRUM = '0x327006c8712fe0abdbbd55b7999db39b0967342e';
  const PYUSD_ARBITRUM = '0x46850ad61c2b7d64d08c9c754f45254596696984';
  const APE_ARBITRUM = '0x7f9fbf9bdd3f4105c478b996b648fe6e828a1e98';

  const token = (address: string, symbol: string, parentAddress?: string) => ({
    address,
    symbol,
    name: symbol,
    decimals: 6,
    ...(parentAddress ? { parentAddress } : {}),
  });
  const chainFile = (
    chainId: number,
    parentChainId: number | undefined,
    tokens: RegistryChainFile['tokens'],
  ): RegistryChainFile => ({
    generatedAt: '',
    chainId,
    ...(parentChainId === undefined ? {} : { parentChainId }),
    tokens,
  });
  const build = ({
    sourceFile,
    destinationFile,
    lifi,
    sourceTokenAddress,
  }: {
    sourceFile: RegistryChainFile;
    destinationFile: RegistryChainFile;
    lifi?: LifiTokens;
    sourceTokenAddress: string;
  }) =>
    buildDestinationOptions({
      ...withLifi({ sourceFile, destinationFile, lifi }),
      top,
      sourceTokenAddress,
    });

  const ethereumTokens = chainFile(1, undefined, [
    token(NATIVE_TOKEN_ADDRESS, 'ETH'),
    token(USDC_ETHEREUM, 'USDC'),
    token(USDT_ETHEREUM, 'USDT'),
    token(PYUSD_ETHEREUM, 'PYUSD'),
  ]);
  const robinhood = chainFile(4663, 1, [
    token(NATIVE_TOKEN_ADDRESS, 'ETH'),
    token(USDC_ROBINHOOD, 'USDC', USDC_ETHEREUM),
  ]);

  it('drops a source token that the pair blocks', () => {
    expect(
      build({
        sourceFile: ethereumTokens,
        destinationFile: robinhood,
        lifi: { fromTokens: [USDC_ETHEREUM], toTokens: [USDC_ROBINHOOD] },
        sourceTokenAddress: USDC_ETHEREUM,
      }).options,
    ).toEqual([]);
  });

  it('drops the LiFi routes that the pair blocks, and keeps the canonical one', () => {
    const { options } = build({
      sourceFile: robinhood,
      destinationFile: ethereumTokens,
      lifi: { fromTokens: [USDC_ROBINHOOD], toTokens: [USDC_ETHEREUM, NATIVE_TOKEN_ADDRESS] },
      sourceTokenAddress: USDC_ROBINHOOD,
    });
    expect(options.map((option) => [option.address, option.providers])).toEqual([
      [USDC_ETHEREUM, ['canonical']],
    ]);
  });

  it('drops a canonical deposit that the OFT block lists, except for an exemption', () => {
    const blocked = (address: string) => ({
      ...ethereum,
      tokens: ethereum.tokens.map((token) =>
        token.address === address ? { ...token, canonicalBlockedChainIds: [42161] } : token,
      ),
    });
    const withdrawalTarget = {
      ...arbitrumOne,
      tokens: [
        ...arbitrumOne.tokens,
        {
          address: PYUSD_CANONICAL_ARBITRUM,
          symbol: 'PYUSD',
          name: 'PayPal USD',
          decimals: 6,
          parentAddress: PYUSD_ETHEREUM,
        },
      ],
    };
    const ethereumWithPyusd = {
      ...ethereum,
      tokens: [
        ...ethereum.tokens,
        { address: PYUSD_ETHEREUM, symbol: 'PYUSD', name: 'PayPal USD', decimals: 6 },
      ],
    };
    const canonicalOf = (sourceFile: RegistryChainFile, sourceTokenAddress: string) =>
      buildDestinationOptions({
        sourceFile,
        destinationFile: withdrawalTarget,
        hasLifi: false,
        top,
        sourceTokenAddress,
      }).canonicalToken?.address;

    expect(canonicalOf(ethereum, USDC_ETHEREUM)).toBe(USDC_E_ARBITRUM);
    expect(canonicalOf(blocked(USDC_ETHEREUM), USDC_ETHEREUM)).toBeUndefined();
    // PYUSD's canonical deposit to Arbitrum One is exempt.
    const blockedPyusd = {
      ...ethereumWithPyusd,
      tokens: ethereumWithPyusd.tokens.map((token) =>
        token.address === PYUSD_ETHEREUM ? { ...token, canonicalBlockedChainIds: [42161] } : token,
      ),
    };
    expect(canonicalOf(blockedPyusd, PYUSD_ETHEREUM)).toBe(PYUSD_CANONICAL_ARBITRUM);
  });

  it('adds the LayerZero route', () => {
    const { options, defaultToken } = build({
      sourceFile: ethereumTokens,
      destinationFile: chainFile(42161, 1, [
        token(NATIVE_TOKEN_ADDRESS, 'ETH'),
        token(USDT0_ARBITRUM, 'USDT0'),
      ]),
      lifi: { fromTokens: [USDT_ETHEREUM], toTokens: [NATIVE_TOKEN_ADDRESS, USDT0_ARBITRUM] },
      sourceTokenAddress: USDT_ETHEREUM,
    });
    expect(options.map((option) => [option.address, option.providers])).toEqual([
      [NATIVE_TOKEN_ADDRESS, ['lifi']],
      [USDT0_ARBITRUM, ['layerzero', 'lifi']],
    ]);
    expect(defaultToken?.address).toBe(USDT0_ARBITRUM);
  });

  it("defaults to the pair's override", () => {
    const { options, defaultToken } = build({
      sourceFile: ethereumTokens,
      destinationFile: chainFile(42161, 1, [
        token(PYUSD_CANONICAL_ARBITRUM, 'PYUSD', PYUSD_ETHEREUM),
        token(PYUSD_ARBITRUM, 'PYUSD'),
      ]),
      lifi: { fromTokens: [PYUSD_ETHEREUM], toTokens: [PYUSD_ARBITRUM] },
      sourceTokenAddress: PYUSD_ETHEREUM,
    });
    expect(options.map((option) => option.address)).toEqual([
      PYUSD_CANONICAL_ARBITRUM,
      PYUSD_ARBITRUM,
    ]);
    expect(defaultToken?.address).toBe(PYUSD_ARBITRUM);
  });

  it('defaults to the picked token over the override', () => {
    const { defaultToken } = buildDestinationOptions({
      ...withLifi({
        sourceFile: ethereumTokens,
        destinationFile: chainFile(42161, 1, [
          token(PYUSD_CANONICAL_ARBITRUM, 'PYUSD', PYUSD_ETHEREUM),
          token(PYUSD_ARBITRUM, 'PYUSD'),
        ]),
        lifi: { fromTokens: [PYUSD_ETHEREUM], toTokens: [PYUSD_ARBITRUM] },
      }),
      top,
      sourceTokenAddress: PYUSD_ETHEREUM,
      preferredAddress: PYUSD_CANONICAL_ARBITRUM,
    });
    expect(defaultToken?.address).toBe(PYUSD_CANONICAL_ARBITRUM);
  });

  it('ignores a picked token that the source cannot reach', () => {
    const { defaultToken } = buildDestinationOptions({
      ...withLifi({
        sourceFile: ethereumTokens,
        destinationFile: chainFile(42161, 1, [token(PYUSD_ARBITRUM, 'PYUSD')]),
        lifi: { fromTokens: [PYUSD_ETHEREUM], toTokens: [PYUSD_ARBITRUM] },
      }),
      top,
      sourceTokenAddress: PYUSD_ETHEREUM,
      preferredAddress: USDT0_ARBITRUM,
    });
    expect(defaultToken?.address).toBe(PYUSD_ARBITRUM);
  });

  it('defaults to the canonical token, then the same asset through LiFi, then the native token', () => {
    const DAI_ETHEREUM = '0x6b175474e89094c44da98b954eedeac495271d0f';
    const DAI_ARBITRUM_CANONICAL = '0x00000000000000000000000000000000000000d1';
    const DAI_ARBITRUM_LIFI = '0x00000000000000000000000000000000000000d2';
    const OTHER_ETHEREUM = '0x00000000000000000000000000000000000000d3';
    const source = chainFile(1, undefined, [
      token(NATIVE_TOKEN_ADDRESS, 'ETH'),
      { ...token(DAI_ETHEREUM, 'DAI'), counterparts: { '42161': DAI_ARBITRUM_LIFI } },
      { ...token(OTHER_ETHEREUM, 'OTHER'), counterparts: { '42161': DAI_ARBITRUM_LIFI } },
    ]);
    const arbitrum = chainFile(42161, 1, [
      token(NATIVE_TOKEN_ADDRESS, 'ETH'),
      token(DAI_ARBITRUM_CANONICAL, 'DAI', DAI_ETHEREUM),
      token(DAI_ARBITRUM_LIFI, 'DAI'),
    ]);
    const defaultFor = (sourceTokenAddress: string, toTokens: string[]) =>
      build({
        sourceFile: source,
        destinationFile: arbitrum,
        lifi: { fromTokens: [DAI_ETHEREUM, OTHER_ETHEREUM], toTokens },
        sourceTokenAddress,
      }).defaultToken?.address;
    expect(defaultFor(DAI_ETHEREUM, [DAI_ARBITRUM_LIFI, NATIVE_TOKEN_ADDRESS])).toBe(
      DAI_ARBITRUM_CANONICAL,
    );
    expect(defaultFor(OTHER_ETHEREUM, [DAI_ARBITRUM_LIFI, NATIVE_TOKEN_ADDRESS])).toBe(
      DAI_ARBITRUM_LIFI,
    );
    expect(defaultFor(OTHER_ETHEREUM, [NATIVE_TOKEN_ADDRESS])).toBe(NATIVE_TOKEN_ADDRESS);
  });

  it('sends the gas token, not Ether, to the native token of a custom gas token chain', () => {
    const arbitrum = chainFile(42161, 1, [
      token(NATIVE_TOKEN_ADDRESS, 'ETH'),
      token(APE_ARBITRUM, 'APE'),
    ]);
    const apeChain = chainFile(33139, 42161, [token(NATIVE_TOKEN_ADDRESS, 'APE', APE_ARBITRUM)]);
    const deposit = (sourceTokenAddress: string) =>
      build({ sourceFile: arbitrum, destinationFile: apeChain, sourceTokenAddress }).options;

    expect(deposit(APE_ARBITRUM).map((option) => option.address)).toEqual([NATIVE_TOKEN_ADDRESS]);
    expect(deposit(NATIVE_TOKEN_ADDRESS)).toEqual([]);
    expect(
      build({
        sourceFile: apeChain,
        destinationFile: arbitrum,
        sourceTokenAddress: NATIVE_TOKEN_ADDRESS,
      }).options.map((option) => option.address),
    ).toEqual([APE_ARBITRUM]);
  });
});

describe('native-only pairs', () => {
  const DAI_ETHEREUM = '0x6b175474e89094c44da98b954eedeac495271d0f';
  const DAI_NOVA = '0x00000000000000000000000000000000000000d1';
  const source: RegistryChainFile = {
    generatedAt: '',
    chainId: 1,
    tokens: [
      { address: NATIVE_TOKEN_ADDRESS, symbol: 'ETH', name: 'Ether', decimals: 18, isLifi: true },
      { address: DAI_ETHEREUM, symbol: 'DAI', name: 'Dai', decimals: 18, isLifi: true },
    ],
  };
  const nova: RegistryChainFile = {
    generatedAt: '',
    chainId: 42170,
    parentChainId: 1,
    tokens: [
      { address: NATIVE_TOKEN_ADDRESS, symbol: 'ETH', name: 'Ether', decimals: 18, isLifi: true },
      {
        address: DAI_NOVA,
        symbol: 'DAI',
        name: 'Dai',
        decimals: 18,
        parentAddress: DAI_ETHEREUM,
        isLifi: true,
      },
    ],
  };
  const build = (sourceTokenAddress: string) =>
    buildDestinationOptions({
      sourceFile: source,
      destinationFile: nova,
      hasLifi: true,
      top,
      sourceTokenAddress,
    });

  it('only lets ETH from Ethereum reach ETH on Nova', () => {
    const eth = build(NATIVE_TOKEN_ADDRESS);
    expect(eth.options.map((option) => option.address)).toEqual([NATIVE_TOKEN_ADDRESS]);
    expect(eth.lifi).toBe(false);
    expect(build(DAI_ETHEREUM).options).toEqual([]);
  });

  it('still withdraws every token from Nova', () => {
    const dai = buildDestinationOptions({
      sourceFile: nova,
      destinationFile: source,
      hasLifi: true,
      top,
      sourceTokenAddress: DAI_NOVA,
    });
    expect(dai.options.find((option) => option.address === DAI_ETHEREUM)?.providers).toContain(
      'canonical',
    );
    expect(dai.lifi).toBe(true);
  });
});

describe('withDefault', () => {
  const option = (address: string, extra: object = {}) => ({
    chainId: 42161,
    address,
    symbol: 'T',
    name: 'T',
    decimals: 18,
    providers: ['canonical' as const],
    ...extra,
  });
  const CANONICAL = '0x00000000000000000000000000000000000000c1';
  const COUNTERPART = '0x00000000000000000000000000000000000000c2';

  it('prefers the LiFi counterpart to a canonical child that does not exist yet', () => {
    const counterpart = option(COUNTERPART, { providers: ['lifi'], isCounterpart: true });
    const chain = (canonical: ReturnType<typeof option>) => ({
      options: [canonical, counterpart],
      lifi: true,
      canonicalAddress: CANONICAL,
      counterpartAddress: COUNTERPART,
    });
    expect(
      withDefault(chain(option(CANONICAL, { isUndeployed: true }))).defaultToken?.address,
    ).toBe(COUNTERPART);
    expect(withDefault(chain(option(CANONICAL))).defaultToken?.address).toBe(CANONICAL);
  });
});

describe('isBatchDeposit', () => {
  const ARB_ETHEREUM = '0xb50721bcf8d664c30412cfbc6cf7a15145234ad1';
  const ARB_ARBITRUM = '0x912ce59144191c1204e64559fe8253a0e49e6548';
  const canonical = (address: string) => ({
    chainId: 42161,
    address,
    symbol: 'T',
    name: 'T',
    decimals: 18,
    providers: ['canonical' as const],
  });
  const fileToken = (address: string, extra: object = {}) => ({
    address,
    symbol: 'T',
    name: 'T',
    decimals: 18,
    ...extra,
  });
  const check = (overrides: Partial<Parameters<typeof isBatchDeposit>[0]>) =>
    isBatchDeposit({
      sourceChainId: 1,
      sourceToken: fileToken(ARB_ETHEREUM),
      destinationChainId: 42161,
      destinationToken: canonical(ARB_ARBITRUM),
      disabledFeatures: [],
      ...overrides,
    });

  it('allows a canonical ERC-20 deposit', () => {
    expect(check({})).toBe(true);
  });

  it('allows a deposit to a chain with a custom gas token', () => {
    expect(
      check({
        sourceChainId: 42161,
        sourceToken: fileToken(ARB_ARBITRUM),
        destinationChainId: 660279,
        destinationToken: {
          ...canonical('0x00000000000000000000000000000000000000a1'),
          chainId: 660279,
        },
      }),
    ).toBe(true);
  });

  it('refuses native tokens, native USDC, OFTs, withdrawals, LiFi routes and the disabled feature', () => {
    expect(check({ sourceToken: fileToken(NATIVE_TOKEN_ADDRESS) })).toBe(false);
    expect(check({ sourceToken: fileToken(USDC_ETHEREUM) })).toBe(false);
    expect(
      check({ sourceToken: fileToken(ARB_ETHEREUM, { canonicalBlockedChainIds: [42161] }) }),
    ).toBe(false);
    expect(
      check({ sourceChainId: 42161, destinationChainId: 1, sourceToken: fileToken(ARB_ARBITRUM) }),
    ).toBe(false);
    expect(check({ destinationToken: { ...canonical(ARB_ARBITRUM), providers: ['lifi'] } })).toBe(
      false,
    );
    expect(check({ disabledFeatures: ['batch-transfers'] })).toBe(false);
  });
});

describe('withImportedTokens', () => {
  const IMPORTED_ETHEREUM = '0x00000000000000000000000000000000000000f1';
  const IMPORTED_ARBITRUM = '0x00000000000000000000000000000000000000f2';
  const importedToken = (chainId: number, address: string): Token => ({
    id: toTokenId(chainId, address),
    chainId,
    address: address as Token['address'],
    symbol: 'NEW',
    name: 'New token',
    decimals: 18,
  });
  const deposit = {
    sourceToken: importedToken(1, IMPORTED_ETHEREUM),
    destinationToken: importedToken(42161, IMPORTED_ARBITRUM),
  };

  it('adds a deposit route that the destination options pick up', () => {
    const files = withImportedTokens({
      sourceFile: ethereum,
      destinationFile: arbitrumOne,
      imported: deposit,
    });
    const { options, defaultToken } = buildDestinationOptions({
      ...files,
      hasLifi: false,
      top,
      sourceTokenAddress: IMPORTED_ETHEREUM,
    });
    expect(options.map((option) => [option.address, option.providers])).toEqual([
      [IMPORTED_ARBITRUM, ['canonical']],
    ]);
    expect(defaultToken?.address).toBe(IMPORTED_ARBITRUM);
  });

  it('adds a withdrawal route, and keeps the metadata of a token a file already has', () => {
    const files = withImportedTokens({
      sourceFile: arbitrumOne,
      destinationFile: ethereum,
      imported: {
        sourceToken: importedToken(42161, IMPORTED_ARBITRUM),
        destinationToken: importedToken(1, USDC_ETHEREUM),
      },
    });
    expect(files.sourceFile.tokens.at(-1)).toMatchObject({
      address: IMPORTED_ARBITRUM,
      parentAddress: USDC_ETHEREUM,
    });
    expect(
      files.destinationFile.tokens.find((token) => token.address === USDC_ETHEREUM),
    ).toMatchObject({
      symbol: 'USDC',
      counterparts: { '42161': USDC_ARBITRUM },
    });
    expect(files.destinationFile.tokens).toHaveLength(ethereum.tokens.length);
  });
});

describe('toHeldTokens', () => {
  it('keeps the tokens with a balance, outside the top file too', () => {
    expect(toHeldTokens({ chainFile: arbitrumOne, balances: [0n, 5n, 7n, 0n] })).toEqual([
      expect.objectContaining({ address: USDC_ARBITRUM, balance: '5' }),
      expect.objectContaining({ address: USDC_E_ARBITRUM, balance: '7' }),
    ]);
  });
});

describe('mergeChainFileParts', () => {
  const part = (chainId: number, symbols: string[]): RegistryChainFile => ({
    generatedAt: '',
    chainId,
    tokens: symbols.map((symbol, position) => ({
      address: `0x${String(position).padStart(40, '0')}`,
      symbol,
      name: symbol,
      decimals: 18,
    })),
  });

  it('reads the parts of a chain file as one chain, in order', () => {
    const merged = mergeChainFileParts(1, [part(1, ['ETH', 'USDC']), part(1, ['WBTC'])]);
    expect(merged.tokens.map((token) => token.symbol)).toEqual(['ETH', 'USDC', 'WBTC']);
  });

  it('rejects a part from another chain', () => {
    expect(() => mergeChainFileParts(1, [part(1, ['ETH']), part(42161, ['ARB'])])).toThrow();
  });
});

describe('getDestinationProviders', () => {
  const usdcE = {
    chainId: 42161,
    address: USDC_E_ARBITRUM,
    symbol: 'USDC.e',
    name: 'Bridged USDC',
    decimals: 6,
    providers: ['canonical' as const],
  };
  const chains: DestinationChain[] = [
    { chainId: 42161, defaultToken: usdcE, tokens: [usdcE], lifi: true },
    { chainId: 42170, defaultToken: { ...usdcE, chainId: 42170 }, tokens: [], lifi: false },
  ];

  it('reads the providers of a listed same-asset token', () => {
    expect(getDestinationProviders(chains, usdcE)).toEqual(['canonical']);
  });

  it('reaches any LiFi token on a chain with the LiFi flag', () => {
    expect(
      getDestinationProviders(chains, { chainId: 42161, address: WBTC_ARBITRUM, isLifi: true }),
    ).toEqual(['lifi']);
  });

  it('does not reach a token that LiFi does not route, or a chain without the flag', () => {
    expect(getDestinationProviders(chains, { chainId: 42161, address: WBTC_ARBITRUM })).toBe(
      undefined,
    );
    expect(
      getDestinationProviders(chains, { chainId: 42170, address: WBTC_ARBITRUM, isLifi: true }),
    ).toBe(undefined);
    expect(
      getDestinationProviders(chains, { chainId: 10, address: WBTC_ARBITRUM, isLifi: true }),
    ).toBe(undefined);
  });
});

describe('getNetworkReach', () => {
  const token = {
    chainId: 42161,
    address: USDC_E_ARBITRUM,
    symbol: 'USDC.e',
    name: 'Bridged USDC',
    decimals: 6,
  };
  const canonical = { ...token, providers: ['canonical' as const] };
  const counterpart = {
    ...token,
    chainId: 10,
    providers: ['lifi' as const],
    isCounterpart: true as const,
  };
  const swap = { ...token, chainId: 8453, address: WBTC_ARBITRUM, providers: ['lifi' as const] };
  const chains: DestinationChain[] = [
    { chainId: 42161, defaultToken: canonical, tokens: [canonical], lifi: true },
    { chainId: 10, defaultToken: counterpart, tokens: [counterpart], lifi: true },
    { chainId: 8453, defaultToken: swap, tokens: [swap], lifi: true },
  ];

  it('reaches a network with a canonical, LayerZero, or counterpart token as the same asset', () => {
    expect(getNetworkReach(chains, 42161)).toBe('sameAsset');
    expect(getNetworkReach(chains, 10)).toBe('sameAsset');
  });

  it('reaches a network with only LiFi swaps to other tokens by swap', () => {
    expect(getNetworkReach(chains, 8453)).toBe('swap');
  });

  it('does not reach a network missing from the selection', () => {
    expect(getNetworkReach(chains, 660279)).toBe('none');
  });
});

describe('old links', () => {
  const USDC_ETHEREUM = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const USDCE_ARBITRUM_ONE = '0xff970a61a04b1ca14834a43f5de4533ebddb5cc8';
  const arbitrumOne: RegistryChainFile = {
    generatedAt: '',
    chainId: 42161,
    parentChainId: 1,
    tokens: [
      {
        address: USDCE_ARBITRUM_ONE,
        symbol: 'USDC.e',
        name: 'Bridged USDC',
        decimals: 6,
        parentAddress: USDC_ETHEREUM,
      },
    ],
  };

  it('reads a token by its own address first', () => {
    expect(findLinkedToken(arbitrumOne, USDCE_ARBITRUM_ONE)?.address).toBe(USDCE_ARBITRUM_ONE);
  });

  it('reads a canonical child token by its parent-chain address', () => {
    expect(findLinkedToken(arbitrumOne, USDC_ETHEREUM)?.address).toBe(USDCE_ARBITRUM_ONE);
  });

  it('does not match parent addresses on a chain without a parent', () => {
    expect(
      findLinkedToken({ ...arbitrumOne, parentChainId: undefined }, USDC_ETHEREUM),
    ).toBeUndefined();
  });
});
