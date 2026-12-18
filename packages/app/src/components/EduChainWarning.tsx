import { NoteBox } from '@/bridge/components/common/NoteBox';

export function EduChainWarning() {
  return (
    <NoteBox variant="warning" className="mt-2">
      <span role="alert">
        <strong className="block">EDU Chain winds down on Dec 23, 2026.</strong>
        Withdraw your liquidity before then and avoid new deposits.
      </span>
    </NoteBox>
  );
}
