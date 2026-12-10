import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { createWalletTestWrapper } from '../../test-utils/wallet-test-wrapper';
import type { SolanaAddress } from '../../util/AddressUtils';
import { defaultWalletContextValue } from '../WalletContext';
import type { EvmWalletHandle, SolanaWalletHandle } from '../types';
import { useWalletForChain, useWallets, useWalletForEcosystem } from './useWallets';

const evm: EvmWalletHandle = {
  ecosystem: 'evm',
  account: {
    ecosystem: 'evm',
    address: '0x1234567890123456789012345678901234567890',
    chainId: 42161,
    status: 'connected',
  },
  isConnected: true,
  disconnect: async () => {},
  signer: defaultWalletContextValue.evm.signer,
};
const solana: SolanaWalletHandle = {
  ecosystem: 'solana',
  account: {
    ecosystem: 'solana',
    address: 'So11111111111111111111111111111111111111112' as SolanaAddress,
    status: 'connected',
  },
  isConnected: true,
  disconnect: async () => {},
  signer: defaultWalletContextValue.solana.signer,
};
describe('useWallets', () => {
  afterEach(cleanup);
  it('returns the same injected EVM handle for both sides without Reown providers', () => {
    const { result } = renderHook(() => useWallets(), {
      wrapper: createWalletTestWrapper({
        wallets: { evm, solana },
        query: { sourceChain: 42161, destinationChain: 1 },
      }),
    });
    expect(result.current.sourceWallet).toBe(evm);
    expect(result.current.destinationWallet).toBe(evm);
  });
  it('selects a wallet from the requested chain', () => {
    const { result } = renderHook(() => useWalletForChain(1151111081099710), {
      wrapper: createWalletTestWrapper({
        wallets: { evm, solana },
        query: { sourceChain: 42161, destinationChain: 1 },
      }),
    });
    expect(result.current).toBe(solana);
  });
  it('allows each ecosystem to be injected through the combined context', () => {
    const { result } = renderHook(
      () => ({ evm: useWalletForEcosystem('evm'), solana: useWalletForEcosystem('solana') }),
      {
        wrapper: createWalletTestWrapper({
          wallets: { evm, solana },
          query: { sourceChain: 42161, destinationChain: 1 },
        }),
      },
    );
    expect(result.current.evm).toBe(evm);
    expect(result.current.solana).toBe(solana);
  });
  it('returns disconnected defaults outside a provider', () => {
    const { result } = renderHook(() => useWallets(), {
      wrapper: createWalletTestWrapper({ query: { sourceChain: 42161, destinationChain: 1 } }),
    });
    expect(result.current.sourceWallet).toBe(defaultWalletContextValue.evm);
    expect(result.current.destinationWallet).toBe(defaultWalletContextValue.evm);
    expect(result.current.sourceWallet.isConnected).toBe(false);
  });
});
