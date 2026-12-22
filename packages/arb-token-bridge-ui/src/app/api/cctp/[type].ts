import { gql } from '@apollo/client';
import { NextResponse } from 'next/server';
import { isAddress } from 'viem';

import { IndexerUpstreamError } from '../../../api-utils/ServerIndexerFetch';
import {
  type SubgraphSource,
  getCctpSubgraphClient,
  getQueryData,
} from '../../../api-utils/ServerSubgraphUtils';
import { ChainId } from '../../../types/ChainId';
import { EvmAddress } from '../../../util/AddressUtils';

export enum ChainDomain {
  Ethereum = 0,
  ArbitrumOne = 3,
}

export type MessageReceived = {
  blockNumber: string;
  blockTimestamp: string;
  caller: EvmAddress;
  id: string;
  messageBody: string;
  nonce: string;
  sender: EvmAddress;
  sourceDomain: `${ChainDomain}`;
  transactionHash: EvmAddress;
};

export type MessageSent = {
  attestationHash: EvmAddress;
  blockNumber: string;
  blockTimestamp: string;
  id: string;
  message: string;
  nonce: string;
  sender: EvmAddress;
  recipient: EvmAddress;
  sourceDomain: `${ChainDomain}`;
  transactionHash: EvmAddress;
  amount: string;
};

export type PendingCCTPTransfer = {
  messageSent: MessageSent;
};

export type CompletedCCTPTransfer = PendingCCTPTransfer & {
  messageReceived: MessageReceived;
};

export type Response =
  | {
      meta?: {
        source: SubgraphSource;
      };
      data: {
        pending: PendingCCTPTransfer[];
        completed: CompletedCCTPTransfer[];
      };
      error: null;
    }
  | {
      data: {
        pending: [];
        completed: [];
      };
      error: string;
    };

export async function GET(
  request: Request,
  { params }: { params: Promise<{ type: string }> },
): Promise<NextResponse<Response>> {
  try {
    const { searchParams } = new URL(request.url);
    const walletAddress = searchParams.get('walletAddress');
    const l1ChainIdString = searchParams.get('l1ChainId') || '1';
    const pageNumber = Number(searchParams.get('pageNumber') || '0');
    const pageSize = Number(searchParams.get('pageSize') || '10');
    const type = (await params).type;
    const l1ChainId = parseInt(l1ChainIdString, 10);

    if (typeof type !== 'string' || (type !== 'deposits' && type !== 'withdrawals')) {
      return NextResponse.json(
        {
          error: `invalid API route: ${type}`,
          data: {
            pending: [],
            completed: [],
          },
        },
        { status: 400 },
      );
    }

    // validate the request parameters
    const errorMessage = [];
    if (!l1ChainId) errorMessage.push('<l1ChainId> is required');
    if (!walletAddress || !isAddress(walletAddress, { strict: false })) {
      errorMessage.push('<walletAddress> must be an EVM address');
    }
    if (!Number.isSafeInteger(pageNumber) || pageNumber < 0) {
      errorMessage.push('<pageNumber> must be a non-negative integer');
    }
    if (!Number.isNaN(pageSize) && (!Number.isSafeInteger(pageSize) || pageSize < 0)) {
      errorMessage.push('<pageSize> must be a non-negative integer');
    }

    if (errorMessage.length) {
      return NextResponse.json(
        {
          error: `incomplete request: ${errorMessage.join(', ')}`,
          data: {
            pending: [],
            completed: [],
          },
        },
        { status: 400 },
      );
    }

    // if invalid pageSize, send empty data instead of error
    if (isNaN(Number(pageSize)) || Number(pageSize) === 0) {
      return NextResponse.json(
        {
          data: {
            pending: [],
            completed: [],
          },
          error: null,
        },
        { status: 200 },
      );
    }

    const l2ChainId =
      l1ChainId === ChainId.Ethereum ? ChainId.ArbitrumOne : ChainId.ArbitrumSepolia;

    const l1Subgraph = getCctpSubgraphClient(l1ChainId);
    const l2Subgraph = getCctpSubgraphClient(l2ChainId);

    const messagesSentQuery = gql`
      query BridgeMessages($wallet: String!, $first: Int!, $skip: Int!) {
        messageSents(
          where: { or: [{ sender: $wallet }, { recipient: $wallet }] }
          orderDirection: "desc"
          orderBy: "blockTimestamp"
          first: $first
          skip: $skip
        ) {
          attestationHash
          blockNumber
          blockTimestamp
          id
          message
          sender
          recipient
          sourceDomain
          transactionHash
          amount
        }
      }
    `;

    const sourceSubgraph = type === 'deposits' ? l1Subgraph : l2Subgraph;
    const { messageSents } = getQueryData(
      await sourceSubgraph.query<{
        messageSents: MessageSent[];
      }>({
        query: messagesSentQuery,
        variables: {
          wallet: walletAddress?.toLowerCase(),
          first: Math.min(pageSize, 1000),
          skip: Math.min(pageNumber * pageSize, 5000),
        },
      }),
    );
    const ids = messageSents.map((messageSent) => messageSent.id);

    /**
     * TheGraph API returns up to 100 results for messageReceiveds.
     * If we have more than 100 messageSents, we batch the queries for messageReceiveds
     */
    const chunkSize = 99;
    /** MessagesSent can be link to MessageReceived with the tuple (sourceDomain, nonce) */
    // const messagesReceivedMap = new Map<string, MessageReceived>()
    const messageReceivedsPromises = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const messagesReceivedQuery = gql`
        query BridgeReceives($ids: [String!]!, $first: Int!) {
          messageReceiveds(
            where: { id_in: $ids }
            orderDirection: "desc"
            orderBy: "blockTimestamp"
            first: $first
          ) {
            id
            caller
            sourceDomain
            blockTimestamp
            blockNumber
            messageBody
            sender
            transactionHash
          }
        }
      `;

      const targetSubgraph = type === 'deposits' ? l2Subgraph : l1Subgraph;
      messageReceivedsPromises.push(
        targetSubgraph
          .query<{ messageReceiveds: MessageReceived[] }>({
            query: messagesReceivedQuery,
            variables: { ids: chunk, first: chunkSize },
          })
          .then((response) => getQueryData(response).messageReceiveds),
      );
    }

    const messageReceiveds = (await Promise.all(messageReceivedsPromises)).flatMap(
      (chunk) => chunk,
    );

    // Map constructor accept an array of [key, value] arrays
    // new Map(['key1', 'value1'], ['key2', 'value2'], ['keyN', 'valueN']) would return
    // Map(3) {'key1' => 'value1', 'key2' => 'value2', 'keyN' => 'valueN'}
    // We create a map with all keys being MessagesReceived ids, and values being the corresponding MessageReceived
    const messagesReceivedMap = new Map(
      messageReceiveds.map((messageReceived) => [messageReceived.id, messageReceived]),
    );

    const { pending, completed } = messageSents.reduce(
      (acc, messageSent) => {
        // If the MessageSent has a corresponding MessageReceived
        const messageReceived = messagesReceivedMap.get(messageSent.id);
        if (messageReceived) {
          acc.completed.push({
            messageReceived,
            messageSent,
          });
        } else {
          acc.pending.push({
            messageSent,
          });
        }
        return acc;
      },
      { completed: [], pending: [] } as {
        completed: CompletedCCTPTransfer[];
        pending: PendingCCTPTransfer[];
      },
    );

    return NextResponse.json(
      {
        meta: {
          source: 'arbitrum-indexer',
        },
        data: {
          pending,
          completed,
        },
        error: null,
      },
      { status: 200 },
    );
  } catch (error: unknown) {
    return NextResponse.json(
      {
        data: {
          pending: [],
          completed: [],
        },
        error: (error as Error)?.message ?? 'Something went wrong',
      },
      { status: error instanceof IndexerUpstreamError ? 502 : 500 },
    );
  }
}
