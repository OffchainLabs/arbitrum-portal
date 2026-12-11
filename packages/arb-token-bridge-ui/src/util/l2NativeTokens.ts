import { ContractStorage, ERC20BridgeToken } from '../hooks/arbTokenBridge.types';
import { ChainId } from '../types/ChainId';
import { ARB_ONE_NATIVE_USDC_TOKEN, ARB_SEPOLIA_NATIVE_USDC_TOKEN } from './TokenSelectionUtils';

export const L2_NATIVE_TOKENS_BY_CHAIN: Record<number, ContractStorage<ERC20BridgeToken>> = {
  [ChainId.ArbitrumOne]: {
    [ARB_ONE_NATIVE_USDC_TOKEN.address]: ARB_ONE_NATIVE_USDC_TOKEN,
  },
  [ChainId.ArbitrumSepolia]: {
    [ARB_SEPOLIA_NATIVE_USDC_TOKEN.address]: ARB_SEPOLIA_NATIVE_USDC_TOKEN,
  },
};
