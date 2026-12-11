import { describe, expect, it, vi } from 'vitest';

import { trackEvent } from '../../../util/AnalyticsUtils';
import type { WalletEcosystem } from '../../../wallet/types';
import { DestinationAddressErrors } from '../CustomDestinationAddressInput';
import { getDestinationAddressError } from './useDestinationAddressError';

const DENYLISTED_ADDRESS = '0x52908400098527886e0f7030069857d2e4169ee7';
const FLAGGED_EVM_ADDRESS = '0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359';
const FLAGGED_SOLANA_ADDRESS = 'So11111111111111111111111111111111111111112';

vi.mock('../../../util/AddressUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../util/AddressUtils')>()),
  // Keyed on the argument, so concurrent tests can't consume each other's mock values
  addressIsDenylisted: vi.fn(async (address: string) => address === DENYLISTED_ADDRESS),
}));
vi.mock('../../../util/AnalyticsUtils', () => ({ trackEvent: vi.fn() }));
vi.mock('../../../hooks/useAccountIsBlocked', () => ({
  isBlocked: vi.fn(async (address: string) =>
    [FLAGGED_EVM_ADDRESS, FLAGGED_SOLANA_ADDRESS].includes(address),
  ),
}));
vi.mock('../../../wallet/ecosystems/solana', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../wallet/ecosystems/solana')>();
  actual.solanaEcosystem.isEnabled = () => true;
  return actual;
});

const SOLANA_ADDRESS = 'Hgw1pNJDYm5NbMheUHFNniiqtncor73swrH4RSN9APu5';

describe('getDestinationAddressError', () => {
  it.each<[string, string, WalletEcosystem, DestinationAddressErrors | null]>([
    ['lowercase EVM', '0x1111111111111111111111111111111111111111', 'evm', null],
    ['checksummed EVM', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', 'evm', null],
    [
      'EVM with a bad checksum',
      '0x52908400098527886e0F7030069857D2E4169EE7',
      'evm',
      DestinationAddressErrors.INVALID_ADDRESS,
    ],
    [
      'unprefixed EVM hex',
      '1111111111111111111111111111111111111111',
      'evm',
      DestinationAddressErrors.INVALID_ADDRESS,
    ],
    ['Solana on an EVM chain', SOLANA_ADDRESS, 'evm', DestinationAddressErrors.INVALID_ADDRESS],
    ['Solana', SOLANA_ADDRESS, 'solana', null],
    [
      'EVM on Solana',
      '0x1111111111111111111111111111111111111111',
      'solana',
      DestinationAddressErrors.INVALID_ADDRESS,
    ],
    [
      'checksummed denylisted EVM',
      '0x52908400098527886E0F7030069857D2E4169EE7',
      'evm',
      DestinationAddressErrors.DENYLISTED_ADDRESS,
    ],
    [
      'checksummed EVM flagged by risk screening',
      '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
      'evm',
      DestinationAddressErrors.BLOCKED_ADDRESS,
    ],
    [
      'Solana flagged by risk screening',
      FLAGGED_SOLANA_ADDRESS,
      'solana',
      DestinationAddressErrors.BLOCKED_ADDRESS,
    ],
  ])('%s', async (_, destinationAddress, destinationEcosystem, expected) => {
    expect(
      await getDestinationAddressError({
        destinationAddress,
        isSenderSmartContractWallet: false,
        isRecipientAddressRequired: false,
        destinationEcosystem,
      }),
    ).toBe(expected);
  });

  it('reports only addresses flagged by risk screening', async () => {
    const params = {
      isSenderSmartContractWallet: false,
      isRecipientAddressRequired: false,
      destinationEcosystem: 'solana',
    } as const;
    await getDestinationAddressError({ ...params, destinationAddress: SOLANA_ADDRESS });
    expect(trackEvent).not.toHaveBeenCalledWith('Destination Address Block', {
      address: SOLANA_ADDRESS,
    });

    await getDestinationAddressError({ ...params, destinationAddress: FLAGGED_SOLANA_ADDRESS });
    expect(trackEvent).toHaveBeenCalledWith('Destination Address Block', {
      address: FLAGGED_SOLANA_ADDRESS,
    });
  });

  it.each([
    {
      isSenderSmartContractWallet: true,
      isRecipientAddressRequired: false,
      expected: DestinationAddressErrors.REQUIRED_ADDRESS,
    },
    {
      isSenderSmartContractWallet: false,
      isRecipientAddressRequired: true,
      expected: DestinationAddressErrors.REQUIRED_ADDRESS,
    },
    { isSenderSmartContractWallet: false, isRecipientAddressRequired: false, expected: null },
  ])(
    'returns $expected without an address (smart contract wallet: $isSenderSmartContractWallet, recipient required: $isRecipientAddressRequired)',
    async ({ expected, ...params }) => {
      expect(await getDestinationAddressError({ ...params, destinationEcosystem: 'evm' })).toBe(
        expected,
      );
    },
  );
});
