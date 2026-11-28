# HyperHive status

Checked 28 Nov 2026, 13:00 UTC, against the live API, Kinetiq Elysium (chain 99901) and Hyperliquid mainnet. Refresh it any time with `npm run status`.

## In one paragraph

The public tools on hyperhive.tech are live: the AI scanner, the wallet check, auto exits and the $HIVE holder drop. Crew trading on Hyperliquid mainnet is still in studio validation. **No live crew trade has been published yet**: the public record list has no slips and no fills, and no crew is registered on-chain. Hourly slip roots have been anchored on Elysium since 27 Nov 2026 21:00 UTC. Posting paused from 04:05 to about 15:00 UTC on 28 Nov while the posting wallet was low on gas; the missed hours were posted once it was refilled. The Auditor role is not wired yet, and no third-party security audit has been done.

## What is live, what is simulated, what is not done

| Area | State | Evidence |
| --- | --- | --- |
| AI scanner, wallet check, auto exits, $HIVE holder drop | **Live** on [hyperhive.tech](https://hyperhive.tech) | Live scans return real reads; the wallet check reads Hyperliquid directly. |
| Trade builder | **Interface live.** Live orders from it wait for a hosted signer update | The API refuses live builder orders until trade-card signing is configured on the signer. |
| Live crew trades | **None yet** | Public records: 0 slips, 0 fills. Public crew registry: 1 crew, not started. On-chain crew roster (`SlipRoot.crewCount()`): 0. A crew is registered on-chain before its first hosted entry. |
| Hosted signer | **Running** on Phala (Intel TDX), mode `phala` | `/api/ready` reports the signer up. Published measurement `0x94159f04436175c922d4975791ef15e7ef085b76a6919ed4bca720f323dd76ad`. Independent quote verification: `npm run verify:signer` (see AGENT-PERMISSIONS.md). |
| Hourly slip roots | **Anchored hourly** since the 27 Nov 21:00 UTC hour, all empty so far (0 slips). Paused 28 Nov 04:05 to about 15:00 UTC while the poster was low on gas; the missed hours were then posted | `SlipRoot.lastHour()` read 28 Nov 14:00 UTC at 15:25 UTC. Poster `0x2397c78dD344F119566AC50c5F311f2453Cf8977` holds about 0.44 HYPE on Elysium, about 0.0008 HYPE a day at current gas |
| Auditor | **Not yet wired** | `SlipRoot.auditor()` = `0x0000000000000000000000000000000000000000`. `setAuditor` is a one-time owner call through the governance timelock; Auditor bonds are a later step. Until then records are "not audited". |
| Paper crews and the walkthrough | **Simulated** | Paper money and example screens. They prove nothing about real fills. |
| External security audit | **Not done** | Scope to book: [SECURITY.md](SECURITY.md#external-security-review). HyperHive Auditors check trade records; they are not a security audit. |

## Public addresses (Elysium, chain 99901)

| Item | Address | Read from |
| --- | --- | --- |
| SlipRoot | `0x705d93541aaf4719d792540ebb92aaf75c4d7275` | `ROOT_CONTRACT` |
| MeasurementRegistry | `0xA3Bb08B0CAD14157B2F44662750a72c0557be6Da` | `SlipRoot.registry()` |
| Governance timelock (owner) | `0x146Fe93af213d34bd16268F3E0eCc88aC537dAdd`, delay 172,800 s (48 h) in the current deployment; the no-delay core contracts replace it at the next deployment | `SlipRoot.owner()`, `getMinDelay()` |
| Root poster | `0x2397c78dD344F119566AC50c5F311f2453Cf8977` | Latest `SlipRoot.slips(hour)` |
| Auditor | unset (`0x000…000`) | `SlipRoot.auditor()` |
| $HIVE | `0xeb53b31d32efeded72d72711f8c318dbcb415834`, 18 decimals, about 1 billion supply | token contract |

Trading happens on Hyperliquid mainnet.

## Before crews open beyond studio validation

1. Top up the root poster and confirm hourly roots resume.
2. Deploy the no-delay core contracts (Governance, MeasurementRegistry and SlipRoot) and switch the app to them. Then redeploy the signer with the protective-order fix, restricted agent scope and identity publishing, and approve its measurement and poster in one call, with no waiting period.
3. Run `npm run testnet:e2e` and publish its report.
4. Make one studio validation trade and publish its evidence pack (VERIFY.md), checked with `npm run verify:trail`.
5. Wire the Auditor and have at least two independent operators.
6. Book the external security review.

## Empty hours and archive labels

An empty hour has zero signed slips. Its Merkle root can be zero and still be posted on-chain. The nonzero `postedAt` field establishes that the hour exists. Empty hours maintain the consecutive archive while crews have not started trading; they are not trades or an Auditor result.

The local archive reportedly includes 27 Nov 2026 at 18:00–20:00 UTC, before chain anchoring began. The API derives labels from the configured SlipRoot at one block, without a fixed launch date:

| Label | Meaning |
| --- | --- |
| `PRE_CHAIN` (pre-chain) | No on-chain root for this hour, and the hour predates the first posted hour. It is a local archive that the current contract sequence cannot append later. |
| `PENDING` | No on-chain root yet, and the hour is not known to precede the chain archive. A later hour can still be posted. A new deployment with no roots stays pending. |
| `ANCHORED` | The on-chain digest and count match the local archive. This does not mean Auditors have checked the trades. |
| `MISMATCH` | The hour is posted, but its digest or count differs from the archive. Investigate it; do not treat it as verified. |
| `UNKNOWN` | A required RPC read failed. No claim about anchoring can be made. |
| `UNCONFIGURED` | This API has no root contract configured. Local archives do not establish chain evidence. |

An unset Auditor means the one-time wiring step has not happened. The team plans bonds later. Wiring, operator funding and participation must be checked separately before describing Auditors as running. Missing match roots are not evidence of successful record checks.

## Refresh the public snapshot

```bash
npm run status
npm run --silent status -- --json
```

The command uses only existing public read routes, Elysium calls and Hyperliquid market data. It prints the UTC check time, public record counts, the paginated crew count, first and latest root hours, the first posting time, up to 24 recent hours' empty counts, Auditor address, the registry state of the latest poster and published measurement, and $HIVE metadata. It does not enumerate every historical registry measurement or verify a TDX quote. A successful read is not a launch approval. Errors remain `unavailable` and produce exit code 1; JSON still includes the checks that succeeded.

Before opening crews beyond studio validation: update the signer, record a completed live trade with its matching evidence, verify the running signer and chain settings, complete Auditor wiring and bonds, and book the external security review. [TEAM] Add evidence and dates as each step is completed.
