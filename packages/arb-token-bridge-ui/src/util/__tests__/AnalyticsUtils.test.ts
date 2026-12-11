import { constants } from 'ethers';
import { describe, expect, it } from 'vitest';

import { ChainId } from '../../types/ChainId';
import { SOLANA_NATIVE_TOKEN_ADDRESS } from '../../wallet/ecosystems/solana';
import { getLifiAssetType, getNativeAssetType } from '../AnalyticsUtils';
import { CommonAddress } from '../CommonAddressUtils';

describe('getLifiAssetType', () => {
  it('classifies non-zero-address LiFi tokens as ERC20', () => {
    expect(
      getLifiAssetType({
        tokenAddress: CommonAddress.Ethereum.USDC,
        chainId: ChainId.Ethereum,
      }),
    ).toBe('ERC20');
  });

  it('classifies zero-address ETH transfers routes as ETH', () => {
    expect(
      getLifiAssetType({
        tokenAddress: constants.AddressZero,
        chainId: ChainId.Ethereum,
      }),
    ).toBe('ETH');
  });

  it('classifies native SOL transfers as SOL', () => {
    expect(
      getLifiAssetType({
        tokenAddress: SOLANA_NATIVE_TOKEN_ADDRESS,
        chainId: ChainId.Solana,
      }),
    ).toBe('SOL');
  });

  it.each([
    [ChainId.Ethereum, 'ETH'],
    [ChainId.ArbitrumOne, 'ETH'],
    [ChainId.Solana, 'SOL'],
    [ChainId.Elysium, 'HYPE'],
    [ChainId.ApeChain, 'custom'],
    [ChainId.RobinhoodChain, 'ETH'],
  ])('reports the native currency of chain %s as %s', (chainId, assetType) => {
    expect(getNativeAssetType(chainId)).toBe(assetType);
  });

  it('classifies native HYPE transfers on Elysium as HYPE', () => {
    expect(
      getLifiAssetType({
        tokenAddress: constants.AddressZero,
        chainId: ChainId.Elysium,
      }),
    ).toBe('HYPE');
  });

  it('classifies native APE transfers on ApeChain as custom', () => {
    expect(
      getLifiAssetType({
        tokenAddress: constants.AddressZero,
        chainId: ChainId.ApeChain,
      }),
    ).toBe('custom');
  });

  it('classifies ApeChain custom native token addresses as ERC20', () => {
    expect(
      getLifiAssetType({
        tokenAddress: CommonAddress.ArbitrumOne.APE,
        chainId: ChainId.ApeChain,
      }),
    ).toBe('ERC20');
  });
});
