import { useContext } from 'react';

import { useNetworks } from '../../hooks/useNetworks';
import { WalletContext } from '../WalletContext';
import { getWalletEcosystem } from '../getWalletEcosystem';
import type { WalletEcosystem } from '../types';

export function useWalletForEcosystem<Ecosystem extends WalletEcosystem>(ecosystem: Ecosystem) {
  return useContext(WalletContext)[ecosystem];
}

export function useWalletForChain(chainId: number) {
  return useWalletForEcosystem(getWalletEcosystem(chainId));
}

export function useWallets() {
  const [{ sourceChain, destinationChain }] = useNetworks();
  const wallets = useContext(WalletContext);

  return {
    sourceWallet: wallets[getWalletEcosystem(sourceChain.id)],
    destinationWallet: wallets[getWalletEcosystem(destinationChain.id)],
  };
}
