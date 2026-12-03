'use client';

import dayjs from 'dayjs';
import useSWR from 'swr';
import { useAccount } from 'wagmi';

import { ArbitrumStatusResponse } from '@/bridge/app/api/status';
import { NOVA_EXPLORER_URL } from '@/portal/common/constants';

import { useIsTestnetMode } from '../../hooks/useIsTestnetMode';
import { useCctpFetching } from '../../state/cctpState';
import { ChainId } from '../../types/ChainId';
import { getAPIBaseUrl } from '../../util';
import { ecosystems } from '../../wallet/ecosystems';
import { ExternalLink } from './ExternalLink';

const SiteBannerCctpClaim = () => {
  return (
    <div className="bg-orange-dark px-4 py-[8px] text-center text-sm font-normal text-white">
      <div className="w-full">
        <p>You have a USDC claim pending. Please claim it as soon as possible.</p>
      </div>
    </div>
  );
};

const SiteBannerSolanaLaunch = () => {
  return (
    <div className="bg-gradientCelebration px-4 py-[8px] text-center text-sm font-normal text-white">
      <div className="w-full">
        <p>Bridging from Solana is now live</p>
      </div>
    </div>
  );
};

const SiteBannerNovaArbiscan = () => {
  return (
    <div className="bg-orange-dark px-4 py-[8px] text-center text-sm font-normal text-white">
      <div className="w-full">
        <p>
          <ExternalLink
            className="arb-hover underline"
            href="https://forum.arbitrum.foundation/t/updated-tooling-for-arbitrum-nova-in-2026/30430"
          >
            Nova Arbiscan has been discontinued
          </ExternalLink>
          . Please use{' '}
          <ExternalLink className="arb-hover underline" href={NOVA_EXPLORER_URL}>
            Blockscout explorer
          </ExternalLink>{' '}
          for Arbitrum Nova.
        </p>
      </div>
    </div>
  );
};

const SiteBannerArbiscanIncident = ({ type }: { type: 'arbitrum-one' | 'arbitrum-nova' }) => {
  const isArbitrumOne = type === 'arbitrum-one';

  const chainName = isArbitrumOne ? 'Arbitrum One' : 'Arbitrum Nova';
  const explorerUrl = isArbitrumOne ? 'https://arbiscan.io/' : 'https://nova.arbiscan.io/';
  const explorerTitle = isArbitrumOne ? 'Arbiscan' : 'Nova Arbiscan';
  const alternativeExplorerUrl = isArbitrumOne
    ? 'https://www.oklink.com/arbitrum'
    : NOVA_EXPLORER_URL;

  return (
    <div className="bg-orange-dark px-4 py-[8px] text-center text-sm font-normal text-white">
      <div className="w-full">
        <p>
          <ExternalLink className="arb-hover underline" href={explorerUrl}>
            {explorerTitle}
          </ExternalLink>{' '}
          is temporarily facing some issues while showing the latest data. {chainName} is still live
          and running.{' '}
          {alternativeExplorerUrl ? (
            <>
              If you need an alternative block explorer, you can visit{' '}
              <ExternalLink className="arb-hover underline" href={alternativeExplorerUrl}>
                here
              </ExternalLink>
              .
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
};

function isComponentArbiscanOne({ name }: { name: string }) {
  const componentNameLowercased = name.toLowerCase();
  return componentNameLowercased.startsWith('arb1 - arbiscan');
}

function isComponentArbiscanNova({ name }: { name: string }) {
  const componentNameLowercased = name.toLowerCase();
  return componentNameLowercased === 'nova - arbiscan';
}

function isComponentOperational({ status }: { status: string }) {
  return status === 'OPERATIONAL';
}

// Helper functions to check incident banners
function getShowArbiscanOneIncidentBanner(
  arbitrumStatus: ArbitrumStatusResponse | null | undefined,
): boolean {
  if (!arbitrumStatus?.content?.components) return false;
  return arbitrumStatus.content.components.some(
    (component) => isComponentArbiscanOne(component) && !isComponentOperational(component),
  );
}

function getShowArbiscanNovaIncidentBanner(
  arbitrumStatus: ArbitrumStatusResponse | null | undefined,
): boolean {
  if (!arbitrumStatus?.content?.components) return false;
  return arbitrumStatus.content.components.some(
    (component) => isComponentArbiscanNova(component) && !isComponentOperational(component),
  );
}

function getShowInfoBanner(children?: React.ReactNode, expiryDate?: string): boolean {
  if (!children) return false;
  if (!expiryDate) return true;
  return dayjs.utc().isBefore(dayjs(expiryDate).utc(true));
}

async function fetchArbitrumStatus(): Promise<ArbitrumStatusResponse> {
  const response = await fetch(`${getAPIBaseUrl()}/api/status`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch Arbitrum status: ${response.status}`);
  }

  const data = await response.json();

  if (!data?.data) {
    throw new Error('Invalid response format from status API');
  }

  return data.data as ArbitrumStatusResponse;
}

function useArbitrumStatus() {
  return useSWR<ArbitrumStatusResponse>(`${getAPIBaseUrl()}/api/status`, fetchArbitrumStatus, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    dedupingInterval: 60000,
  });
}

function useHasPendingCctpClaim(): boolean {
  const { address } = useAccount();
  const [isTestnetMode] = useIsTestnetMode();
  const cctpTransfers = useCctpFetching({
    walletAddress: address,
    l1ChainId: isTestnetMode ? ChainId.Sepolia : ChainId.Ethereum,
    l2ChainId: isTestnetMode ? ChainId.ArbitrumSepolia : ChainId.ArbitrumOne,
    pageNumber: 0,
    pageSize: 1000,
    type: 'all',
  });

  return [
    ...(cctpTransfers.deposits?.pending || []),
    ...(cctpTransfers.withdrawals?.pending || []),
  ].some((tx) => tx.status === 'Confirmed' && !tx.resolvedAt);
}

export function useSiteBannerVisible(): boolean {
  const { data: arbitrumStatus, error } = useArbitrumStatus();
  const hasPendingCctpClaim = useHasPendingCctpClaim();

  if (hasPendingCctpClaim) {
    return true;
  }

  if (error) {
    return false;
  }

  const showArbiscanOneIncidentBanner = getShowArbiscanOneIncidentBanner(arbitrumStatus);
  const showArbiscanNovaIncidentBanner = getShowArbiscanNovaIncidentBanner(arbitrumStatus);

  return (
    showArbiscanOneIncidentBanner ||
    showArbiscanNovaIncidentBanner ||
    ecosystems.solana.isEnabled()
  );
}

export const SiteBanner = ({
  children,
  expiryDate, // date in utc
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { expiryDate?: string }) => {
  const { data: arbitrumStatus, error } = useArbitrumStatus();
  const hasPendingCctpClaim = useHasPendingCctpClaim();

  if (hasPendingCctpClaim) {
    return <SiteBannerCctpClaim />;
  }

  if (error) {
    return null;
  }

  const showArbiscanOneIncidentBanner = getShowArbiscanOneIncidentBanner(arbitrumStatus);
  const showArbiscanNovaIncidentBanner = getShowArbiscanNovaIncidentBanner(arbitrumStatus);
  const showInfoBanner = getShowInfoBanner(children, expiryDate);

  if (showArbiscanOneIncidentBanner) {
    return <SiteBannerArbiscanIncident type="arbitrum-one" />;
  }

  if (showArbiscanNovaIncidentBanner) {
    return <SiteBannerNovaArbiscan />;
  }

  if (ecosystems.solana.isEnabled()) {
    return <SiteBannerSolanaLaunch />;
  }

  if (!showInfoBanner) {
    return null;
  }

  return (
    <div
      className="bg-gradientCelebration px-4 py-[8px] text-center text-sm font-normal text-white"
      {...props}
    >
      <div className="w-full">{children}</div>
    </div>
  );
};
