# Agent permissions and signer verification

HyperHive's exchange wrapper exposes `order`, `cancel`, `modify` and `updateLeverage`. It does not expose the underlying wallet, transport or exchange client. The signer import-graph test checks every signer entry and its package imports for other exchange methods and client construction. This is a source-code restriction. It does not narrow the powers Hyperliquid gives the key.

## What an agent key can sign

An agent can place and cancel orders, modify orders and change leverage. Hyperliquid also documents `agentSendAsset`: transfers between spot and perp balances, including perp DEX balances, with the destination equal to the source account. Only the relevant collateral can move into or out of a perp DEX. `cDeposit2` permits an agent to move native tokens from spot into staking. Agent abstraction actions can change account routing under the exchange's stated restrictions. [Exchange API](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint).

The official SDK signs `vaultTransfer`, `createSubAccount`, `subAccountTransfer` and `subAccountSpotTransfer` as L1 actions. Their acceptance from an agent for each account and vault configuration is **to be confirmed on testnet**. Do not assume they are unavailable. `usdClassTransfer` and `tokenDelegate` use the separate user-signature format in that SDK. Additional staking delegation or unstaking powers for agents are **to be confirmed on testnet**. [Official SDK](https://github.com/hyperliquid-dex/hyperliquid-python-sdk/blob/master/hyperliquid/exchange.py).

External withdrawals through `withdraw3` need the owner's key, as do owner approvals. An agent key is not an owner key. The owner must review and sign those actions themselves. HyperHive does not sign them.

## If the agent key is stolen

Assume the entire crew account balance can be lost through bad trades, fees and liquidation. An attacker can cancel stops, change leverage and trade outside the crew's policy. The code wrapper cannot constrain someone who uses a stolen key elsewhere.

The attacker may also move collateral within the account, deposit native tokens into staking, change supported abstraction settings, and attempt the vault and sub-account actions listed above. These actions can move funds away from the balance the crew expects or restrict immediate access. A master account's agent can also act for its sub-accounts. Use a separate crew account and do not assume unrelated balances under the same master account are isolated. [API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets).

## Revoke a key

1. Open [Hyperliquid's API page](https://app.hyperliquid.xyz/API). Connect the owner wallet for the crew account. Select the correct account.
2. Find the agent address shown for the crew in HyperHive. Revoke that API wallet and sign with the owner wallet. Verify it no longer appears in the account's active agents. The current UI control label is **to be confirmed on testnet**. At the API level, an owner-signed `approveAgent` with the same agent name replaces the previous agent; an unnamed approval replaces the unnamed agent. Do not reuse the retired address.
3. Inspect open orders and positions on Hyperliquid. Revocation does not itself close positions or cancel resting orders. Use the owner wallet to manage them.
4. Report the affected measurement to HyperHive's operator. HyperHive's authorized registry emergency role or registry owner calls `MeasurementRegistry.retire(measurement)`. Verify `active(measurement)` and `approved(slipSigner)` return false. This removes approval for every poster using that measurement. It does not revoke an exchange agent; step 2 remains necessary.
5. A replacement requires a reviewed release, a new approved measurement and poster, and a new agent approval. Stand down in HyperHive stops new entries; it is not exchange revocation.

## Render and verify a hosted release

Create a public settings JSON with these fields. Replace every `[TEAM]` value with reviewed deployment data. Do not put secrets in this file.

```json
{
  "imageDigest": "[TEAM: immutable registry image with @sha256 digest]",
  "rootContract": "0x705d93541aaf4719d792540ebb92aaf75c4d7275",
  "cardSignerAddress": "[TEAM: worker card signing address]",
  "keyProviderInfo": "[TEAM: exact approved dstack key_provider_info string]",
  "publicOrigin": "[TEAM: HTTPS API origin]",
  "rpcUrl": "[TEAM: public Elysium RPC URL]",
  "liveTradingEnabled": "false",
  "integrationSettings": "{}"
}
```

Run `npm run render:signer -- --config release-settings.json`. It writes `deploy/release/compose.signer.yaml` using JSON syntax, which is valid YAML. The hosting export uses the same signer template. Keep the signer in its own CVM; deploy API and worker services separately. Use the actual worker card signing address and approved KMS information. The renderer rejects missing pins and mutable image tags.

Upload database credentials through dstack's encrypted environment channel. The signer manifest's `allowed_envs` must contain only `DATABASE_URL`. It must use `runner: docker-compose`, `kms_enabled: true` and `key_provider: kms`. Export the exact `app-compose.json` bytes from the CVM. Do not reformat them: its hash covers that entire document, not just the YAML. Other YAML syntax and custom signer service definitions fail verification and need separate review.

The compose cannot contain its own measurement. Discover it with `npm run measurement` in the CVM, review it independently, and activate it in MeasurementRegistry before starting the signer. With no separate measurement pin, startup checks active registry approval before deriving keys. A supplied `MEASUREMENT_HASH` must still match, but the release template does not allow it as an injected setting. The API and worker need the approved signer measurement configured in their separate deployment.

The signer publishes a fresh quote at startup and each hour, even without crews. Publication errors log `identity_error` and leave trading running. The API returns the latest evidence at `/api/signer/identity`. Apply the API database migration first. The production signer database role needs SELECT, INSERT and UPDATE on `signer_identities`, plus its existing event-log permissions. No role name is assumed or created by this change.

Run `npm run verify:signer -- --url https://demo.example --compose app-compose.json`, or use `--file identity.json` instead of `--url`. Add `--json` for machine-readable checks. Set `ROOT_CONTRACT` and `ELYSIUM_RPC` in the verifier's trusted configuration when needed. The root defaults to the address above; the registry address is read from SlipRoot. An optional `MEASUREMENT_HASH` supplies an additional independent pin.

Verification checks Intel collateral status, the quote's signer and metadata binding, a maximum age of two hours, all four RTMRs, the compose event, exact compose bytes, pinned images, literal security settings, KMS information and active on-chain measurement/poster approval. The issue time is bound by the quote but supplied by the CVM clock. Periodic evidence is not a live challenge. A stale endpoint or missing RPC/collateral access fails verification.

Changes to image, card signer, KMS, public settings or live flag require a new compose and measurement approval. The old measurement is not proof of the new release. The verifier does not prove that an image was built from a particular source revision; the team must publish and independently check that build link. No production quote, image digest or on-chain approval is asserted by this document.
