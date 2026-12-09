import { GET_HELP_LINK } from '../../constants';
import { ExternalLink } from '../common/ExternalLink';
import {
  useTransactionHistoryAddressStore,
  useTxHashSearchState,
} from './TransactionHistorySearchBar';
import { ContentWrapper, HistoryLoader, LoadMoreButton } from './TransactionHistoryTable';

export const EmptyTransactionHistory = ({
  loading,
  isError,
  hasFailedTxs,
  paused,
  resume,
  tabType,
}: {
  loading: boolean;
  isError: boolean;
  hasFailedTxs: boolean;
  paused: boolean;
  resume: () => void;
  tabType: 'pending' | 'settled';
}) => {
  const txHistoryAddress = useTransactionHistoryAddressStore((state) => state.sanitizedAddress);
  const { isTxHashSearch } = useTxHashSearchState();

  if (!isTxHashSearch && typeof txHistoryAddress === 'undefined') {
    return (
      <ContentWrapper>
        <p>
          Please connect your wallet or search for a wallet address or tx hash to see transactions.
        </p>
      </ContentWrapper>
    );
  }

  if (loading) {
    return (
      <ContentWrapper>
        <HistoryLoader />
      </ContentWrapper>
    );
  }
  if (isError) {
    return (
      <ContentWrapper>
        <p>
          We seem to be having a difficult time loading your data, we&apos;re working hard to
          resolve it.
        </p>
        <p>Please give it a moment and then try refreshing the page.</p>
        <p className="mt-4">
          If the problem persists, please file a ticket{' '}
          <ExternalLink className="arb-hover underline" href={GET_HELP_LINK}>
            here
          </ExternalLink>
          .
        </p>
        {paused && (
          <div className="mt-4">
            <LoadMoreButton onClick={resume} />
          </div>
        )}
      </ContentWrapper>
    );
  }
  // a tx that failed to load could belong to this tab, so it may not be empty
  if (hasFailedTxs) {
    return (
      <ContentWrapper className="space-y-4">
        <p>Some transactions did not load, so this list may be incomplete.</p>
        {paused && <LoadMoreButton onClick={resume} />}
      </ContentWrapper>
    );
  }
  if (paused) {
    return (
      <ContentWrapper className="space-y-4">
        <p>There are no recent {tabType} transactions.</p>
        <LoadMoreButton onClick={resume} />
      </ContentWrapper>
    );
  }
  return <ContentWrapper className="lg:text-center">No {tabType} transactions.</ContentWrapper>;
};
