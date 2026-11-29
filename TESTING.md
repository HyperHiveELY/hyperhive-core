# What the tests actually exercise

`tests/mainnet-flow.test.ts` simulates both the AI and the exchange. It sends no order. Its name describes the application flow, not a mainnet test. It uses real wallet signatures, application code and embedded SQL, with simulated market state, fills, approvals and acknowledgements. It does not validate a deployed signer, hardware identity, mainnet permissions or actual bracket execution.

No default Vitest test places a real Hyperliquid order. The opt-in Anvil test sends transactions to a local chain. The separate `npm run testnet:e2e` command sends real testnet orders; it is not part of Vitest and has not been run with funded credentials here. See [VERIFY.md](VERIFY.md) for its setup and limits.

## Running the checks

```sh
npx tsc --noEmit
npx vitest run tests
npx vite build
git diff --check
```

If Vite cannot write its temporary bundled config through the dependency directory in a sandbox, use `npx vitest run tests --configLoader runner` and `npx vite build --configLoader runner`. This changes config loading, not assertions. `npm test` also rebuilds contract artifacts before Vitest. Existing contract tests need those artifacts in `contracts/out`. Use `npm run contracts:build` if they are absent or stale.

Two suites require a listener: `signer-db-transport.test.ts` and the loopback receiver case in `monitor-drill.test.ts`. A sandbox `listen EPERM` is an environment failure, not a passed test. Ignore only that specific error in those two files for a sandbox-only check; run them again in an environment that allows listeners before claiming transport validation.

`postgres.test.ts` is skipped unless `HYPERHIVE_TEST_DATABASE_URL` is set to an isolated test database. It creates application rows there. `deployment-rehearsal.test.ts` is skipped unless `HYPERHIVE_TEST_ANVIL=1` and Anvil is available. Anvil's chain ID is set to 99901, but it is a local chain without Elysium consensus or live state. Record skipped tests separately from passes.

## Inventory

Every test file directly under `tests/` is listed below, grouped by layer. `—` means that boundary is not exercised. “Fixture” means hand-built input, without a live service. “Mock” means the service call or implementation is replaced. “Embedded SQL” means the real schema and SQL run in PGlite in memory, without a Postgres server, TCP, TLS or cross-process locks. “Clock” means the wall clock is real; fixtures may still contain historical timestamps. “Input time” means a test supplies timestamps directly. Neither is a simulated long-running deployment.

### Pure logic and cryptography

| File in `tests/` | AI | Exchange | Chain | Database | Time | Real work |
| --- | --- | --- | --- | --- | --- | --- |
| `eko-canonical.test.ts` | — | — | — | — | — | Canonical JSON, hash inputs and invalid-value handling. |
| `eko-format.test.ts` | Fixture content | — | — | — | — | Schema and format validation. |
| `elysium.test.ts` | — | — | Fixture deployment data; no RPC | — | Input time | Real EIP-712 signatures, chain binding and runtime-byte comparison. |
| `execution.test.ts` | — | Mock order calls and SDK error objects | — | — | — | Response classification, partial results and uncertainty handling. |
| `exits.test.ts` | — | Fixture market and position | — | — | Input time | Position-reduction calculation and interval rules. |
| `extra-origins.test.ts` | — | — | — | — | — | Configuration origin parsing. |
| `funding-plan.test.ts` | — | Fixture account state | — | — | — | Funding-plan calculations and explanations. |
| `indicators.test.ts` | — | Fixture candles | — | — | Input candle times | Indicator calculations. |
| `integration-deployment.test.ts` | — | — | Locally built deployment inputs and ABI data | — | Input samples | Deployment encoding, addresses and drawdown calculations; no broadcast. |
| `integration-wallet.test.ts` | — | — | Fixture auditor vote | — | Input hour | Real authenticated encryption and vote commitment hashing. |
| `matching.test.ts` | — | Fixture fills | — | — | Input time | Fill-to-intent matching and venue-event classification. |
| `proof.test.ts` | — | Fixture order body | — | — | Input time | Real slip signatures, sequence links and Merkle roots. |
| `recovery-continuity.test.ts` | — | Fixture fill history | — | — | Input time | Attribution and continuous-position checks. |
| `risk-properties.test.ts` | Fixture card | Generated market and account inputs | — | — | Clock and input timestamp | Property-based sizing checks with fast-check. |
| `risk.test.ts` | Fixture card | Fixture market and account | — | — | Clock and input time | Sizing, exit decisions, policy schemas and real policy signatures. |
| `wallet.test.ts` | — | — | — | — | — | Real key generation, wallet encryption and decryption. |

### API, accounting and AI boundaries

| File in `tests/` | AI | Exchange | Chain | Database | Time | Real work |
| --- | --- | --- | --- | --- | --- | --- |
| `ai-testing.test.ts` | Usage/reservation fixtures; no inference | — | — | Embedded SQL | Clock | Test-access flags, reservations and token accounting. |
| `api.test.ts` | Budget reservations only | — | — | Embedded SQL | Clock | Fastify request injection, sessions and validation; no listening server. |
| `auto-exits.test.ts` | — | Mock snapshots, positions, orders and metadata | — | Embedded SQL | Clock and fixture timestamps | Exit plans, API authorization and rendered dashboard data. |
| `crew-models.test.ts` | Mock catalog reads/HTTP, settings and inference | Fixture market | — | Embedded SQL | Clock | Model selection, price calculations, API ownership and accounting. |
| `crew-unlock.test.ts` | — | — | — | Embedded SQL | Clock; fixed crew issue time | Real owner signatures, deterministic unlock message bound to the seal’s own issue time, double-signature check against a randomized signer, WebCrypto sealing on a private key copy, tamper and mismatch rejection, the write-once owner-only key-seal API that needs the crew key's proof and has no delete route, and React server rendering of the unlock dialog with `location` mocked. |
| `dashboard.test.ts` | Stored card fixtures | Stored activity fixtures | — | Embedded SQL | Clock | Dashboard queries, aggregation and API responses. |
| `funding-api.test.ts` | — | Mock account state and account role | — | Embedded SQL | Clock | Authenticated funding API and account ownership checks. |
| `hive-drops.test.ts` | Settings mocked; no inference | — | Mock RPC balances, contract state and transaction data | Embedded SQL; one transaction failure injected | Date mocked in time cases | Eligibility, challenge state, issuance and replay handling. |
| `hosted-crew-api.test.ts` | Settings only | Mock venue reads | Mock RPC and attestation verification | Embedded SQL | Clock | Signed policy/control validation and public API route behavior. No genuine hardware quote. |
| `integration-access.test.ts` | — | Signer controls mocked; no order | — | Embedded SQL | Clock | Terms and regional access decisions through real API code. |
| `integration-benefits.test.ts` | Settings only | — | Mock token and entitlement reads | Embedded SQL | Clock | Benefit assignments and limit calculations. |
| `integration-hosting.test.ts` | Model settings mocked | — | Configured addresses are fixtures | — | — | Compose-bundle generation from mocked integration settings; no deployment. |
| `integration-metrics.test.ts` | — | Mock funding and portfolio history | — | Embedded SQL | Clock and input samples | Metric aggregation and idempotent funding storage. |
| `integration-payments.test.ts` | — | — | Mock RPC transaction and token-transfer results | Embedded SQL | Clock | Invoice/accounting state and payment validation. |
| `integration-telegram.test.ts` | — | — | — | Embedded SQL | Clock | Notification state; Telegram HTTP and private settings are mocked. |
| `integration-verification.test.ts` | — | Stored record fixtures | Mock settlement RPC and x402 service | Embedded SQL | Clock | Paid verification routes and idempotent settlement bookkeeping. |
| `payment-challenges.test.ts` | — | — | Mock x402 authorization service; no chain settlement | Embedded SQL | Clock | Real headers, route challenge handling and invoice recovery. |
| `policy-renewal.test.ts` | — | Mock venue state | — | Embedded SQL | Clock and expired-policy inputs | Real signed policy renewal and API checks. |
| `ppq.test.ts` | Mock HTTP responses and errors | — | — | — | Real timeout machinery; injected timeout/errors | Provider request encoding, JSON parsing and no automatic retry after uncertain billing. |
| `provider-boundaries.test.ts` | Mock fetch/errors | — | — | — | Timeout errors supplied directly | Provider error classification, redaction and format fallback. |
| `quick-start.test.ts` | — | Mock market list | — | Embedded SQL | Clock | Start-card rules from one amount, the start amount stored with the crew within its limit, atomic crew and sealed-key creation with mismatch rollback, wallet unlock after a policy renewal, write-once seals, and server-rendered start card and setup states. |
| `scan.test.ts` | Mock model catalog, credentials and inference | Mock market list/snapshots | — | Embedded SQL | Date and timers mocked in cache/budget cases | Scanner validation, shared reads, spend reservations and API behavior. |
| `schedule.test.ts` | No inference | — | — | Embedded SQL | Input time | Atomic scan claims and cadence. |
| `static-rate-limit.test.ts` | — | — | — | Embedded SQL | Clock | Fastify injection against static and API rate limits. |
| `tokens.test.ts` | Usage and pricing fixtures; no inference | — | Supplied payment-event fixtures; no RPC | Embedded SQL | Clock | Token billing, reservation/settlement arithmetic and replay checks. |
| `wallet-check.test.ts` | — | Mock account, orders, prices and funding | — | — | Fake timers in cache cases; clock elsewhere | Account summary calculations, TTL cache, Fastify injection and request logging. |

### Signer, worker and evidence verification

| File in `tests/` | AI | Exchange | Chain | Database | Time | Real work |
| --- | --- | --- | --- | --- | --- | --- |
| `archive-worker.test.ts` | — | Mock fills and order lookup | No chain RPC | Embedded SQL | Fake Date | Real signatures, acknowledgement checks, fill classification and hourly roots. |
| `auditor-operator.test.ts` | — | Hour audit result mocked | Mock RPC, simulation, writes and transaction completion | Files for round state; no DB | Mock block time and accelerated timer | Operator state machine, real commitment hashing and persisted reveal state. |
| `hosted-signer.test.ts` | — | No real exchange calls | Mock RPC enrollment and root posting | Embedded SQL | Clock | Engine initialization checks, identity binding and archive flow; dstack keys, quote and measurement inputs are simulated. |
| `independent-audit.test.ts` | — | Mock fills/order status | Mock RPC, archive HTTP and hardware-quote verifier | — | Fixture block/hour data and clock | Real signatures and hour/record verification logic. “Independent” describes the algorithm, not a live independent audit. |
| `local-signer.test.ts` | Model/key settings mocked; no inference | Mock approvals/account state | No live chain; dstack mock rejects use | Embedded SQL and temporary key files | Clock and explicit future verification time | Local key derivation, pinning, real signatures, readiness and control checks. |
| `mainnet-flow.test.ts` | Mock model validation and inference | Fully simulated client, fills, orders, approvals and prices | Local signing; anchor mocked in scheduling case | Embedded SQL | Clock; entry delay set to zero in fixture | Existing engine entry, exits, recovery and real slip/card/policy signatures. No order is sent. |
| `owner-trades.test.ts` | Owner-supplied cards; no model call | Mock venue and exchange client | Local identity; dstack mocked | Embedded SQL | Clock; engine delay bypassed by fixture | API ownership, signed cards, risk logic, paper execution and engine entry. |
| `paper-strategies.test.ts` | Mock provider and model/settings reads | Fixture market; paper fills | — | Embedded SQL | Clock and input timestamps | Paper strategy selection, review and accounting. |
| `paper.test.ts` | Mock provider and model/settings reads | Fixture market; paper fills | — | Embedded SQL | Clock and input timestamps | Paper account, execution and failure handling. |
| `signer.test.ts` | — | Entry/exit/control methods mocked | Anchor mocked; dstack mocked | Embedded SQL | Clock and expired-policy inputs | Top-level signer scheduling and account-policy binding. It does not test bracket execution. |
| `testnet-e2e.test.ts` | Synthetic card/body | Fixture orders and fills; no request sent | No RPC | — | Clock and input timestamps | Real signatures, run-fill matching, bracket predicates, transfer inventory and production network rejection. It does not run the testnet script. |
| `venue-boundaries.test.ts` | — | Mock SDK metadata, candles, prices, fills and state | — | — | Clock and fixture candle times | Snapshot construction, closed-candle filtering, cache behavior and pagination. |
| `verify-trail.test.ts` | — | Saved synthetic fills and order status | Saved synthetic root, round and registry fields | — | Fixed fixture timestamp | Real signatures, Merkle paths, altered-evidence rejection and offline CLI subprocess/files. No live chain or exchange check. |

### Browser state and rendering

These suites run as Node tests. Browser objects are simulated where listed. They do not drive a browser, connect a wallet extension or measure rendering in a real viewport.

| File in `tests/` | AI | Exchange | Chain | Database | Time | Real work |
| --- | --- | --- | --- | --- | --- | --- |
| `auto-exits-wallet.test.ts` | — | Mock SDK approvals, positions and order methods | Wallet connector mocked | Mock localStorage and browser locks | Clock | Exit-agent orchestration and real wallet encryption. |
| `checkout-bridge.test.ts` | — | — | Fixture deposit calldata | — | — | Real ABI encoding and deposit validation. |
| `crew-journey.test.ts` | — | Fixture readiness | — | — | — | Next-step selection. |
| `dashboard-navigation.test.ts` | — | — | — | — | — | Navigation and exit-selection mapping. |
| `integration-wallet-switch.test.ts` | — | — | Mock browser wallet events | Mock localStorage | — | Wallet-switch invalidation and state behavior. |
| `language.test.ts` | — | — | — | Mock localStorage | — | Real translation dictionary and subscription logic; window/document mocked. |
| `model-pricing.test.ts` | Fixture catalog/prices | — | — | — | — | Price formatting and model comparison. |
| `owner-wallet-replacement.test.ts` | — | — | — | Mock localStorage | Clock | Real key encryption/archive recovery; document, window and object URLs mocked. |
| `trading-catalog.test.ts` | — | Fixture markets and volume | — | — | Input samples | Normalization, filtering, identity and volume calculations. |
| `trading-live.test.ts` | Fixture decision cards | Fixture account, prices and orders | — | — | — | React server rendering, crew isolation and control selection. The API callback is a mock and is not called. |
| `wallet-providers.test.ts` | — | — | Mock injected wallet providers | Mock localStorage | Fake timers | Wallet discovery and provider classification with simulated window events. |

### Infrastructure and contracts

| File in `tests/` | AI | Exchange | Chain | Database | Time | Real work |
| --- | --- | --- | --- | --- | --- | --- |
| `config-persistence.test.ts` | Settings fixtures only | — | — | Mock pg connection/release errors | Clock | Real temporary configuration files, permissions and serialization; advisory-lock error handling against a mock client. |
| `contracts.test.ts` | — | — | Local EthereumJS VM with compiled contract bytecode | — | Block timestamps supplied | Real EVM execution and contract assertions. No live RPC or deployed-network state. |
| `deployment-rehearsal.test.ts` | — | — | Opt-in local Anvil, test balances/token code | Embedded SQL | Local blocks and clock | Real local transactions, deployment verification and token accounting; skipped by default. |
| `mcp-surface.test.ts` | — | Mock API fetch | — | — | — | Tool registration and request mapping; MCP server and stdio SDK objects mocked. |
| `monitor-drill.test.ts` | — | — | Mock RPC blocks, logs and state | Mock DB, health and settings | Mock block values; clock for process | Monitor calculations; real loopback HTTP delivery in one test; GitHub delivery mocked. No live incident is sent. |
| `network-state.test.ts` | — | — | Mock RPC code, relationships, balances and blocks | — | Mock block timestamp and clock | Network response assembly and contract relationship validation. |
| `postgres.test.ts` | Reservation fixtures only | — | No chain call | Opt-in real Postgres via two clients | Clock | SQL concurrency, rollback and advisory locks; skipped without test DB URL. |
| `production.test.ts` | Readiness fixtures only | — | — | Embedded SQL | Clock and stale heartbeat inputs | Production configuration checks, CSP and readiness; integration settings mocked for access case. |
| `service-lifecycle.test.ts` | Mock worker functions | Mock venue/engine | Archive/audit/anchor work replaced | Mock DB and locks | Shutdown signals simulated; no long run | Service startup/shutdown orchestration. API listener and process exit are mocked. |
| `signer-db-transport.test.ts` | — | — | — | TCP echo endpoint, not Postgres | Clock and short-lived test certificates | Real OpenSSL certificates, loopback TCP, mutual TLS and identity refusal. Requires permission to listen. |

`tests/fixtures.ts` is a shared fixture module, not a test suite. It generates a temporary wallet, signs sample policies and supplies sample market values. It makes no AI, exchange or chain request, and opens no database. Its policy times use the real clock.

## What remains outside these results

Passing tests do not establish live exchange behavior, actual transfer permissions, a running enclave's identity, production Postgres performance, public archive availability or current chain configuration. A real validation needs the evidence pack in [VERIFY.md](VERIFY.md), funded testnet results, deployment checks and service observations. Preserve failures and unattempted cases in those reports. Do not relabel a simulation as a live trade.
