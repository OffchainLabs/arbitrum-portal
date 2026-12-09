'use client';

import { PropsWithChildren } from 'react';

import { BlockedDialog } from '@/bridge/components/App/BlockedDialog';
import { useAccountIsBlocked } from '@/bridge/hooks/useAccountIsBlocked';

export function AccountBlockedGuard({ children }: PropsWithChildren) {
  const { isBlocked } = useAccountIsBlocked();

  if (isBlocked) {
    return <BlockedDialog isOpen={true} closeable={false} onClose={() => {}} />;
  }

  return children;
}
