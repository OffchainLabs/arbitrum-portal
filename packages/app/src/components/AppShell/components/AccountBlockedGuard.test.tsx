// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AccountBlockedGuard } from './AccountBlockedGuard';

const useAccountIsBlockedMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/bridge',
}));

vi.mock('@/bridge/hooks/useAccountIsBlocked', () => ({
  useAccountIsBlocked: () => useAccountIsBlockedMock(),
}));

describe('AccountBlockedGuard', () => {
  it('renders children when no wallet is blocked', () => {
    useAccountIsBlockedMock.mockReturnValue({ isBlocked: false });

    render(<AccountBlockedGuard>app content</AccountBlockedGuard>);

    expect(screen.getByText('app content')).not.toBeNull();
  });

  it('renders blocked dialog when a wallet is blocked', () => {
    useAccountIsBlockedMock.mockReturnValue({ isBlocked: true });

    render(<AccountBlockedGuard>hidden app content</AccountBlockedGuard>);

    expect(screen.getByText('This connection is blocked')).not.toBeNull();
    expect(
      screen.getByText(/This connection has been flagged by third-party risk screening tools/),
    ).not.toBeNull();
    expect(screen.getByRole('link', { name: 'support ticket' })).not.toBeNull();
    expect(screen.queryByText('hidden app content')).toBeNull();
  });
});
