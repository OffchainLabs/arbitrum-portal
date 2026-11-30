# RFC: One token and network picker for the bridge

| **Authors**            | @name, @name                                             |
| ---------------------- | -------------------------------------------------------- |
| **Created**            | 2026-11-18                                               |
| **Modified**           | 2026-11-26                                               |
| **Status**             | **`draft`** → `draft-review` → `in-progress` → `shipped` |
| **Reference revision** |                                                          |

### Design Doc Review

| Reviewer | Status        | Last Review |
| -------- | ------------- | ----------- |
| @name    | `in-progress` | YYYY-MM-DD  |
| …        |               |             |

# 1. Background

## Picking a token takes four dropdowns

Today the user picks the source network, the destination network, the source token, and the destination token in four dropdowns. The token dropdowns list only the tokens of the two selected chains. To bridge a token from a third chain, the user changes the network first, then searches for the token.

The source also limits the destinations. With Xai as the source, the only destination is Arbitrum One. To get native XAI on Xai, a user on Ethereum must know to pick XAI on Arbitrum One as the source first.

## Loading every list in the browser does not scale

The page downloads the token lists of the two selected chains on every load, 218 KB compressed. To list every chain this way, the page would download the whole registry, 12,011 tokens on 23 chains and 787 KB compressed.

Most visitors never open a picker. A 60-day PostHog snapshot reports these numbers:

| Behavior                            |  Users | Share of bridge visitors |
| ----------------------------------- | -----: | -----------------------: |
| Opened the source token picker      | 24,229 |                    19.9% |
| Searched in the source token picker |  7,068 |                     5.8% |
| Opened the destination token picker |  8,898 |                     7.3% |
| Searched in the destination picker  |  2,803 |                     2.3% |

## The model has one address pair per token

Each `ERC20BridgeToken` stores the parent-chain address in `address` and the child-chain address in `l2Address`. That model cannot describe a token with two destinations, such as Ethereum PYUSD. It also cannot describe two tokens that withdraw to one, such as Arbitrum One USDC and USDC.e. The bridge handles each of these cases with hardcoded code today.

## Other Resources

- [PostHog bridge token behavior dashboard](https://us.posthog.com/project/27078/dashboard/1957153)
- [PoC](https://arbitrum-portal-git-token-poc-top-offchain-labs.vercel.app/token-registry-poc/top), with its code in [arbitrum-portal#613](https://github.com/OffchainLabs/arbitrum-portal/pull/613).
- token-lists job: [token-lists#214](https://github.com/OffchainLabs/arbitrum-token-lists/pull/214) publishes the files every hour.
- Published files: `index.json`, `chains/<id>.json`, and `top.json` in `https://tokenlist.arbitrum.io/TestFolder/TokenRegistry/v2`.

# 2. Goals & Non-Goals

## Goals

- Replace the four network and token dropdowns with one token and network picker per side, on every registry chain and custom chain.
- Show a network rail with `All networks` and every bridge network. The user can search the rail, and each network shows the wallet's value on it.
- Find a token by name, symbol, or contract address, and suggest a network filter when the query names one. An unknown address offers an import.
- Order tokens the same way on both sides. First comes the native token of the network filter, or of the side's selected network under `All networks`. Then come the wallet's tokens by dollar value, then the top 1,000 tokens per chain by LiFi's 24-hour volume. The destination picker puts one more group above all of these: the tokens on that network that the source reaches as the same asset. Each token shows once, in the first group that includes it. For example, held ETH on Ethereum shows only at the top.
- After a source pick, fill in the destination with the same asset as the source. Keep a destination that the user picked.
- Offer every network as a destination. If the source cannot reach the picked token, switch the source to one that can.
- Swap the two sides when the user picks the token selected on the other side.
- Show the wallet balance and dollar value on each token row. On hover, show the token's address with copy and explorer links.
- Show a `Recent` row with the last four picks on each side, kept across visits.
- Hide the tokens that LiFi flags, unless another source lists them. Warn on imported tokens.
- Move with the arrow keys, select with Enter, and close with Escape.
- Name each token in links by its address on its own chain. Keep existing links working, with the current bridge's rules for legacy addresses and aliases: `sourceChain`, `destinationChain`, `token`, `destinationToken`, `amount`, and `amount2`. Old links name a canonical child token by its parent-chain address: `token` on a withdrawal, and `destinationToken` on a deposit. The API resolves both to the child token.

Below is the destination picker with ETH on Ethereum as the source. ETH on Arbitrum One comes first, as the same asset. A `Changes source` label marks the tokens that ETH on Ethereum does not reach, a warning icon marks such networks, and a swap icon marks ApeChain.

![The destination picker with the network rail, the same-asset group, and the top tokens](rfc-unified-token-picker/destination-picker.png)

The design succeeds when:

- A chain that the bridge runtime supports needs only a registry entry to appear in the picker.
- PYUSD, USDC, and USDT0 need no token-specific branch outside `packages/app/src/token-registry/constants.ts`.
- A test covers each goal.

## Non-Goals

- Live quotes, route ranking, approvals, transfers, claims, and warnings. The picker passes the selected tokens and their providers to `useRoutesUpdater`, and the rest of the bridge stays the same.
- Same-chain swaps. The registry stores routes per pair of chains, so a later change can add same-chain pairs without changing the picker.
- A gradual rollout behind a feature flag.

# 3. Proposed Design

## The token-lists job publishes the registry every hour

The token-lists job builds the registry and uploads it to S3 every hour, as three kinds of files. Mainnet and testnet chains have separate folders.

```mermaid
flowchart LR
  job["token-lists job, every hour"] -->|uploads| files
  subgraph files["S3"]
    index["index.json: chains and pairs"]
    chains["chains/ID.json: every token of one chain"]
    top["top.json: the top tokens of every chain"]
  end
  job -->|POST revalidate| api["Portal API"]
  index --> api
  chains --> api
  top --> api
  top --> browser["Browser"]
  api -->|selection, search, balances, prices| browser
  rpc["Chain RPCs"] -->|balances on the other chains| browser
```

### `index.json`

`index.json` is the map of the registry, and holds no tokens. It lists the chains and the pairs of chains that the bridge connects: 23 chains and 52 pairs today. The API reads it before any chain file. It tells the API which destinations a source chain has, whether LiFi runs on the pair, and which files hold a chain's tokens.

```ts
type IndexFile = {
  generatedAt: string;
  chains: {
    chainId: number;
    name: string;
    parentChainId?: number; // the canonical bridge connects a chain to its parent
    files?: string[]; // the parts of a split chain file. Without it, the file is chains/<id>.json.
  }[];
  pairs: {
    sourceChainId: number;
    destinationChainId: number;
    hasLifi?: true; // the bridge offers LiFi on the pair
  }[];
};
```

### Chain files

`chains/<id>.json` holds every token on one chain, with the fields that routes need. The 23 chain files hold 12,011 tokens, 787 KB compressed. The API reads them to find routes, search, and read balances. The browser never loads them, because they are too big.

```ts
type ChainFile = {
  generatedAt: string;
  chainId: number;
  parentChainId?: number;
  tokens: RegistryToken[];
};

type RegistryToken = {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logoURI?: string;
  parentAddress?: string; // the canonical parent token, from the Arbitrum token lists
  // The same asset on other chains, keyed by chain ID. Matched by LiFi's coinKey,
  // with a short curated list that fixes wrong coinKey values.
  counterparts?: Record<string, string>;
  isLifi?: true; // LiFi routes the token
  // The child chains where LayerZero bridges the token, so the canonical deposit may not go there.
  canonicalBlockedChainIds?: number[];
};
```

Next caches a fetched file only up to 2 MiB, and it stores the file in base64, which is a third larger. So the job splits each chain file over 1.25 MiB into parts of at most 1.25 MiB. `index.json` lists the parts in `files`, and the API reads them as one chain. With today's registry, only the 1.52 MB Ethereum file splits, into two parts.

### `top.json`

`top.json` holds the tokens that the pickers show before the user types: up to 1,000 per chain, about 3,600 in all, 201 KB compressed. Each token has only the fields that a picker row needs. It is the only registry file that the browser loads. The browser uses it to draw both pickers, to search them as the user types, and to build the network rail from the native tokens. The API uses it to rank search results and held tokens.

```ts
type TopFile = {
  generatedAt: string;
  // The tokens of all chains together, by LiFi's volumeUSD24H. Tokens without volume follow,
  // by symbol, so chains that LiFi does not cover still have tokens in the list.
  tokens: Token[];
};

type Token = {
  chainId: number;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  logoURI?: string;
  isLifi?: true; // LiFi routes the token
};
```

## The API builds routes from the files

For a source token and a destination chain, the API finds the tokens that the source reaches:

- **Canonical.** A deposit reaches the child token whose `parentAddress` is the source token. A withdrawal reaches the source token's `parentAddress`. The API drops a deposit to a chain in `canonicalBlockedChainIds`.
- **LayerZero.** `layerZeroConfig` names the destination token.
- **LiFi.** On a pair where the bridge offers LiFi, a source token with `isLifi` reaches every destination token with `isLifi`.

The API names the same-asset tokens: the canonical token, the LayerZero token, and the LiFi counterpart. That is a few tokens per chain, and they cover most transfers. LiFi swaps can reach thousands of other tokens, so the API returns one `lifi` flag per chain for them. Every token in the browser carries `isLifi`, so the picker checks any token without another request.

The API finds the canonical route of an imported token with the bridge's current import logic. It does the same for a parent-chain token that the lists do not link to a child yet, because the first deposit deploys that child. The same logic checks whether the token is an OFT, since `canonicalBlockedChainIds` only covers tokens that already have a child.

The registry blocks canonical PYUSD from Ethereum to Arbitrum One, because LayerZero bridges PYUSD there. The portal lifts that block with `canonicalBlockExemptions`, so the user can pick either PYUSD. A change to the exemptions ships with the next deploy.

## The API picks the default destination

After a source pick, the form keeps the destination that the user picked if the new source reaches it. Otherwise the API picks the first route that exists, in this order:

1. The pair's entry in `defaultDestinationOverrides`.
2. The canonical route.
3. The LayerZero route.
4. LiFi to the source token's counterpart.
5. Any other route, with LiFi to the native token first.

For example, Ethereum USDC defaults to native USDC on Arbitrum One, and USDC.e stays in the list. When the canonical child does not exist yet and the source has a LiFi counterpart on the chain, the default is the counterpart, because a first deposit would create a token that nobody trades. The canonical route stays in the list. An unknown source chain falls back to ETH from Ethereum to Arbitrum One. An unreachable destination chain falls back to the first chain that the source reaches.

## Picking a destination can change the source

Users often know where the funds must arrive before they know where they come from. When the user picks a destination token that the source does not reach, the API picks the first new source that reaches it, in this order:

1. A token on the same source chain.
2. A token on the destination's parent chain.
3. The destination token's counterpart.
4. The highest-ranked token.

For example, a user sending ETH from Ethereum picks native XAI on Xai. Ethereum cannot send native XAI, so the source becomes XAI on Arbitrum One, and the form shows the change. In the destination picker, a `Changes source` label marks the tokens that the current source does not reach, and a warning icon marks such networks and recent tokens. The user sees the change before picking. A swap icon marks the networks that the source reaches only by swapping to another token. If no source reaches the token, the picker says why, and the transfer stays the same.

A smart contract wallet exists on one chain only, so the source never changes for it. The destination picker disables the tokens that the source does not reach and says why, the swap button is off, and the source picker shows only the current chain. The API also refuses a destination pick that would change the source.

![The form after picking XAI on Xai from ETH on Ethereum. The source is now XAI on Arbitrum One, and a notice explains the change.](rfc-unified-token-picker/source-change.png)

A batch deposit sends an ERC-20 token and the destination chain's native token in one canonical deposit, for example ARB and XAI from Arbitrum One to Xai. The API allows one for every canonical ERC-20 deposit, except native USDC, OFT tokens, and the tokens on a hardcoded exclusion list.

## Pair rules and embed settings limit the routes

Some pairs move only the native token, up to a limit. `nativeOnlyPairs` in `constants.ts` lists them next to the other token-specific settings. Ethereum to Arbitrum Nova allows only ETH, up to 0.01 ETH, since Nova only needs gas for withdrawals. On these pairs, `GET selection` lists only the native token and returns `maxAmount`, and the form refuses a larger amount. The rules that the UI applies today in `WithdrawOnlyUtils`, `TokenTransferDisabledUtils`, and `isDisabledCanonicalTransfer` move to `constants.ts` too.

The embedded bridge can turn features off with `disabledFeatures`, and `GET selection` applies them:

- `batch-transfers` turns off batch deposits.
- `transfers-to-non-arbitrum-chains` removes the destination chains outside the Arbitrum ecosystem.
- `network-selection` keeps both chains as they are, so only the tokens change.

## Search matches tokens and networks in one query

If a query word is part of a network name, the picker suggests that network as a filter. The other words match the token's symbol and name. Held tokens come first. Then matches rank by exact symbol, symbol prefix, symbol substring, and name.

| Query                                      | Result                                                                                                     |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `base`                                     | A Base suggestion and the matching tokens.                                                                 |
| `usdc base` or `base usdc`                 | USDC tokens on Base.                                                                                       |
| `usdc` with the Ethereum filter            | The USDC tokens on Ethereum. Below them, an `On other networks` section shows up to eight on other chains. |
| An address that the registry does not have | A row to import the token, with an `Unverified` warning.                                                   |

The picker searches the loaded lists as the user types. After 250 ms, it asks the API for the tokens outside `top.json`. With a network filter, it skips the request when `top.json` holds every token of that network, which is true for 20 of the 23 chains. `On other networks` shows matches from the loaded lists.

## The page loads data when the user reaches for a picker

When the user hovers or focuses a token button, the page loads `top.json` and reads all balances. `top.json` is the same for every user, so S3 serves it without calling the API. The API reads the same file to rank results. It holds every chain's native token, so the browser builds the network rail from it, with names from the bridge's chain config. The destination picker opens with the same-asset tokens from the selection, and the swap tokens appear when `top.json` loads.

```mermaid
sequenceDiagram
  actor User
  participant Browser
  participant S3
  participant API
  participant RPC as Chain RPCs
  Browser->>API: GET selection on page load, 0.5 KB
  User->>Browser: Hovers or focuses a token button
  par In parallel
    Browser->>S3: top.json, 201 KB, cached after the first load
  and
    Browser->>API: GET balances on the Alchemy chains, 2 to 3.5 seconds
  end
  Browser->>RPC: Balances on the other chains, with the top.json addresses
  User->>Browser: Opens a picker
  Note over Browser: Same-asset tokens from the selection show first
  User->>Browser: Types a query
  Note over Browser: Searches the loaded lists
  Browser->>API: GET search after 250 ms, for tokens outside top.json
```

Ethereum, Arbitrum One, and Base have more tokens than `top.json` keeps: 6,350, 2,875, and 1,201. The browser would need their chain files to read their balances, so the API reads them, together with Arbitrum Nova. These four chains use Alchemy, and the API calls it with a server-only key. The browser reads every other chain itself, with the addresses in `top.json`, which holds all of their tokens. These chains use public RPCs that limit requests per IP, and from the server, every user would share Vercel's IPs. The read takes 2 to 3.5 seconds for an active wallet, and starting on hover hides most of that wait. A user who never reaches for a picker never triggers it. Opening a picker reads the balances again if the last read is more than 5 minutes old or if a transfer happened since. The balances response carries LiFi's price for each held token. Every 15 seconds, the form reads the balances of the two selected tokens. Every 60 seconds, it gets the prices of those tokens and of their chains' native tokens.

After each upload, the token-lists job calls a revalidation endpoint on the portal. The API drops its cached registry files and purges the CDN responses built from them. S3 serves the files with `max-age=300` and `stale-while-revalidate=3600`, so a browser can keep an old `top.json` for up to 5 minutes. After that, the browser shows its copy at once and checks S3 in the background. When the file has not changed, S3 answers `304` with no body.

| Visit           | Today  | This design       |
| --------------- | ------ | ----------------- |
| Open the bridge | 218 KB | 0.5 KB            |
| Open a picker   | 218 KB | 201 KB more, once |
| Open both       | 218 KB | about 202 KB      |
| Average visitor | 218 KB | 41 KB to 55 KB    |

Sizes are compressed, without prices and balances. The appendix lists every download. The average uses the PostHog picker-open rates. Some users hover a token button without opening a picker, so the real average is higher.

## Limitations

- The picker lists only the tokens in `top.json`. The user finds other tokens by searching.
- Prices come from the bridge's LiFi token registry, which covers only the bridge's LiFi chains. A held token on another chain has no dollar value, so it sorts after the priced tokens.
- The registry can be up to an hour old, since the token-lists job runs every hour.
- The browser reads a chain only from `top.json`, so a chain without an Alchemy RPC must keep all its tokens there. The largest one today, Robinhood Chain, has 423. A chain that passes 1,000 tokens needs a keyed RPC first.

## Later improvements

- If `top.json` must shrink, start with the logo URLs. They take 60 KB of its 201 KB compressed. The token-lists job could write a short logo ID, and a portal image route could serve it.

# 4. Implementation Plan

The picker replaces the current token management in one release.

## The API

Every endpoint lives under `/api/token-registry/files` and is a `GET`, except `POST revalidate`. Vercel's CDN caches `selection`, `search`, and `tokens` for 1 hour with the `token-registry` cache tag, and `prices` for 30 seconds. `balances` is `private, no-store` and has a rate limit.

The responses use the `Token` type of `top.json`.

```ts
// A destination token lists the providers that reach it from the source.
type DestinationToken = Token & { providers: ('canonical' | 'layerzero' | 'lifi')[] };
```

### `GET selection`

The page calls it on load and after each pick. After a destination pick, the response is the new transfer, so the page makes no second request.

```ts
type SelectionParams = {
  sourceChainId: number;
  sourceToken?: string; // defaults to the native token
  destinationChainId?: number; // defaults to the first chain that the source reaches
  destinationToken?: string; // defaults to the chain's default token
  // The side that the user just picked. The API keeps it and changes the other side if needed.
  // 'source' replaces a destination that the new source does not reach.
  // 'destination' replaces a source that does not reach the picked token.
  picked?: 'source' | 'destination'; // defaults to 'source'
  // A smart contract wallet: a destination pick never changes the source.
  lockSourceChain?: boolean;
  disabledFeatures?: string[]; // the embedded bridge's disabledFeatures
};

type Selection = {
  sourceToken: Token;
  // Each chain that the source reaches.
  destinationChains: {
    chainId: number;
    defaultToken: DestinationToken;
    tokens: DestinationToken[]; // the same-asset tokens
    lifi: boolean; // the source reaches every isLifi token on the chain through LiFi
  }[];
  destinationToken?: DestinationToken;
  batchDeposit: boolean; // true when the transfer can be a batch deposit
  maxAmount?: string; // the pair's limit, in token units
  notice?: string; // why the API changed or refused the request, shown by the form
};
```

### `GET search`, `GET tokens`, `GET balances`, `GET prices`, and `POST revalidate`

```ts
// GET search: up to 50 matches, best first.
type SearchParams = { q: string; chainId?: number }; // chainId limits the matches to one chain
type SearchResponse = Token[];

// GET tokens: the metadata of up to 50 tokens, for transaction history.
// For example, ids=1:0xa0b8...,42161:0xaf88... asks for USDC on Ethereum and on Arbitrum One.
type TokensParams = { ids: string }; // comma-separated chainId:address pairs
type TokensResponse = Token[]; // a token outside the registry comes from its contract, without logoURI

// GET balances: every registry token that the address holds on Ethereum, Arbitrum One, Arbitrum Nova,
// and Base, in the token's smallest unit.
type BalancesParams = { address: string };
type BalancesResponse = {
  // priceUSD is absent when LiFi has no price.
  tokens: (Token & { balance: string; priceUSD?: number })[];
  failedChainIds: number[]; // the chains whose read failed
};

// GET prices: LiFi's USD price by `${chainId}:${address}`, for up to 20 tokens.
type PricesParams = { tokens: string }; // comma-separated chainId:address pairs
type PricesResponse = Record<string, number>; // a token without a price is absent
```

The token-lists job calls `POST revalidate` after each upload, with a shared secret. The API then drops its cached registry files and purges the `token-registry` tag from the CDN, so the next request reads the new files.

## The token-lists job

[token-lists#214](https://github.com/OffchainLabs/arbitrum-token-lists/pull/214) holds the job. Every hour, it builds the mainnet and testnet registries, drops the tokens that LiFi flags unless another source lists them, splits the chain files over 1.25 MiB, uploads the files to S3, and calls `POST revalidate`. A second workflow checks `index.json` every hour and posts to Slack when the file is more than 3 hours old.

## The bridge code that the picker replaces

`useSelection` replaces `useSelectedToken` and `useDestinationToken`. The picker replaces the network dialogs, `TokenSearch`, and `DestinationTokenSearch`. `batchDeposit` from `GET selection` replaces the batch support that the browser computes today. `ERC20BridgeToken`, `bridgeTokens`, `TokenListSyncer`, and `useTokenLists` go away. The code that reads token data from them, such as `Route.tsx`, `useRoutesUpdater`, `TokenPriceUtils`, `useTokenDecimals`, and `TokenInfo`, reads the selected `Token` instead.

Today, transaction history takes token logos from the lists, and the browser reads each token's symbol and decimals from its contract. In this design, every row gets all three from `GET tokens`: deposits, withdrawals, and LiFi transfers. The API reads them from the chain files. For a token that the registry does not have, such as an imported one, it reads the symbol and decimals from the contract, and the token has no logo.

## Analytics

The picker keeps the events `Token Picker Opened`, `Token Search Performed`, and `Token Selected`, so the PostHog dashboard keeps its history. They gain the token's chain, the list section of the pick, the network filter, and whether the pick changed the source. `Token Selected` sends the token's address on its own chain. Two events are new: `Token Network Filter Selected` and `Token Imported`.

# 5. Testing Plan

The token-lists repo tests the generator: the `top.json` order and limit, the counterpart matching, flagged tokens, and each token field.

API tests cover each step of the default order, each provider and block list, the import of an unlisted token, the canonical route of a token that has no child yet, each source change after a destination pick, `lockSourceChain`, each pair rule and disabled feature, `batchDeposit`, and a balance read where one chain fails.

Acceptance tests run on fixed registry fixtures and cover each goal. These need a specific proof:

| Behavior          | Required proof                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| Initial render    | The form renders from one selection under 1 KB, with no registry list.                                |
| Search            | `usdc base` and `base usdc` show USDC on Base. A search finds a token outside `top.json`.             |
| Source pick       | The form fills in the default destination. A picked destination stays when the new source reaches it. |
| Destination first | Picking XAI on Xai from Ethereum ETH changes the source to XAI on Arbitrum One.                       |
| URL               | Existing links, including legacy and batch deposit links, open the same transfer.                     |
| Batch deposit     | The form offers a batch deposit only when the selection has `batchDeposit`.                           |
| Custom chain      | Add a chain from settings, select it, import a token, deposit, withdraw, and claim.                   |
| Embedded bridge   | With `disabledFeatures=batch-transfers`, the form offers no batch deposit.                            |
| Smart wallet      | A smart contract wallet cannot pick a token that the source does not reach.                           |

# 6. Appendix

## What the user downloads

Measured on November 18, 2026, against a registry with 23 chains. Today's numbers come from the production bridge on the same day, from Ethereum to Arbitrum One. The selection and `top.json` rows include the route fields of this design, measured on November 20.

| Download                    | When                    | Tokens |      Raw | Compressed |
| --------------------------- | ----------------------- | -----: | -------: | ---------: |
| Selection, Ethereum ETH     | page load, token change |      7 |   5.2 KB |     0.5 KB |
| `top.json`                  | token button hover      |  3,597 |   795 KB |     201 KB |
| Search for "usdc"           | picker search           |     50 |    11 KB |     2.5 KB |
| Balances, one active wallet | token button hover      |    322 |    86 KB |      23 KB |
| Token lists today           | every page load         |        | 1,210 KB |     218 KB |
