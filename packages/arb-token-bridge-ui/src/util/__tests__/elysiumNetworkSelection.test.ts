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
    ...(await import('../queryParamUtils')),
    ...(await import('../../wallet/ecosystems')),
  };
}

describe.sequential('Elysium network selection', () => {
  it('hides Elysium while the flag is off', async () => {
    const modules = await loadWithElysiumFlag(false);
    expect(modules.isSupportedChainId(ChainId.Elysium)).toBe(false);
    expect(modules.decodeChainQueryParam('elysium')).toBeUndefined();
    expect(modules.decodeChainQueryParam(String(ChainId.Elysium))).toBeUndefined();
    // Still LiFi-only, so code that reads an old Elysium transfer treats it as one
    expect(modules.isLifiOnlyChain(ChainId.Elysium)).toBe(true);
  });

  it('offers Elysium while the flag is on', async () => {
    const modules = await loadWithElysiumFlag(true);
    expect(modules.isSupportedChainId(ChainId.Elysium)).toBe(true);
    expect(modules.decodeChainQueryParam('elysium')).toBe(ChainId.Elysium);
  });
});
