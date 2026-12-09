import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';

import { GET_HELP_LINK } from '../../constants';
import { Dialog, DialogProps } from '../common/Dialog';
import { ExternalLink } from '../common/ExternalLink';

export function BlockedDialog(props: DialogProps) {
  return (
    <Dialog
      {...props}
      title={
        <div className="flex flex-row items-center space-x-2">
          <ExclamationTriangleIcon height={25} width={25} />
          <span>This connection is blocked</span>
        </div>
      }
      isFooterHidden={true}
    >
      <div className="flex flex-col space-y-4 py-4 wrap-break-word text-gray-3">
        <span>
          This connection has been flagged by third-party risk screening tools. If you think this
          was an error, you can request a review by filing a{' '}
          <ExternalLink href={GET_HELP_LINK} className="arb-hover text-white underline">
            support ticket
          </ExternalLink>
          .
        </span>
      </div>
    </Dialog>
  );
}
