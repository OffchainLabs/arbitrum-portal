import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChainId } from '../../types/ChainId';

afterEach(() => {
  vi.unstubAllEnvs();
});

// Some modules read the flag when they load, so each test loads fresh modules
async function loadWithElysiumFlag(enabled: boolean) {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_FEATURE_FLAG_ELYSIUM_ENABLED', String(enabled));
  return {
    ...(await import('../chainUtils')),
    ...(await import('../networks')),
    ...(await import('../queryParamUtils')),
    ...(await import('../../app/api/crosschain-transfers/constants')),
    ...(await import('../../wallet/ecosystems')),
    ...(await import('../txHistoryRoutes')),
  };
}

describe.sequential('Elysium network selection', () => {
  it('hides Elysium while the flag is off', async () => {
    const modules = await loadWithElysiumFlag(false);
    expect(modules.isSupportedChainId(ChainId.Elysium)).toBe(false);
    expect(modules.decodeChainQueryParam('elysium')).toBeUndefined();
    expect(modules.decodeChainQueryParam(String(ChainId.Elysium))).toBeUndefined();
    expect(modules.lifiDestinationChainIds[ChainId.Elysium]).toBeUndefined();
    for (const sourceChainId of [ChainId.Ethereum, ChainId.ArbitrumOne, ChainId.Base]) {
      expect(
        modules.getDestinationChainIds(sourceChainId, { includeLifiEnabledChainPairs: true }),
      ).not.toContain(ChainId.Elysium);
    }
    // Still LiFi-only, so code that reads an old Elysium transfer treats it as one
    expect(modules.isLifiOnlyChain(ChainId.Elysium)).toBe(true);
    // Past Elysium transfers stay in the history
    expect(
      modules
        .getTxHistoryRoutes({ isTestnetMode: false })
        .filter((route) => [route.parentChainId, route.childChainId].includes(ChainId.Elysium)),
    ).not.toHaveLength(0);
  });

  it('offers the Elysium pairs while the flag is on', async () => {
    const modules = await loadWithElysiumFlag(true);
    expect(modules.isSupportedChainId(ChainId.Elysium)).toBe(true);
    expect(modules.decodeChainQueryParam('elysium')).toBe(ChainId.Elysium);
    expect(
      modules.getDestinationChainIds(ChainId.Elysium, { includeLifiEnabledChainPairs: true }),
    ).toEqual(expect.arrayContaining([ChainId.Ethereum, ChainId.ArbitrumOne]));
    expect(
      modules.getDestinationChainIds(ChainId.Base, { includeLifiEnabledChainPairs: true }),
    ).toContain(ChainId.Elysium);
  });
});
