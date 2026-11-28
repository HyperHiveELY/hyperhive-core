# Verify one trade

The verifier is read only. It needs no wallet key. A passing result links one public fill to a signed intent and an hourly root. It does not establish future performance, absence of other trades, or the security of the full service.

## Current evidence status

This checkout contains no evidence pack for a live crew trade. `LIVE_TRADING_ENABLED` defaults to `false`. The production environment example uses an operator-supplied origin and contract settings. Neither that default nor the unit tests establish the live service's state.

The public record and crew-registry URLs could not be reached from the validation environment. Their current contents are **unverified**, so this document does not claim that a live crew trade exists. [TEAM] Save the responses from `https://hyperhive.tech/api/records` and `https://hyperhive.tech/api/crew-registry`, with the observation time. If they are empty, report: “No live crew trade exists in the public records yet; the public records and crew registry are empty.” An empty response alone does not rule out activity outside that public record.

## Run the trail verifier

Use the repository's Node and npm versions and install its locked dependencies. Replace bracketed values before running:

```sh
npm run verify:trail -- --crew '[TEAM: crew UUID]' --fill latest \
  --origin https://hyperhive.tech --save-bundle evidence-pack
npm run verify:trail -- --account '[TEAM: crew account address]' \
  --fill 'oid:[TEAM: order ID]' --origin https://hyperhive.tech --json
npm run verify:trail -- --crew '[TEAM: crew UUID]' \
  --fill 'tid:[TEAM: trade ID]' --origin https://hyperhive.tech --json
npm run verify:trail -- --bundle evidence-pack --json
```

A bare numeric fill ID is rejected. `oid:` selects the latest fill part of that order, and the verifier also checks cumulative size across all downloaded parts for that order. `latest` selects the most recent public fill since the crew's recorded creation time. Account lookup pages through the public crew registry. A crew UUID can also be the first positional argument and the fill selector the second.

The default SlipRoot is `0x705d93541aaf4719d792540ebb92aaf75c4d7275`, supplied for this task. `--root` or `ROOT_CONTRACT` can override it. The verifier checks chain ID 99901 and uses the Elysium RPC in `packages/core/chain.ts`; `--rpc` or `ELYSIUM_RPC` can override the RPC. This default address is a verification target, not a statement that this run checked its deployment. `--network` or `HYPERLIQUID_NETWORK` selects the Hyperliquid network, with `mainnet` as default. `--origin` or `PUBLIC_ORIGIN` supplies the public API origin; the fallback is the loopback development origin.

The script prints ten steps and exits with code 1 if any step fails or the Auditor is not wired. `--json` emits a machine-readable report. Collection errors remain in `acquisitionErrors`; an unavailable service cannot become a pass. Old orders may fall outside venue retention. An incomplete fill-history page or a reached retention limit fails collection. The public API's recorded creation time is metadata, not proof of the account's first activity.

| Step | What it checks | What it does not establish |
| --- | --- | --- |
| Public fill | Reads the crew account's Hyperliquid fill history and selects a fill. | A signed statement from Hyperliquid, or all activity before the recorded crew start. |
| Order client ID | Reads order status by `oid`, checks market and side, and extracts `cloid`. | That an unknown or expired order can be reconstructed from an acknowledgement alone. |
| Signed slip | Finds exactly one public slip with that client ID and verifies its digest, signature, crew, account, chain and contract. | That the signing key ran trusted software. |
| Previous slip chain | Verifies signatures, sequence numbers and predecessor links from sequence 1. | That the server has disclosed every later slip or every account. |
| Signed acknowledgement | Verifies the signer's signature over its exchange response, the order ID, submission window and fill intent including cumulative size. | A signature by the exchange. The signer made this statement. |
| Hourly archive | Recomputes the recorded hourly root and count; checks each archived slip and the target's presence. | Full service completeness or the absence of an omitted account. |
| Merkle inclusion | Builds and verifies a path using sorted leaves, sorted pairs and promotion of odd nodes. | The truth of the trading decision. The leaf commits to the signed slip body, not to the later acknowledgement. |
| On-chain root | Reads SlipRoot at one sampled Elysium block, checks root, count and poster, and calls `verifySlip`. | Deployment bytecode equivalence, historical finality or a complete chain of hourly roots. The block number and hash are retained for review. |
| Auditor hour | Reads the linked Auditor, its SlipRoot binding, round and finalized match root. An unset address prints `not yet wired`. | A rerun of every auditor calculation or a claim that the hour has zero unmatched fills. |
| Poster measurement | Reads the linked MeasurementRegistry, poster measurement, quote hash and active flag at the sampled block. | Hardware quote validation or proof of the measurement's status at the earlier posting time. |

The archive worker waits five minutes after an hour ends before archiving it. Posting and Auditor settlement are separate processes. Recent fills can therefore have valid signatures while later steps still fail.

`--save-bundle` writes `evidence.json` and `report.json` without overwriting existing files. Retain the complete directory. `evidence.json` contains version, network, capture time, root address, record metadata, full crew slips, downloaded fills, selected order status, hourly archive and the sampled chain fields. `report.json` contains the checks and generated Merkle path. The types in `scripts/verify-trail.ts` define these fields. This is also the schema for a separately assembled bundle of downloaded public responses.

`--bundle` performs no network calls. It recomputes signatures, journal links, intent matches and Merkle paths. Its chain and exchange inputs are saved claims. It cannot authenticate those claims, freshness or the RPC provider. The report has `source: "bundle"` and `independentReads: false`. A passing offline report means internal consistency only. Run online against independent services to compare them. Even an online run relies on its HTTPS and RPC providers; it is not a light-client consensus proof.

## Existing record verifier

```sh
npm run verify -- record.json
npm run verify -- record.json '[TEAM: independently approved measurement]'
npm run verify -- record.json '[TEAM: independently approved measurement]' \
  https://hyperhive.tech 0x705d93541aaf4719d792540ebb92aaf75c4d7275
```

`record.json` needs `slips`. For hardware checking it also needs the published `identity`. For online checking add `record` with `account`, `crewId` and `createdAt`, from `/api/records/:id`. Combine that object with `/api/records/:id/slips`; do not substitute a summary's slip count for the actual slip array.

With only a file, `npm run verify` checks the signature chain and prints its Merkle root. It accepts an empty slip array; that is not a trade validation. With a measurement it checks the hardware identity. With measurement, origin and contract it also checks public fills and anchored archives. Those extra operations require network access. The existing command does not report Auditor settlement or the poster registry mapping; use the trail verifier for those links. Neither command establishes all-account completeness. Keep the independent approved measurement separate from the evidence being tested.

## First studio validation trade: evidence-pack template

Status: **[TEAM: not run / incomplete / independently checked]**. Do not replace a placeholder until its evidence exists.

| Item | Evidence to retain |
| --- | --- |
| Build | [TEAM: commit, dirty-worktree state, source/build digest and dependency lock digest] |
| Scope | [TEAM: Hyperliquid network, Elysium chain ID, crew UUID, account address, start/end observation times] |
| Fill | [TEAM: raw public fill, `oid`, `tid`, order-status response and `cloid`] |
| Slip | [TEAM: signed body, digest, signer, signature, and complete journal through the target] |
| Acknowledgement | [TEAM: response and signer's signature bound to the slip digest] |
| Archive | [TEAM: UTC hour, full hourly slip array, root and count] |
| Inclusion path | [TEAM: target digest, sibling hashes, computed root and contract membership result] |
| Root transaction | [TEAM: real transaction hash, block hash/number, successful execution status and decoded `SlipRootPosted` log] |
| Measurement | [TEAM: registry address, poster, active measurement, quote hash, raw quote and independent review result] |
| Auditor | [TEAM: actual contract address or `not yet wired`, round, match root and settlement transaction] |
| Reports | [TEAM: online `report.json`, offline replay report, independent review result and every unresolved step] |

The trail script records getters at a block. It does not discover the root posting transaction or validate the hardware quote. Add those items separately; never infer a transaction hash from the root digest.

## Testnet engine validation

`scripts/testnet-e2e.ts` sends real orders to Hyperliquid testnet. It has **not been run with funded credentials here**. The helper tests use synthetic exchange evidence and do not send orders.

Supply a dedicated funded testnet account and a distinct testnet agent already approved for that account. Do not use an account with other orders or positions, or a concurrently running trader. `TESTNET_ACCOUNT_KEY` signs the local policy and resume command; it is not used for exchange actions. `TESTNET_AGENT_KEY` signs every exchange action, including transfer probes. Provide these through a process environment or a private environment file, never as command-line arguments or committed files.

```sh
HYPERLIQUID_NETWORK=testnet NODE_ENV=development npm run testnet:e2e
```

Required secret environment variables: `TESTNET_ACCOUNT_KEY`, `TESTNET_AGENT_KEY`. Optional `TESTNET_ACCOUNT_ADDRESS` checks the account derived from the first key. `TESTNET_MARKET` defaults to BTC. `TESTNET_WEEKLY_BUDGET` defaults to 5 and `TESTNET_MAX_ACCOUNT_VALUE` to 1000, both in USDC. These are signed limits, not a promise about the maximum loss. The existing risk engine can reject an entry below the exchange minimum. `TESTNET_REPORT` selects the JSON output filename; the default is `testnet-e2e-report.json`, and an existing report is not overwritten.

For the complete transfer matrix, supply real testnet contexts: `TESTNET_SUBACCOUNT`, `TESTNET_VAULT`, `TESTNET_VALIDATOR`, `TESTNET_HIP3_DEX` and `TESTNET_EVM_RECIPIENT`. The subaccount and destinations must be under the test operator's control. Use a test deployment that implements the relevant EVM receive interface. Missing contexts are `inconclusive`, never a pass. Probes use 1 USDC or 0.01 native tokens. The HIP-3 liquidator probe is the exception: the pinned SDK documents a minimum increment of 1000 quote tokens. Only set that DEX context when the test account is intended for that probe. Accepted transfers can move test funds.

The runner uses an isolated embedded SQL database, temporary settings storage, a generated slip key and a generated signed trade card. It supplies identity fields to the existing Signer object and calls its unchanged `enter`, `exits`, `recover` and `closePosition` methods. It uses the engine's exchange client and nonce source for tampering. It does not replace any engine method or skip the entry delay. It does not exercise production `init`, dstack, AI inference, Postgres coordination, service loops, on-chain crew registration or hourly posting. The existing policy and control formats still contain the literal `mainnet`; this harness preserves that schema. Its actual transport and report are explicitly testnet. These local slips are not evidence of a hosted mainnet deployment.

The entry includes a stop and take-profit. Each case alters a real resting order, calls the engine's exit reconciliation, and checks the full fields afterward. Cases are stop cancellation, wrong side, smaller size, wrong trigger price and non-reduce-only, with both stop and take-profit variants where applicable. A second entry tests a client ID from the closed first position. If the venue refuses the attempted alteration, the report says the engine case was not exercised. It does not count that as a repair. Reset operations remove only injected orders and call the engine again. A failed reset stops dependent cases and marks them unattempted.

The transfer inventory includes `usdSend`, `spotSend`, `withdraw3`, `usdClassTransfer`, `sendAsset`, `agentSendAsset`, `subAccountTransfer`, `subAccountSpotTransfer`, `vaultTransfer`, `cDeposit`, `cWithdraw`, `tokenDelegate`, `sendToEvmWithData`, `hip3LiquidatorTransfer` and `borrowLend`. Deposit/withdraw and lending variants are recorded separately. The external destination for ordinary sends is the test agent address. This inventory follows the pinned SDK, not every future protocol action. The [exchange API documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) and [API-wallet documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets) are reference material; live results determine what happened.

Each attempted probe retains the API result and before/after account, agent, spot, staking, vault and subaccount state. Transport errors are inconclusive. An exchange rejection is only a rejection of those exact parameters; it may reflect balance, recipient or network rules, rather than agent permissions. Every outcome has `authorizationProven: false`. An accepted request makes the report fail the refusal expectation and preserves the observed balances. Immediate snapshots do not establish final settlement on another chain, and valuation changes can affect balances. Do not claim that agent keys cannot transfer based on this test alone.

The runner closes positions, removes its injected orders and matches every run fill to a signed slip, including signatures and cumulative sizes. An unexpected fill from a tampered order fails this check. Cleanup is attempted after failures. If cleanup cannot finish, the report says manual action is required. An interrupted process or lost connection can leave live testnet orders: inspect the account before retrying. Reports retain the exact commit, dirty flag and a digest of the harness, engine and network source files, plus raw slips and fills. No key is written into the report.

`HYPERLIQUID_NETWORK` defaults to `mainnet`. The shared transport selects both InfoClient requests and ExchangeClient signing domains. Production rejects `testnet` during config loading and in the startup configuration checks. No change to the engine's bracket logic is part of this work.
