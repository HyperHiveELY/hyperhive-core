# HyperHive security

## External security review

No third-party security audit has been done yet. HyperHive Auditors check trade records. They are **not a security audit** of the application, contracts or key handling. The Auditor role is not yet wired; see [current status](STATUS.md).

Book an external security auditor for the following scope, in this priority order, before opening crews beyond studio validation:

1. **Signer and key handling.** Key creation, persistence, release, rotation and revocation; TDX verification; permitted signing actions; host and database boundaries.
2. **Stop and take-profit order logic.** Partial fills, failed brackets, retries, cancel/replace races, restart recovery and emergency exits.
3. **Contracts.** Roles, timelocks, measurement registration, root sequencing, one-time Auditor wiring, bonds and accounting.
4. **Record and proof pipeline.** Signed slips, fill matching, missing records, archive roots, replay resistance and independent verification.
5. **API authentication and payments.** Sessions, ownership checks, request origins, rate limits, payment confirmation and duplicate settlement.
6. **Web wallet handling.** Key storage, backups, wallet-unlock sealed copies, signing prompts, account selection, recovery and browser code delivery.

[TEAM] Add the review provider, agreed scope, source revision, dates, report and fix status when booked and completed. Internal tests and automated scans do not replace this review.

## Reporting and incident ownership

HyperHive’s designated public disclosure channel is GitHub Private Vulnerability Reporting. On the official public HyperHive repository, open **Security and quality** and select **Report a vulnerability**. Send the affected version or commit, the impact and the minimum information maintainers need to investigate. Keep wallet backups, credentials and private keys out of the report. [Report privately on GitHub](https://github.com/HyperHiveELY/hyperhive-core/security/advisories/new)

The two HyperHive developers share incident response. Operational alerts are assigned through private GitHub issues.

If the reporting form is unavailable, ask the maintainers for a private contact through a GitHub issue. Share vulnerability details only through the private channel.

| Authority | Holder and powers | Incident action |
| --- | --- | --- |
| Crew account | Browser-held key signs policy, approves/revokes the named agent, transfers or withdraws. The server also keeps a copy encrypted to the owner’s signature of that crew’s unlock message | Unlock with the owner wallet or a backup file. The direct recovery tool needs a backup file. Preserve protective orders until flat. If the unlock message was signed anywhere other than this site, withdraw and replace the crew. |
| Owner account | Signs authenticated session, Pause, Close and Start for its own crew. Its unlock-message signature also opens the crew key | Pause entries. Request Close when appropriate. Check the venue before considering a queue acknowledgement complete. Treat an owner compromise as a crew-key compromise: withdraw and replace the crew. |
| Trading agent | Local seed or measured Phala process, per crew and policy generation | Revoke the agent at HyperCore on suspected compromise. On-chain retirement prevents a compliant signer from opening new exposure. |
| Slip poster | Measured signer funded with Elysium gas | Registers an immutable crew/account binding before its first hosted entry. Posts hourly roots. Stop posting and retire the measurement on compromise. |
| Team wallet | Owns MeasurementRegistry | Approves a signer measurement and binds its poster in one call. It takes effect immediately and is recorded as a public on-chain event; there is no notice period. Retire a suspect measurement through the guardian. |
| Governance | TimelockController with no minimum delay, configured proposer/canceller and open execution of ready operations | Controls one-time auditor wiring, the router allowlist and buy/burn amounts. Scheduled changes can be executed immediately; there is no public notice period. Review current roles on-chain. |
| Guardian | Address specified in deployment inputs | Can retire measurements and halt auditor rounds. Governance alone resumes rounds. User withdrawals and reward claims stay callable. |
| Bonded auditors | Independent operator wallets and their vote backups | Check the public roster, archive and venue, commit, reveal, finalize and claim. Preserve vote backups through restart. |
| Operator and recipients | Host operator controls database, AI credentials, checkout receiver and eligibility settings. Worker, treasury and burn destinations are constructor-bound | Isolate affected hosts, suspend new admissions, reconcile invoice and order journals, rotate exposed service credentials. A database copy includes wallet-unlock ciphertext, which opens only with the owner’s signature. |

The timelock administers its own role grants and revocations and can change its delay only through a scheduled call to itself; it is deployed with no minimum delay. Proposers schedule operations, cancellers cancel pending operations, and anyone can execute a ready operation when the executor role is open. The deployer receives no separate permanent administrator role. The timelock owns SlipRoot and BuyBurn; the team wallet owns MeasurementRegistry directly. Their inherited ownership controls include proposing an ownership transfer, acceptance by the named successor and renunciation. The token recipient holds the initial supply. Each holder can transfer or burn its own tokens or authorize a spender.

The registry owner approves measurements and binds posters to measurements and quotes, immediately and in public on-chain events. There is no waiting period. A bound active poster can register accounts and post roots. The auditor contract alone writes match roots after settlement. BuyBurn governance sets routers and supplies the exact per-call input amount, minimum output and route. FeeSplitter recipients and plan prices are fixed. The guardian can halt new rounds and stop slashing at finalization. Resumption requires governance.

## Trust and invariants

Trust boundaries include the delivered browser code, local filesystem or enclave KMS, approved measurements, chain finality, exchange data availability, database availability and independent auditor participation. Censorship by an archive or chain outage can prevent a vote. Local signer filesystem permissions provide no hardware isolation. Price gaps, slippage and venue availability can change actual losses. Paid AI outcomes are never an authority to sign withdrawals or bypass signed sizing and market limits.

| Property | Verification |
| --- | --- |
| Bonds cover auditor stakes, reward balances cover liabilities, payouts conserve supply, the router retains zero allowance after a successful burn | contracts/test/Accounting.t.sol, tests/contracts.test.ts |
| A historical hour cannot enroll or penalize a late-joining auditor | tests/contracts.test.ts |
| Quiet-hour accounts come from the chain roster, and omissions stop verification | tests/independent-audit.test.ts |
| Admission requires a signed current policy and controls, with Pause and paper conversion serialized against the final send | tests/mainnet-flow.test.ts, tests/paper.test.ts, tests/postgres.test.ts |
| Recovery requires continuity from flat and confirmed terminal cancellation state | tests/recovery-continuity.test.ts, tests/mainnet-flow.test.ts |
| AI reservations, token settlement and recovery remain idempotent | tests/tokens.test.ts, tests/postgres.test.ts |
| Entry sizing respects weekly risk and available margin | tests/risk.test.ts, tests/risk-properties.test.ts |
| Browser key encryption and backup restoration bind account identity | tests/wallet.test.ts, tests/owner-wallet-replacement.test.ts |
| Wallet unlock stores ciphertext only, binds crew, account, owner and site, and is owner-only | tests/crew-unlock.test.ts |
| Receipt and runtime verification use an independent build and expected roles | packages/core/deployment-verification.ts, tests/elysium.test.ts, tests/deployment-rehearsal.test.ts |
| Fee split and strict-majority mathematical obligations | scripts/prove-accounting.py |

## Monitoring and incident response

Run `npm run monitor -- FIRST_UNPROCESSED_BLOCK` under an operator-owned scheduler with independent Elysium RPC, verified settings, database connection, monitored signer address, minimum gas in HYPE and USDC outflow threshold in token base units. The environment keys are `MONITORED_SIGNER`, `SIGNER_GAS_FLOOR_HYPE` and `USDC_OUTFLOW_ALERT_UNITS`. Persist the reported next block after delivering the alerts. Exit 2 reports alerts. A read failure requires retry from the previous cursor. Monitor stale roots, role and poster changes, round halts, signer gas, large USDC transfers and application readiness. Configure the external receiver and rehearse its delivery before activation.

Before applying saved stops or automated closes, the signer checks that the venue position still descends from its signed entry. A gap in venue history or an independent reopen suspends automation for that crew. The owner can still use direct recovery to inspect and flatten the account.

During an incident, pause new admissions and retain the signer’s protective exit capability. Retire a suspect measurement or halt rounds using the designated authority. Check exposure and revoke compromised agents directly at the venue. Reconcile chain receipts, fills and terminal cancellations before restarting. Require independent review of a new measurement and a new owner-signed Start where the policy changed.

## Accepted risks and release gates

No open audit finding has been accepted on behalf of the owner. Local signing, historical frontend assets and third-party notices have the scope documented in README and third-party/NOTICES.md. The deployment is immutable. Regenerate all seven deployment transactions after contract changes and recheck runtime hashes. Keep previous unsigned plans and published evidence labeled by build. Mainnet activation requires verified deployments and signer attestation, funded acceptance, operational contacts and owner approval.

### Wallet unlock

Crews created in this app use wallet unlock. Before a crew is created, the owner wallet signs a fixed EIP-4361 message for it twice. The message names the site’s domain, so wallets that check domains warn when another site asks for it, and it states that the signature opens the crew’s key. The two signatures must match. A wallet that signs the same message differently each time cannot open the copy later, so the start card stops before anything exists or can be funded; with a backup password set in the advanced builder, the crew is created with its backup file only. The signatures never leave the browser. HKDF-SHA256 turns the signature into an AES-256-GCM key that encrypts the crew’s 32-byte private key. The API stores the crew and its sealed copy in one transaction. The API also still accepts crews without a copy, from older clients and from wallets that cannot repeat a signature; those crews rely on their backup file.

The server stores one `crew_key_seals` row per crew: the crew ID, the owner and the sealed copy. The copy holds the format, crew ID, crew account, owner, site host, the message’s issue time, IV and ciphertext, and the encryption authenticates every field. The issue time is fixed when the copy is made, so renewing the crew’s policy does not change the unlock message. The copy never contains the signature or the key. Only the signed-in owner can read it. It is written once: the API refuses to replace it and has no route to delete it, so a stolen session cannot destroy the only copy of a key. A crew made without a copy can add one once, and only with the crew key’s signature over that copy, which the owner provides by unlocking with the backup file first. The crew journal records each copy. Database backups include these rows.

Anyone who holds both the sealed copy and the owner’s signature of that message can decrypt the crew key. The message never changes, so a signature given to another site stays useful to whoever also obtains the copy, for example from the database or a backup. A compromised owner wallet can sign in, read the copy and sign the message itself, so it controls the crew key. After a suspected leak, withdraw and replace the crew.

Wallet unlock works only on the site host where the copy was made, and the unlock dialog links there from any other host. Operators must never remove or rename a host in `PUBLIC_ORIGIN` or `EXTRA_ORIGINS` after owners have used it, and should ask owners to save backup files before any domain change. A password backup file is optional. The advanced crew builder writes one when a password is set, and **Save backup file** in the crew account writes one later after one owner-wallet signature. The standalone recovery tool reads backup files only. Without a backup file, losing the database row, losing the site host, or the HyperHive API being unavailable leaves the crew key out of reach. The signer can still close positions, but nobody can withdraw from the crew account until the copy is reachable again.

### Key service and trade-card authority

The hosted signer derives its record-signing key and every crew trading key from the dstack key service. It refuses to start unless that service matches `KMS_KEY_PROVIDER`, so a deployment still bound to a retired or compromised key service never signs. Phala's November incident exposed keys derived through its legacy cloud key service for apps deployed before 6 November 2026, 05:02 UTC. An app in that window must move to the on-chain or post-rotation key service, publish a new measurement and poster, retire the old measurement, start a new policy generation for every crew and revoke the old agents on Hyperliquid.

The worker signs every reviewed trade card with `CARD_SIGNING_KEY`. The hosted signer executes a card only when it carries a valid signature from `CARD_SIGNER_ADDRESS`, so a database write alone cannot place a trade. The worker is not hardware-attested: this protects against database tampering, not against a compromised worker host.

### Accepted low-severity items

- `@phala/dcap-qvl` depends on `elliptic`, which has an open advisory with no fixed release. The library loads it only on its browser code path; on Node, where HyperHive verifies quotes, it uses the built-in crypto module.
- The public crew registry returns each crew's signed policy, which names the owner wallet, crew account and caps. Independent Auditors need the signed policy to verify crew ownership without trusting the operator. Removing it requires a different ownership proof.

### Static analysis disposition

Slither flags a balance-before/balance-after pattern at the governed buy-and-burn swap. The received-token delta enforces the minimum output. The immutable output token is the deployed HIVE ERC20, the swap entry is non-reentrant, and the router has a single-call allowance. The narrowly scoped detector annotation documents this reviewed pattern. The accounting invariant independently checks allowances, balances, rewards and supply after successful handler calls.

### Alert delivery and acknowledgement

Run `npm run monitor -- --deliver FIRST_UNPROCESSED_BLOCK` on a schedule against the initialized application database with `MONITOR_WEBHOOK_URL` set to an operator-controlled HTTPS receiver. The first block seeds a new cursor. A PostgreSQL advisory lock serializes scans for that chain, root and destination. Each alert request includes its confirmed block range and an idempotency key. The receiver should retain that key across retries and acknowledge only after accepting the alert. The monitor saves the exact payload before transmission. A failed or ambiguous delivery retries that payload with the same key, including when the chain head or health checks change. Successful delivery or a clean range advances the cursor. Exit 2 means alerts were observed, even after successful delivery. A scheduler may invoke the same command again. Configure an on-call recipient and verify the actual endpoint before funded operation.
