# HyperHive status

Checked 28 Nov 2026, 21:15 UTC, against the live API, Kinetiq Elysium (chain 99901) and Hyperliquid mainnet. Refresh it any time with `npm run status`.

## In one paragraph

The public tools on hyperhive.tech are live: the AI scanner, the wallet check, auto exits, Liquidation Watch and the $HIVE holder drop. Crew trading on Hyperliquid mainnet is in studio validation, and **the first live crew trade has been made and verified end to end** (below). The hosted signer runs the current release on Phala, approved on-chain with no waiting period, and hourly slip roots are anchored on Elysium. The Auditor role is not wired yet, and no third-party security audit has been done.

## First live crew trade (studio validation)

| | |
| --- | --- |
| Time | 28 Nov 2026, 20:24:21 UTC |
| Trade | Long 0.16 HYPE at $62.579 (about $10), Hyperliquid mainnet, crew `6c1d8200-6e01-4ace-a3a0-ed5e61a0414a` |
| Exits placed with the entry | Stop Market $61.661 and Take Profit Market $66.624, full size, reduce-only |
| Hyperliquid order | `618922346155`, fill `340328564030451`, client order ID `0x755587461c30d162d81d36d0802a91d4` |
| Signed slip | `0x755587461c30d162d81d36d0802a91d40bbdd6764316b433537e1e201a822591` |
| Hourly root (20:00 UTC hour) | `0x12e6d742f9c4a95f5adfd2e640b51aa8d9d95beeb22214b627487707033dae43`, 4 signed slips |
| Anchored on Elysium | SlipRoot `0x14F40859807282E3A1cFF1bE0d4Eb1F93BA2739b`, transaction `0x31f875228c2d5824a16babe9e6e672c84804560150fb8ca4e393c3b3e419acaf`, block 12400927 |

`npm run verify:trail -- --crew 6c1d8200-6e01-4ace-a3a0-ed5e61a0414a --fill latest --origin https://hyperhive.tech` passes every step: public fill read from Hyperliquid, order ID matches the signed slip, slip signature chain (6 signatures from sequence 1), the signer's signed acknowledgement matches the fill, hourly archive, Merkle inclusion (2 siblings), on-chain root with `SlipRoot.verifySlip`, and the poster's active signer measurement. The Auditor step reads "not yet wired". Add `--save-bundle DIR` to keep the full evidence. This is a ~$10 validation trade; it shows how the account was traded, not what it will make.

## What is live, what is simulated, what is not done

| Area | State | Evidence |
| --- | --- | --- |
| AI scanner, wallet check, auto exits, Liquidation Watch, $HIVE holder drop | **Live** on [hyperhive.tech](https://hyperhive.tech) | Live scans return real reads; the wallet check reads Hyperliquid directly; Liquidation Watch only sends reduce-only orders. |
| Decision log | **Live** on record pages | Every card, killed and rejected ones too, gets a gapless per-crew number. On-chain card roots switch on with a later SlipRoot update. |
| Trade builder | **Live for studio validation** | Live orders are enabled for the studio validation crew; other crews use virtual funds until trade-card signing opens to them. |
| Live crew trades | **First trade verified** | See above. Public record for that crew: 1 fill matched, 0 unmatched. |
| Hosted signer | **Running** on Phala (Intel TDX), mode `phala` | Image `ghcr.io/hyperhiveely/hyperhive-signer@sha256:bf30e189192c018f84d3dc4fc1e4e6690ec9d6b40aaf62b34969e7c83eb82971`, measurement `0x8537213d99e96d634ffdd6fd582fe1a3afc007862222ffc03fa0a2ecde205dcf`, active in the registry. Identity and quote at `/api/signer/identity`; check with `npm run verify:signer`. |
| Hourly slip roots | **Anchored hourly** on SlipRoot `0x14F4…739b` | Earlier hours (27 Nov 21:00 to 28 Nov 18:00 UTC) remain on the previous SlipRoot `0x705d…7275`. |
| $HIVE locking | **Built, not deployed** | The Tokens page reads "Locking opens soon" until HiveLock is deployed (`npm run deploy:hive-lock`). |
| Auditor | **Not yet wired** | `SlipRoot.auditor()` = `0x000…000`. Until then records are "not audited". |
| Paper crews and the walkthrough | **Simulated** | Paper money and example screens. They prove nothing about real fills. |
| External security audit | **Not done** | Scope to book: [SECURITY.md](SECURITY.md#external-security-review). HyperHive Auditors check trade records; they are not a security audit. |

## Public addresses (Elysium, chain 99901)

| Item | Address | Read from |
| --- | --- | --- |
| SlipRoot | `0x14F40859807282E3A1cFF1bE0d4Eb1F93BA2739b` | `ROOT_CONTRACT` |
| MeasurementRegistry | `0x601da021AbC65a9278484D236C763861CF23C18C`, owned by the team wallet; a new signer measurement is approved in one call | `SlipRoot.registry()`, `owner()` |
| Governance (SlipRoot owner) | `0x48a209B89d8A8a46a5742376fA6683CB5D6da4e5`, no minimum delay | `SlipRoot.owner()`, `getMinDelay()` |
| Root poster (signer) | `0x2397c78dD344F119566AC50c5F311f2453Cf8977` | Latest `SlipRoot.slips(hour)` |
| Previous SlipRoot (history to 28 Nov 18:00 UTC) | `0x705d93541aaf4719d792540ebb92aaf75c4d7275` | earlier hourly roots |
| Auditor | unset (`0x000…000`) | `SlipRoot.auditor()` |
| $HIVE | `0xeb53b31d32efeded72d72711f8c318dbcb415834`, 18 decimals, about 1 billion supply | token contract |

Trading happens on Hyperliquid mainnet.

## Before crews open beyond studio validation

1. Deploy HiveLock and switch locking on.
2. Wire the Auditor and have at least two independent operators.
3. Book the external security review.
4. Open live trade-card signing beyond the studio validation crew.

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
