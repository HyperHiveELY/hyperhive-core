<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="apps/web/public/art/hyperhive-wordmark-white.svg" />
  <img src="apps/web/public/art/hyperhive-wordmark.svg" alt="HyperHive" width="300" />
</picture>

### AI trading crews for Hyperliquid perps

**AI proposes the trade. Code defines the boundaries.**<br/>
A sealed signer places every order with a stop and take-profit, and every fill can be checked against a signed slip.

<br/>

[![Website](https://img.shields.io/badge/hyperhive.tech-open-0b684e?style=for-the-badge)](https://hyperhive.tech)
[![Demo](https://img.shields.io/badge/1--minute%20demo-watch-97fce3?style=for-the-badge&labelColor=03211c)](https://hyperhive.tech/demo)
[![Docs](https://img.shields.io/badge/docs-read-111111?style=for-the-badge)](https://hyperhive.tech/docs)
[![Whitepaper](https://img.shields.io/badge/whitepaper-read-111111?style=for-the-badge)](https://hyperhive.tech/whitepaper)
[![Telegram](https://img.shields.io/badge/Telegram-join-26a5e4?style=for-the-badge&logo=telegram&logoColor=white)](https://t.me/hyperhiveonelysium)

[![$HIVE](https://img.shields.io/badge/%24HIVE-0xeb53...5834-97fce3?labelColor=03211c)](#hive)
[![Verify](https://github.com/HyperHiveELY/hyperhive-core/actions/workflows/verify.yml/badge.svg)](https://github.com/HyperHiveELY/hyperhive-core/actions/workflows/verify.yml)
[![Built on Hyperliquid](https://img.shields.io/badge/built%20on-Hyperliquid-97fce3?labelColor=03211c)](https://hyperliquid.xyz)
[![Elysium](https://img.shields.io/badge/contracts-Elysium%20·%2099901-0b684e)](#contracts)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](tsconfig.json)
[![Solidity](https://img.shields.io/badge/Solidity-0.8.39-363636?logo=solidity&logoColor=white)](contracts/src/HyperHive.sol)
[![Node](https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white)](package.json)
[![Security](https://img.shields.io/badge/security-report%20privately-b60205)](SECURITY.md)

<br/>

<a href="https://hyperhive.tech">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/readme/home-dark.png" />
    <img src="assets/readme/home-light.png" alt="The HyperHive homepage" width="880" />
  </picture>
</a>

</div>

<a id="hive"></a>

## $HIVE

```
0xeb53b31d32efeded72d72711f8c318dbcb415834
```

Kinetiq Elysium (chain 99901) · 18 decimals · about 1 billion supply. The same address sits at the top of [hyperhive.tech](https://hyperhive.tech), ready to copy. Holders above the set amount can claim free Tokens each week and pay a lower fee on fills.

## Try it now

Three tools work straight away, with no signup.

<table>
  <tr>
    <td width="33%" valign="top">
      <a href="https://hyperhive.tech/scan"><img src="assets/readme/scan.png" alt="AI scanner" /></a>
      <h3><a href="https://hyperhive.tech/scan">AI scanner</a></h3>
      Pick any Hyperliquid coin. The Scouts read the market and the Skeptic checks the idea. You get a direction and the price that proves it wrong, or a reason to wait. Free, no wallet.
    </td>
    <td width="33%" valign="top">
      <a href="https://hyperhive.tech/check"><img src="assets/readme/wallet-check.png" alt="Wallet check" /></a>
      <h3><a href="https://hyperhive.tech/check">Wallet check</a></h3>
      Paste any Hyperliquid address. See how close each position is to liquidation, which ones have no stop, and what trading costs. Read-only, no connection.
    </td>
    <td width="33%" valign="top">
      <a href="https://hyperhive.tech/dashboard/exits"><img src="assets/readme/auto-exits.png" alt="Auto exits" /></a>
      <h3><a href="https://hyperhive.tech/dashboard/exits">Auto exits</a></h3>
      Connect your wallet and add stops and take-profits to open positions in one go. The orders rest on Hyperliquid, so they trigger even when HyperHive is offline.
    </td>
  </tr>
</table>

Inside the [workspace](https://hyperhive.tech/dashboard) you also get the **trade builder** (pick a market and a direction; your crew sizes it within your limits and adds the stop and take-profit, with paper or live funds) and the **$HIVE holder drop**. Light and dark mode on every page.

## Status at a glance

| | Area | State |
|:-:|---|---|
| 🟢 | Website, AI scanner, wallet check, auto exits, Liquidation Watch, $HIVE drop | Live |
| 🟢 | Hosted signer | Running on Phala (Intel TDX) |
| 🟡 | Trade builder | Live orders enabled for the studio validation crew; virtual funds for everyone else for now |
| 🟢 | Hourly slip roots | Anchored on Elysium every hour since 27 Nov 21:00 UTC |
| 🟢 | Crews | Studio validation. First live trade made and verified end to end, see [STATUS.md](STATUS.md) |
| ⚪ | Auditor | Not yet wired |
| ⚪ | External security review | Not yet done. Scope in [SECURITY.md](SECURITY.md) |

[STATUS.md](STATUS.md) has every address and how to check each line yourself. Run `npm run status` for a fresh read.

## How a crew works

A crew is five roles trading Hyperliquid perps from a fresh account **you own**. The AI can only fill in a trade card. Plain code decides the size. The signer is the only part that can place an order. Hyperliquid stops its key from withdrawing or sending funds elsewhere, and HyperHive’s code limits it further to orders, changes, cancels and leverage.

```mermaid
flowchart LR
  S["Scouts<br/><sub>3 or 5 lenses</sub>"] -->|trade card| K["Skeptic<br/><sub>different model family</sub>"]
  K -->|pass| Z["Sizer<br/><sub>plain code</sub>"]
  K -.->|kill| X((no trade))
  Z -->|size, stop, take-profit| E["Executor<br/><sub>sealed signer</sub>"]
  E -->|order + brackets| H[(Hyperliquid)]
  E -->|signed slip| R[(Hourly root<br/>on Elysium)]
```

| | Role | What it is | Can | Cannot |
|---|---|---|---|---|
| 1 | **Scouts** | 3 or 5 lenses (trend, crowding, levels; Pro adds pullbacks and sudden moves), each read by an AI model | Write a trade card | Set size or leverage, place an order |
| 2 | **Skeptic** | AI from a different model family | Reject or pass a card | Create or rewrite a card |
| 3 | **Sizer** | Plain code | Turn your weekly risk budget and volatility into size, leverage, stop and take-profit | Exceed the signed budget or market limits |
| 4 | **Executor** | Signer running measured code | Place, change and cancel orders; run exits | Withdraw, transfer, move to vaults or approve |
| 5 | **Auditor** | Not yet wired; planned bonded checker | Intended to match fills to slips and vote on each hour | Change orders or records |

<details>
<summary><b>The sizing rule</b></summary>

```text
risk     = min(0.20 × weekly budget, remaining weekly budget)
d        = max(|mark − invalidation|, 1.2 × ATR(1h))
leverage = clamp(floor(0.60 ÷ σ), 1, cap)        cap = 5 for BTC and ETH, 3 otherwise
size     = risk ÷ (d + 2 × mark × fees)
stop     = mark ∓ d          take-profit = mark ± 3d
```

</details>

Every resting stop and take-profit is checked each exit loop: right side, full size, right trigger price, placed for this position. A bad or missing one is replaced first and then cancelled, and a trigger that was already crossed closes the position at once.

Full details: [docs](https://hyperhive.tech/docs) · [whitepaper](https://hyperhive.tech/whitepaper)

## Check it yourself

Each fill should trace back to a signed slip and an on-chain root.

```mermaid
flowchart LR
  F[Hyperliquid fill] --> SL[Signed slip] --> A[Signed acknowledgement] --> AR[Hourly archive] --> M[Merkle proof] --> SR["SlipRoot.verifySlip<br/><sub>Elysium</sub>"]
```

```bash
npm run verify:trail     # one fill → slip → archive → proof → on-chain root
npm run verify:signer    # hardware quote, measurement and pinned images
npm run status           # what is live right now, read from the API, Elysium and Hyperliquid
```

How to read the output: [VERIFY.md](VERIFY.md). What each test layer fakes and what runs for real: [TESTING.md](TESTING.md).

## Who can move your funds

- **You.** Each crew account is created in your browser and its key never leaves it unencrypted. HyperHive stores an encrypted copy that opens only with your owner wallet’s signature of that crew’s unlock message, so your wallet unlocks the crew on any device. A password backup file is optional. Withdrawals need that key.
- **The signer** exposes only orders, cancels, modifies and leverage updates. Hyperliquid agent keys have broader powers if used outside this code. Withdrawals need the owner’s key. See [agent permissions and revocation](AGENT-PERMISSIONS.md).
- **Stand down** stops new entries only. Stops, take-profits and exits keep running, and you can always close or withdraw on Hyperliquid yourself.

HyperHive shows *how* an account was traded, not what it will make. **Trading perps can lose everything in the crew account.**

## Quick start

```bash
npm install
cp .env.example .env
npm run local
```

Live trading is off by default (`LIVE_TRADING_ENABLED=false`), so a local run uses paper trading.

```bash
npm run typecheck     # TypeScript
npm test              # contracts build + test suite
npm run verify        # check a record's slips and roots
```

<details>
<summary><b>Repository layout</b></summary>

| Path | What's inside |
|---|---|
| [`apps/web`](apps/web) | Website, workspace dashboard and guided walkthrough |
| [`apps/api`](apps/api) | API, sessions, Tokens checkout and record pages |
| [`apps/signer`](apps/signer) | Executor: signs slips and orders, runs exits |
| [`apps/worker`](apps/worker) | Crew loop: scouts, Skeptic and Sizer |
| [`apps/auditor`](apps/auditor) | Auditor implementation and hourly match roots; not yet wired |
| [`apps/paper`](apps/paper) | Paper trading engine |
| [`packages/core`](packages/core) | Sizing, exits, slips, matching and verification |
| [`packages/ai`](packages/ai) | Model calls behind the Scouts and Skeptic |
| [`contracts`](contracts) | `HIVE`, `MeasurementRegistry`, `SlipRoot`, `AuditorStake`, `FeeSplitter`, `BuyBurn`, `Governance` |
| [`tests`](tests) | Regression, property and contract suites |

</details>

## Contracts

All on **Kinetiq Elysium, chain ID 99901**. The team wallet approves signer measurements directly, and SlipRoot and BuyBurn sit behind a governance timelock with no delay, so approved changes take effect immediately.

| Contract | Address | Deployed (UTC) | Deployment transaction |
|---|---|---|---|
| Governance (no delay) | `0x48a209B89d8A8a46a5742376fA6683CB5D6da4e5` | 28 Nov 2026 18:04 · block 12312512 | `0xd3e61cf7513640649d20cf5d95b35afdc395042def3109be1622df109954328f` |
| MeasurementRegistry | `0x601da021AbC65a9278484D236C763861CF23C18C` | 28 Nov 2026 18:04 · block 12312578 | `0x722c1f78ebf481102b50f114ce027b2925a2ae7d5c5e56ee9c4effead3480379` |
| SlipRoot | `0x14F40859807282E3A1cFF1bE0d4Eb1F93BA2739b` | 28 Nov 2026 18:04 · block 12312653 | `0xd08acc61957d37ba6e4b32042956ef77632a39e6dae257f645629ea0d1786e9a` |
| $HIVE | `0xeb53b31d32efeded72d72711f8c318dbcb415834` | 28 Nov 2026 01:34 · block 11902528 | `0x94c6eb5437f05907ec3ecab5f379def3af3740f69d7d2a1c108ce3a5a01c0561` (created through a token launch contract) |
| Previous contracts (27 Nov) | Governance `0x146F…dAdd`, MeasurementRegistry `0xA3Bb…e6Da`, SlipRoot `0x705d…7275` (holds the hourly roots up to 28 Nov 18:00 UTC) | 27 Nov 2026 19:05–21:25 | `0x810f…09e7`, `0x59a9…d717`, `0xe602…d3d7` |

Check any row with `cast tx <transaction> --rpc-url https://rpc.elysium.kinetiq.xyz`. The legacy FeeSplitter code specifies 80% to worker operators, 10% treasury, 5% to the Auditor destination and 5% to buy and burn $HIVE; this does not establish current fee activity. See [STATUS.md](STATUS.md) and [SECURITY.md](SECURITY.md) for the authority model and invariants.

## Repository history

**Commit dates in this repository are not a timeline.** This public repository is generated from a private development repository by an automated release step that copies an approved list of files. Its history was imported as a reconstructed series: the root commit `a29c038` says so in its message, and the dates from 7 Oct 2026 onward were assigned during that import, not when the work was done. Use the public records below instead.

| Event | Date (UTC) | Public record |
|---|---|---|
| Public repository created | 27 Nov 2026 14:49 | GitHub repository creation time |
| Governance timelock deployed | 27 Nov 2026 19:05 | Elysium transaction `0x810f…09e7` |
| MeasurementRegistry and SlipRoot deployed | 27 Nov 2026 21:24–21:25 | Elysium transactions `0x59a9…d717`, `0xe602…d3d7` |
| Core contracts redeployed without a waiting period | 28 Nov 2026 18:04 | Elysium transactions `0xd3e6…328f`, `0x722c…0379`, `0xd08a…6e9a` |
| First hourly slip root anchored | Hour of 27 Nov 2026 21:00 | `SlipRoot.slips(hour)` on Elysium |
| $HIVE deployed | 28 Nov 2026 01:34 | Elysium transaction `0x94c6…0561` |
| First live crew trade | 28 Nov 2026 20:24 UTC | 0.16 HYPE long, root anchored on Elysium in transaction `0x31f8…acaf`; evidence in [STATUS.md](STATUS.md) |

## Security

Report vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/HyperHiveELY/hyperhive-core/security/advisories/new). Never include wallet backups, credentials or private keys. Details, including the planned external review scope, in [SECURITY.md](SECURITY.md).

## Community

Questions, ideas and feedback: [t.me/hyperhiveonelysium](https://t.me/hyperhiveonelysium).

## License

The first-party code is available for inspection under the [HyperHive rights notice](LICENSE). Separately licensed files keep their own terms; see [third-party notices](third-party/NOTICES.md).

---

<sub>HyperHive is independent software built on Hyperliquid’s public API. It is not affiliated with or endorsed by Hyperliquid. Not financial advice. Not offered in the United States, Ontario or sanctioned regions.</sub>
