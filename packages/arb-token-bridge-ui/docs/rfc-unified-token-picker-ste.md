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

## The user selects a token with four dropdowns

Now, the user selects the source network, the destination network, the source token, and the destination token in four dropdowns. The token dropdowns show only the tokens of the two selected chains. To bridge a token from a third chain, the user must do these steps:

1. Change the network.
2. Search for the token.

The source also limits the destinations. For example, if Xai is the source, Arbitrum One is the only destination. A user on Ethereum who wants native XAI on Xai must first select XAI on Arbitrum One as the source. The user must know this procedure.

## The page downloads too much data

Each time the page loads, it downloads the token lists of the two selected chains. These lists are 218 KB compressed. To show all chains with this method, the page must download the full registry. The registry has 12,011 tokens on 23 chains, and it is 787 KB compressed.

Most visitors do not open a picker. A PostHog snapshot of 60 days shows these numbers:

| Behavior                            |  Users | Share of bridge visitors |
| ----------------------------------- | -----: | -----------------------: |
| Opened the source token picker      | 24,229 |                    19.9% |
| Searched in the source token picker |  7,068 |                     5.8% |
| Opened the destination token picker |  8,898 |                     7.3% |
| Searched in the destination picker  |  2,803 |                     2.3% |

## The model has one address pair for each token

Each `ERC20BridgeToken` keeps the parent-chain address in `address` and the child-chain address in `l2Address`. This model cannot show a token that has two destinations, for example Ethereum PYUSD. It also cannot show two tokens that withdraw to one token, for example Arbitrum One USDC and USDC.e. Now, the bridge uses hardcoded code for each of these cases.

## Other Resources

- [PostHog bridge token behavior dashboard](https://us.posthog.com/project/27078/dashboard/1957153)
- [PoC](https://arbitrum-portal-git-token-poc-top-offchain-labs.vercel.app/token-registry-poc/top). Its code is in [arbitrum-portal#613](https://github.com/OffchainLabs/arbitrum-portal/pull/613).
- token-lists job: [token-lists#214](https://github.com/OffchainLabs/arbitrum-token-lists/pull/214) publishes the files each hour.
- Published files: `index.json`, `chains/<id>.json`, and `top.json` in `https://tokenlist.arbitrum.io/TestFolder/TokenRegistry/v2`.

# 2. Goals & Non-Goals

## Goals

- Replace the four network and token dropdowns with one token and network picker on each side. The picker shows all registry chains and custom chains.
- Show a network rail with `All networks` and all bridge networks. The user can search the rail. Each network shows the value of the wallet on that network.
- Find a token by its name, symbol, or contract address. If the query has a network name, suggest a filter for that network. For an unknown address, offer an import.
- Use the same token order on the two sides:
  1. The native token of the network filter. With `All networks`, the native token of the network that is selected on that side.
  2. The tokens in the wallet, by dollar value.
  3. The top 1,000 tokens on each chain, by the 24-hour volume from LiFi.

  The destination picker shows one more group above these groups. This group has the tokens on that network that the source reaches as the same asset. Each token shows one time, in the first group that has it. For example, ETH on Ethereum in the wallet shows only at the top.

- After the user selects a source token, select the same asset on the destination side. If the user selected a destination, keep it.
- Show all networks as destinations. If the source cannot reach the selected token, change the source to a source that can reach it.
- If the user selects the token that is selected on the other side, swap the two sides.
- Show the wallet balance and the dollar value on each token row. When the user hovers over a token, show the token address with a copy link and an explorer link.
- Show a `Recent` row on each side with the last four selections. Keep this row between visits.
- Hide the tokens that LiFi flags, if no other source lists them. Show a warning on imported tokens.
- Let the user move with the arrow keys, select with Enter, and close with Escape.
- In links, identify each token with its address on its own chain. Keep existing links. Apply the rules of the current bridge for legacy addresses and aliases. The links use these parameters: `sourceChain`, `destinationChain`, `token`, `destinationToken`, `amount`, and `amount2`. Old links identify a canonical child token with its address on the parent chain. In a withdrawal, this is `token`. In a deposit, this is `destinationToken`. The API changes the two to the child token.

The figure below shows the destination picker when ETH on Ethereum is the source:

- ETH on Arbitrum One is first, because it is the same asset.
- A `Changes source` label identifies the tokens that ETH on Ethereum does not reach.
- A warning icon identifies the networks that change the source.
- A swap icon identifies ApeChain, because the source reaches ApeChain only with a swap.

![The destination picker with the network rail, the same-asset group, and the top tokens](rfc-unified-token-picker/destination-picker.png)

The design is successful if these conditions are true:

- A chain that the bridge runtime supports needs only a registry entry to show in the picker.
- PYUSD, USDC, and USDT0 have no token-specific code outside `packages/app/src/token-registry/constants.ts`.
- Each goal has a test.

## Non-Goals

- Live quotes, route ranking, approvals, transfers, claims, and warnings. The picker sends the selected tokens and their providers to `useRoutesUpdater`. The other parts of the bridge do not change.
- Swaps on one chain. The registry keeps routes for each pair of chains. A later change can add pairs on one chain, with no change to the picker.
- A gradual release behind a feature flag.

# 3. Proposed Design

## The token-lists job publishes the registry each hour

Each hour, the token-lists job builds the registry. The job uploads the registry to S3 as three types of files. Mainnet chains and testnet chains have different folders.

```mermaid
flowchart LR
  job["token-lists job, each hour"] -->|uploads| files
  subgraph files["S3"]
    index["index.json: chains and pairs"]
    chains["chains/ID.json: all tokens of one chain"]
    top["top.json: the top tokens of all chains"]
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

`index.json` is the map of the registry. It has no tokens. It lists the chains and the pairs of chains that the bridge connects. Now, it has 23 chains and 52 pairs. The API reads it before it reads a chain file. It gives the API this data:

- The destinations of a source chain.
- If LiFi operates on a pair.
- The files that have the tokens of a chain.

```ts
type IndexFile = {
  generatedAt: string;
  chains: {
    chainId: number;
    name: string;
    parentChainId?: number; // the canonical bridge connects a chain to its parent
    files?: string[]; // the parts of a split chain file. If this field is absent, the file is chains/<id>.json.
  }[];
  pairs: {
    sourceChainId: number;
    destinationChainId: number;
    hasLifi?: true; // the bridge offers LiFi on the pair
  }[];
};
```

### Chain files

`chains/<id>.json` has all the tokens on one chain, with the fields that routes use. The 23 chain files have 12,011 tokens, and they are 787 KB compressed. The API reads them to find routes, to search, and to read balances. The browser does not load these files, because they are too large.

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
  // The same asset on other chains, by chain ID. The job matches tokens with the LiFi coinKey.
  // A short curated list corrects incorrect coinKey values.
  counterparts?: Record<string, string>;
  isLifi?: true; // LiFi routes the token
  // The child chains where LayerZero bridges the token. The canonical deposit cannot go to these chains.
  canonicalBlockedChainIds?: number[];
};
```

Next caches a downloaded file only if the file is 2 MiB or smaller. Next keeps the file in base64, which makes it a third larger. For this reason, the job divides each chain file that is larger than 1.25 MiB into parts. Each part is 1.25 MiB or smaller. `index.json` lists the parts in `files`, and the API reads them as one chain. With the current registry, only the Ethereum file has two parts. It is 1.52 MB.

### `top.json`

`top.json` has the tokens that the pickers show before the user types. It has a maximum of 1,000 tokens for each chain, approximately 3,600 tokens in total. It is 201 KB compressed. Each token has only the fields that a picker row uses. It is the only registry file that the browser loads. The browser uses it for these tasks:

- Show the two pickers.
- Search the pickers when the user types.
- Make the network rail from the native tokens.

The API uses `top.json` to rank search results and the tokens in the wallet.

```ts
type TopFile = {
  generatedAt: string;
  // The tokens of all chains together, by the LiFi volumeUSD24H. The tokens with no volume
  // come after them, by symbol. Thus, the list also has tokens on chains that LiFi does not cover.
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

## The API makes routes from the files

For a source token and a destination chain, the API finds the tokens that the source reaches:

- **Canonical.** A deposit reaches the child token whose `parentAddress` is the source token. A withdrawal reaches the `parentAddress` of the source token. The API removes a deposit to a chain in `canonicalBlockedChainIds`.
- **LayerZero.** `layerZeroConfig` gives the destination token.
- **LiFi.** If the bridge offers LiFi on the pair, a source token with `isLifi` reaches all destination tokens with `isLifi`.

The API lists the same-asset tokens: the canonical token, the LayerZero token, and the LiFi counterpart. Each chain has a small number of these tokens, and most transfers use them. LiFi swaps can reach thousands of other tokens. For these tokens, the API gives one `lifi` flag for each chain. Each token in the browser has `isLifi`. Thus, the picker can examine each token without another request.

The API finds the canonical route of an imported token with the current import logic of the bridge. The API also uses this logic for a token on the parent chain that has no child token in the lists. The first deposit makes the child token. The same logic examines if the token is an OFT, because `canonicalBlockedChainIds` has only the tokens that have a child token.

The registry blocks canonical PYUSD from Ethereum to Arbitrum One, because LayerZero bridges PYUSD to that chain. The portal removes this block with `canonicalBlockExemptions`. Thus, the user can select one of the two PYUSD tokens. A change to the exemptions applies after the next deployment.

## The API selects the default destination

After the user selects a source token, the form keeps the destination that the user selected, if the new source reaches it. If not, the API selects the first route that is available, in this sequence:

1. The entry for the pair in `defaultDestinationOverrides`.
2. The canonical route.
3. The LayerZero route.
4. LiFi to the counterpart of the source token.
5. Another route. LiFi to the native token is first.

Examples:

- For Ethereum USDC, the default destination is native USDC on Arbitrum One. USDC.e stays in the list.
- If the canonical child token does not exist and the source has a LiFi counterpart on the chain, the default destination is the counterpart. A first deposit makes a token that has no market. The canonical route stays in the list.
- An unknown source chain changes to ETH from Ethereum to Arbitrum One.
- If the source cannot reach the destination chain, the API uses the first chain that the source reaches.

## A destination selection can change the source

Users frequently know where the funds must go before they know where the funds come from. If the user selects a destination token that the source does not reach, the API selects a new source. It selects the first source that reaches the token, in this sequence:

1. A token on the same source chain.
2. A token on the parent chain of the destination.
3. The counterpart of the destination token.
4. The token with the highest rank.

For example, a user sends ETH from Ethereum and selects native XAI on Xai. Ethereum cannot send native XAI. Thus, the source changes to XAI on Arbitrum One, and the form shows the change.

![The form after the user selects XAI on Xai from ETH on Ethereum. The source is XAI on Arbitrum One, and a notice gives the reason.](rfc-unified-token-picker/source-change.png)

The destination picker shows these changes to the user before a selection:

- A `Changes source` label identifies the tokens that the current source does not reach.
- A warning icon identifies the networks and the recent tokens that change the source.
- A swap icon identifies the networks that the source reaches only with a swap to another token.

If no source reaches the token, the picker shows the reason, and the transfer does not change.

A smart contract wallet is on one chain only. Thus, the source does not change for this type of account. The destination picker disables the tokens that the source does not reach and shows the reason. The swap button is disabled. The source picker shows only the current chain. The API also refuses a destination selection that changes the source.

A batch deposit sends an ERC-20 token and the native token of the destination chain in one canonical deposit. For example, it sends ARB and XAI from Arbitrum One to Xai. The API permits a batch deposit for each canonical deposit of an ERC-20 token, with these exceptions:

- Native USDC.
- OFT tokens.
- The tokens on the hardcoded exclusion list.

## Pair rules and embed settings limit the routes

Some pairs move only the native token, with a maximum amount. `nativeOnlyPairs` in `constants.ts` contains these pairs, with the other settings for specific tokens. From Ethereum to Arbitrum Nova, the bridge permits only ETH, and a maximum of 0.01 ETH. Nova needs this ETH only to pay gas for withdrawals. On these pairs, `GET selection` shows only the native token and gives `maxAmount`. The form refuses a larger amount. The rules that the UI applies now in `WithdrawOnlyUtils`, `TokenTransferDisabledUtils`, and `isDisabledCanonicalTransfer` also move to `constants.ts`.

The embedded bridge can disable features with `disabledFeatures`. `GET selection` applies these values:

- `batch-transfers` disables batch deposits.
- `transfers-to-non-arbitrum-chains` removes the destination chains that are not in the Arbitrum ecosystem.
- `network-selection` keeps the two chains. Only the tokens can change.

## One query finds tokens and networks

If a word in the query is part of a network name, the picker suggests that network as a filter. The picker compares the other words with the symbol and the name of each token. The tokens in the wallet come first. Then the picker ranks the results in this sequence:

1. Exact symbol.
2. Start of the symbol.
3. Part of the symbol.
4. Name.

| Query                                  | Result                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `base`                                 | A suggestion for Base, and the tokens that have `base` in their symbol or name.                                          |
| `usdc base` or `base usdc`             | The USDC tokens on Base.                                                                                                 |
| `usdc` with the Ethereum filter        | The USDC tokens on Ethereum. Below them, an `On other networks` section shows a maximum of eight tokens on other chains. |
| An address that is not in the registry | A row to import the token, with an `Unverified` warning.                                                                 |

The picker searches the loaded lists when the user types. After 250 ms, it sends a request to the API for the tokens that are not in `top.json`. With a network filter, the picker does not send the request if `top.json` has all the tokens of that network. This is true for 20 of the 23 chains. `On other networks` shows results from the loaded lists.

## The page loads data when the user moves to a picker

When the user hovers over a token button or the button gets the focus, the page loads `top.json` and reads all balances. `top.json` is the same for all users. Thus, S3 sends the file without the API. The API reads the same file to rank results.

`top.json` has the native token of each chain. Thus, the browser makes the network rail from it, with the names from the chain configuration of the bridge. The destination picker opens with the same-asset tokens from the selection. The swap tokens show after the page loads `top.json`.

```mermaid
sequenceDiagram
  actor User
  participant Browser
  participant S3
  participant API
  participant RPC as Chain RPCs
  Browser->>API: GET selection when the page loads, 0.5 KB
  User->>Browser: Hovers over a token button or gives it the focus
  par At the same time
    Browser->>S3: top.json, 201 KB, in the cache after the first download
  and
    Browser->>API: GET balances on the Alchemy chains, 2 to 3.5 seconds
  end
  Browser->>RPC: Balances on the other chains, with the addresses in top.json
  User->>Browser: Opens a picker
  Note over Browser: The same-asset tokens from the selection show first
  User->>Browser: Types a query
  Note over Browser: The browser searches the loaded lists
  Browser->>API: GET search after 250 ms, for the tokens that are not in top.json
```

Ethereum, Arbitrum One, and Base have more tokens than `top.json` keeps. They have 6,350, 2,875, and 1,201 tokens. To read their balances, the browser needs their chain files. Thus, the API reads the balances on these chains and on Arbitrum Nova. These four chains use Alchemy, and the API uses a server key for Alchemy. The browser reads the balances on all other chains, with the addresses in `top.json`. `top.json` has all the tokens of these chains. These chains use public RPCs, which limit the requests from each IP address. On the server, all users send their requests from the IP addresses of Vercel. For an active wallet, the read takes 2 to 3.5 seconds. Because the read starts on hover, the user does not see most of this time. If the user does not move to a picker, the read does not start.

When the user opens a picker, the page reads the balances again if the last read is older than 5 minutes. It also reads them again if a transfer occurred after the last read. The balances response has the LiFi price of each token in the wallet. Each 15 seconds, the form reads the balances of the two selected tokens. Each 60 seconds, it gets the prices of these tokens and of the native tokens of their chains.

After each upload, the token-lists job calls a revalidation endpoint on the portal. The API then deletes its cached registry files and the CDN responses that it made from these files. S3 sends the files with `max-age=300` and `stale-while-revalidate=3600`. Thus, a browser can keep an old `top.json` for a maximum of 5 minutes. After this time, the browser shows its copy immediately and asks S3 for a new version in the background. If the file did not change, S3 sends `304` with no body.

| Visit           | Now    | This design           |
| --------------- | ------ | --------------------- |
| Open the bridge | 218 KB | 0.5 KB                |
| Open a picker   | 218 KB | 201 KB more, one time |
| Open both       | 218 KB | approximately 202 KB  |
| Average visitor | 218 KB | 41 KB to 55 KB        |

The sizes are compressed, and they do not include prices and balances. The appendix lists all the downloads. The average uses the PostHog rates for picker opens. Some users hover over a token button and do not open a picker. Thus, the real average is higher.

## Limitations

- The picker shows only the tokens in `top.json`. To find other tokens, the user must search.
- Prices come from the LiFi token registry of the bridge. This registry has only the LiFi chains of the bridge. A token in the wallet on another chain has no dollar value. Thus, it comes after the tokens that have a price.
- The registry can be a maximum of one hour old, because the token-lists job operates each hour.
- The browser gets the tokens of a chain only from `top.json`. Thus, `top.json` must keep all the tokens of each chain that does not use Alchemy. Now, the largest of these chains is Robinhood Chain, with 423 tokens. If a chain has more than 1,000 tokens, it must have an RPC with a key.

## Later improvements

- If `top.json` must be smaller, start with the logo URLs. They are 60 KB of the 201 KB compressed. The token-lists job can write a short logo ID, and a portal image route can send the image.

# 4. Implementation Plan

The picker replaces the current token management in one release.

## The API

All endpoints are under `/api/token-registry/files`. All endpoints use `GET`, except `revalidate`, which uses `POST`. The Vercel CDN keeps `selection`, `search`, and `tokens` in its cache for 1 hour, with the `token-registry` cache tag. It keeps `prices` for 30 seconds. `balances` is `private, no-store` and has a rate limit.

The responses use the `Token` type of `top.json`.

```ts
// A destination token lists the providers that reach it from the source.
type DestinationToken = Token & { providers: ('canonical' | 'layerzero' | 'lifi')[] };
```

### `GET selection`

The page calls this endpoint when it loads and after each selection. After a destination selection, the response is the new transfer. Thus, the page does not send a second request.

```ts
type SelectionParams = {
  sourceChainId: number;
  sourceToken?: string; // the default is the native token
  destinationChainId?: number; // the default is the first chain that the source reaches
  destinationToken?: string; // the default is the default token of the chain
  // The side that the user selected last. The API keeps this side and changes the other side if necessary.
  // 'source' replaces a destination that the new source does not reach.
  // 'destination' replaces a source that does not reach the selected token.
  picked?: 'source' | 'destination'; // the default is 'source'
  // A smart contract wallet: a destination selection does not change the source.
  lockSourceChain?: boolean;
  disabledFeatures?: string[]; // the disabledFeatures of the embedded bridge
};

type Selection = {
  sourceToken: Token;
  // Each chain that the source reaches.
  destinationChains: {
    chainId: number;
    defaultToken: DestinationToken;
    tokens: DestinationToken[]; // the same-asset tokens
    lifi: boolean; // the source reaches all isLifi tokens on the chain through LiFi
  }[];
  destinationToken?: DestinationToken;
  batchDeposit: boolean; // true if the transfer can be a batch deposit
  maxAmount?: string; // the limit of the pair, in token units
  notice?: string; // the reason why the API changed or refused the request. The form shows it.
};
```

### `GET search`, `GET tokens`, `GET balances`, `GET prices`, and `POST revalidate`

```ts
// GET search: a maximum of 50 results, best first.
type SearchParams = { q: string; chainId?: number }; // chainId limits the results to one chain
type SearchResponse = Token[];

// GET tokens: the metadata of a maximum of 50 tokens, for the transaction history.
// For example, ids=1:0xa0b8...,42161:0xaf88... asks for USDC on Ethereum and on Arbitrum One.
type TokensParams = { ids: string }; // chainId:address pairs, separated by commas
type TokensResponse = Token[]; // a token that is not in the registry comes from its contract, with no logoURI

// GET balances: all registry tokens that the address has on Ethereum, Arbitrum One, Arbitrum Nova,
// and Base, in the smallest unit of the token.
type BalancesParams = { address: string };
type BalancesResponse = {
  // priceUSD is absent if LiFi has no price.
  tokens: (Token & { balance: string; priceUSD?: number })[];
  failedChainIds: number[]; // the chains where the read failed
};

// GET prices: the USD price from LiFi by `${chainId}:${address}`, for a maximum of 20 tokens.
type PricesParams = { tokens: string }; // chainId:address pairs, separated by commas
type PricesResponse = Record<string, number>; // a token with no price is absent
```

After each upload, the token-lists job calls `POST revalidate` with a shared secret. The API then deletes its cached registry files and the `token-registry` tag in the CDN. Thus, the next request reads the new files.

## The token-lists job

[token-lists#214](https://github.com/OffchainLabs/arbitrum-token-lists/pull/214) contains the job. Each hour, the job does these steps:

1. It builds the mainnet registry and the testnet registry.
2. It removes each token that LiFi flags, if no other source lists the token.
3. It divides each chain file that is larger than 1.25 MiB into parts.
4. It uploads the files to S3.
5. It calls `POST revalidate`.

Each hour, a different workflow examines the age of `index.json`. If the file is older than 3 hours, the workflow sends an alert to Slack.

## The bridge code that the picker replaces

- `useSelection` replaces `useSelectedToken` and `useDestinationToken`.
- The picker replaces the network dialogs, `TokenSearch`, and `DestinationTokenSearch`.
- `batchDeposit` from `GET selection` replaces the batch support that the browser calculates now.
- This change removes `ERC20BridgeToken`, `bridgeTokens`, `TokenListSyncer`, and `useTokenLists`.
- The code that gets token data from these items reads the selected `Token`. Examples are `Route.tsx`, `useRoutesUpdater`, `TokenPriceUtils`, `useTokenDecimals`, and `TokenInfo`.

Now, the transaction history gets token logos from the lists. The browser reads the symbol and the decimals of each token from its contract. In this design, all rows get the three values from `GET tokens`: deposits, withdrawals, and LiFi transfers. The API reads them from the chain files. If the registry does not have a token, for example an imported token, the API reads the symbol and the decimals from the contract. This token has no logo.

## Analytics

The picker keeps the events `Token Picker Opened`, `Token Search Performed`, and `Token Selected`. Thus, the PostHog dashboard keeps its history. The events get these new properties:

- The chain of the token.
- The section of the list that contains the selected token.
- The network filter.
- A flag that shows if the selection changed the source.

`Token Selected` sends the address of the token on its own chain. There are two new events: `Token Network Filter Selected` and `Token Imported`.

# 5. Testing Plan

The token-lists repo has tests for the generator. The tests examine the order and the limit of `top.json`, the counterpart matches, the tokens that LiFi flags, and each token field.

The API tests examine these items:

- Each step of the default sequence.
- Each provider and each block list.
- The import of a token that is not in a list.
- The canonical route of a token that has no child token.
- Each source change after a destination selection.
- `lockSourceChain`.
- Each pair rule and each disabled feature.
- `batchDeposit`.
- A balance read where one chain fails.

The acceptance tests use fixed registry fixtures, and each goal has a test. These behaviors need a specific proof:

| Behavior          | Necessary proof                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- |
| Initial render    | The form renders from one selection that is smaller than 1 KB. It does not load a registry list.                 |
| Search            | `usdc base` and `base usdc` show USDC on Base. A search finds a token that is not in `top.json`.                 |
| Source selection  | The form shows the default destination. A destination that the user selected stays if the new source reaches it. |
| Destination first | From ETH on Ethereum, a selection of XAI on Xai changes the source to XAI on Arbitrum One.                       |
| URL               | Existing links, which include legacy links and batch deposit links, open the same transfer.                      |
| Batch deposit     | The form offers a batch deposit only if the selection has `batchDeposit`.                                        |
| Custom chain      | Add a chain in the settings, select it, import a token, deposit, withdraw, and claim.                            |
| Embedded bridge   | With `disabledFeatures=batch-transfers`, the form does not show a batch deposit.                                 |
| Smart wallet      | A smart contract wallet cannot select a token that the source does not reach.                                    |

# 6. Appendix

## The downloads of the user

These values are from November 18, 2026, with a registry of 23 chains. The values for the current bridge come from the production bridge on the same day, from Ethereum to Arbitrum One. The selection and `top.json` rows include the route fields of this design. These two rows are from November 20.

| Download                    | When                      | Tokens |      Raw | Compressed |
| --------------------------- | ------------------------- | -----: | -------: | ---------: |
| Selection, Ethereum ETH     | page load, token change   |      7 |   5.2 KB |     0.5 KB |
| `top.json`                  | hover over a token button |  3,597 |   795 KB |     201 KB |
| Search for "usdc"           | picker search             |     50 |    11 KB |     2.5 KB |
| Balances, one active wallet | hover over a token button |    322 |    86 KB |      23 KB |
| Current token lists         | each page load            |        | 1,210 KB |     218 KB |
