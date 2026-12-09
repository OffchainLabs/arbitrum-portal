import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EmptyTransactionHistory } from './EmptyTransactionHistory';

vi.mock('./TransactionHistorySearchBar', () => ({
  useTransactionHistoryAddressStore: () => '0x0000000000000000000000000000000000000001',
  useTxHashSearchState: () => ({ isTxHashSearch: false }),
}));

function renderEmpty(props: { isError?: boolean; hasFailedTxs?: boolean; paused: boolean }) {
  render(
    <EmptyTransactionHistory
      loading={false}
      isError={props.isError ?? false}
      hasFailedTxs={props.hasFailedTxs ?? false}
      paused={props.paused}
      resume={vi.fn()}
      tabType="pending"
    />,
  );
}

describe.sequential('EmptyTransactionHistory', () => {
  afterEach(cleanup);

  it('keeps Load more under the outage error when paused', () => {
    renderEmpty({ isError: true, paused: true });

    expect(screen.getByText(/difficult time loading your data/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /load more/i })).toBeTruthy();
  });

  it('does not call the tab empty when some txs failed to load', () => {
    renderEmpty({ hasFailedTxs: true, paused: true });

    expect(screen.getByText(/Some transactions did not load/)).toBeTruthy();
    expect(screen.queryByText(/no recent pending transactions/)).toBeNull();
    expect(screen.getByRole('button', { name: /load more/i })).toBeTruthy();
  });

  it('says the tab is empty when nothing failed', () => {
    renderEmpty({ paused: false });

    expect(screen.getByText('No pending transactions.')).toBeTruthy();
  });
});
