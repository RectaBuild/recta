# @recta/mcp

A local [MCP](https://modelcontextprotocol.io) server for [Recta](https://api.recta.build/llms.txt). It lets an MCP
agent (Claude, Cursor, or any other client) do this before it moves stablecoins between blockchains, with no code
written: ask Recta for a cheaper route than the one it would use anyway, check that route, and send it from its own
wallet. Recta charges exactly 5 % of the saving it verifies on chain after execution. No saving, no charge.

The key stays on your machine. The server is a thin layer over
[`@recta/client`](https://www.npmjs.com/package/@recta/client): every local check of the client runs before anything
is signed or sent, and those checks cannot be turned off.

Where to start:

- **Only checking, no wallet.** Run the server without a key: it offers the free tools that sign nothing, starting
  with `recta_preflight` (see "Run"). Or use Recta Preflight (<https://api.recta.build/preflight>) directly, the same
  free hosted check (cost, arrival time and any proven saving) with nothing to install.
- **Getting and executing the route.** Give the server a dedicated wallet's key and `RECTA_ALLOW_EXECUTE=yes`, then
  read "Paying the fee" and "Safety".
- **Your agent already has a wallet framework.** See "MetaMask Agent Wallet", "Coinbase AgentKit", "GOAT" or
  "elizaOS".

## Run

```
npx -y @recta/mcp
```

Example for an MCP client configuration file (Claude Desktop, Cursor and others use this shape):

```json
{
  "mcpServers": {
    "recta": {
      "command": "npx",
      "args": ["-y", "@recta/mcp"],
      "env": {
        "RECTA_PRIVATE_KEY": "0x…",
        "RECTA_RPC_8453": "https://…",
        "RECTA_RPC_42161": "https://…"
      }
    }
  }
}
```

**Try it first without a key.** Leave `RECTA_PRIVATE_KEY` out and the server offers only the tools that sign
nothing: `recta_preflight` (what will this transfer cost in all, when does it arrive, and is a cheaper route proven?),
`recta_fit` (is the corridor covered?) and `recta_trial_evaluation` (the older unsigned saving check). The preflight
needs only the corridor and the amount; for example Base → Arbitrum, 1,000 USDC, against LI.FI, where Recta measured a
saving of 2.39 USDC on 2026-11-19. Give the trial a `sender`, or set `RECTA_ADDRESS` to the public address the transfer
would leave from. The server says so on stderr when it starts without a key; an empty `RECTA_PRIVATE_KEY` counts as no key.
Add the key when you want the route itself.

Use a **dedicated wallet** that holds only what the agent may move, never your main one. The key sits in plain text in
that configuration file (and in the environment of the server process), so anyone who can read the file can move the
wallet's funds.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `RECTA_PRIVATE_KEY` | none: free tools only | The agent wallet's private key (EOA), or the owner key of its smart account (see `RECTA_SMART_ACCOUNT`). It is only used locally, to sign. Without it only `recta_preflight`, `recta_fit` and `recta_trial_evaluation` are offered. |
| `RECTA_ADDRESS` | none | A public address the keyless trial uses as `sender` (never a key). With a key it is not used (the key's address is the sender), but a malformed value still stops the server. |
| `RECTA_RPC_<chainId>` | the chain's public RPC | An `https` RPC URL for that chain, e.g. `RECTA_RPC_8453` for Base. `http` is accepted only for `localhost`; any other value stops the server. |
| `RECTA_ALLOW_EXECUTE` | off | Set to `yes` to let the agent sign fee permits and send transactions. Anything else keeps the server read and preview only. |
| `RECTA_MAX_FEE_USDC` | `1` | The most one fee permit may authorize, in USDC. A larger permit is refused. |
| `RECTA_MAX_NATIVE_WEI` | `0` | The most native value one route transaction may carry (messaging fees). `0` refuses routes that need one. |
| `RECTA_MAX_FEE_GWEI` | `50` | The highest source-chain `maxFeePerGas` an evaluation may commit to, whatever the RPC estimates. |
| `RECTA_MAX_PRIORITY_FEE_GWEI` | `2` | The highest priority fee an evaluation may commit to. |
| `RECTA_MIN_OUTPUT_BPS` | `9900` | The route must guarantee the recipient at least this share of the amount sent, in basis points (1–10000). |
| `RECTA_MAX_AMOUNT` | `1000` | The most one transfer may move, in whole tokens of `source_asset` (`1000` with USDC means 1000 USDC). A larger `amount` is refused before anything is signed. |
| `RECTA_ALLOWED_RECIPIENTS` | none: the wallet only | Addresses, separated by commas, that may receive a transfer besides the wallet itself. Any other `recipient` is refused before anything is signed. |
| `RECTA_SMART_ACCOUNT` | none: an EOA | Set to `coinbase` when the agent's wallet is a Coinbase Smart Wallet on Base owned by `RECTA_PRIVATE_KEY`. See "Smart accounts". Any other value stops the server. |
| `RECTA_BUNDLER_URL` | none | With `RECTA_SMART_ACCOUNT`, required: an `https` ERC-4337 bundler URL on Base. Route transactions are sent through it as user operations. |
| `RECTA_PAYMASTER_URL` | none | With `RECTA_SMART_ACCOUNT`, optional: an `https` paymaster URL on Base that sponsors the gas. Without it the account pays its gas in ETH on Base. |
| `RECTA_SMART_ACCOUNT_ADDRESS` | the key's own account | With `RECTA_SMART_ACCOUNT`, an existing account the key is an owner of (for example one created by an app or by CDP). Without it, the account the key alone owns (Coinbase Smart Wallet v1.1, nonce 0). |
| `RECTA_SMART_ACCOUNT_OWNER_INDEX` | `0` | With `RECTA_SMART_ACCOUNT`, the key's position among the account's owners. Any value other than `0` needs `RECTA_SMART_ACCOUNT_ADDRESS`. |
| `RECTA_MAX_USEROP_OVERHEAD_GAS` | `1500000` | With `RECTA_SMART_ACCOUNT`, the most gas one user operation may spend besides its call (verification, pre-verification and any paymaster gas). An operation the bundler estimates above it is not signed. |
| `RECTA_REFERRER` | none | The EVM address of whoever set this agent up (a template or framework author). See "Referral for integrators". A malformed address stops the server. |

## Amount

`amount` is how much of `source_asset` to send, in whole tokens (not cents, not wei): `"100"` with USDC means 100 USDC.
The minimum is 3.5 for stablecoins (about 3.5 USD). Recta sets no maximum, but this server refuses more than
`RECTA_MAX_AMOUNT` (default 1000) per transfer.

`RECTA_MAX_AMOUNT` takes any amount. Common choices:

| `RECTA_MAX_AMOUNT` | Fits |
| --- | --- |
| `100` | Trying Recta out, or an agent that makes small payments. |
| `500` | Small recurring transfers. |
| `1000` | The default: everyday transfers of a single agent. |
| `5000` | Larger operational transfers. |
| `10000` | Treasury moves, with a wallet funded for them. |

## Tools

| Tool | Signs or sends | What it does |
| --- | --- | --- |
| `recta_preflight` | nothing | Start here, before any cross-chain USDC/USDT transfer: your route's total cost (USDC) and arrival time, and whether Recta proves a cheaper route (saving, fee, its cost and arrival, and the body to sign to get it). Needs only the two networks and the amount (USDC when no token is named, the same token on arrival; amounts such as "1,000" or "1k" are read); `baseline_provider` defaults to LI.FI (Across where LI.FI does not apply). Nothing stored, 20 a day per IP address. |
| `recta_fit` | nothing | Does Recta cover this corridor, and which contracts would a route touch? |
| `recta_evaluate` | a request signature | Asks Recta whether a cheaper route than `baseline_provider` can be proven. Free. |
| `recta_trial_evaluation` | nothing | The same question unsigned: only whether a saving exists, its amount and Recta's 5 %. No route, nothing stored, 3 a day per IP address. Without a key, pass `sender` (or set `RECTA_ADDRESS`). |
| `recta_preview` | a request signature | Shows the fee ceiling Recta asks you to authorize, after the local permit check, and whether the wallet can pay it. The transactions themselves appear only after the permit is signed. |
| `recta_fee_funds` | nothing | The wallet's USDC balance on Base and its USDC allowance to Permit2, against `amount_usdc` (default `RECTA_MAX_FEE_USDC`). |
| `recta_approve_fee` | one approval | Sends `USDC.approve(Permit2, amount)` on Base, at most `RECTA_MAX_FEE_USDC`, never unlimited. Only with `RECTA_ALLOW_EXECUTE=yes`. |
| `recta_execute` | fee permit, transactions | Signs the checked permit, sends the checked transactions, reports them. Only with `RECTA_ALLOW_EXECUTE=yes`. |
| `recta_report` | a request signature | Reports an executed route again (after `PENDING`). |
| `recta_pay_debt` | a debt permit | Pays an earlier fee Recta could not collect. Only with `RECTA_ALLOW_EXECUTE=yes`. |
| `recta_ledger` | a request signature | The wallet's Recta fees and whether each was collected. |

`recta_execute`, `recta_pay_debt` and `recta_approve_fee` are not even listed to the agent unless execution is enabled.

## Network, asset and route names

Every tool lists Recta's networks, assets and routes as choices (`enum` in its input schema). Common names are read as
those keys before anything is signed: any case, `"Ethereum Mainnet"`, `"BSC"`, `"Arbitrum One"`, a chain ID such as
`8453`, `"eip155:8453"`, `"Tether"`, `"LI.FI"`. A misspelt name is not guessed before a signature; `recta_preflight` and
`recta_fit` pass it to the service, which reads it and says what it understood.

## Paying the fee

Recta's fee is paid in USDC on Base through Permit2, so the wallet needs USDC on Base and a USDC allowance to Permit2.
`recta_execute` and `recta_pay_debt` read both first (through `RECTA_RPC_8453`, or Base's public RPC) and refuse before
signing anything when either is below the permit: a route never executes with a fee Recta cannot collect. A new wallet
sets the allowance with `recta_approve_fee`; each collected fee lowers it, so approve again when
`recta_fee_funds` reports it short. A route that starts from USDC on Base needs the transfer plus the fee in the
balance: the transfer leaves first, and `recta_execute` checks again right before sending.

If `recta_execute` or `recta_approve_fee` answers `{ "error": "SEND_UNKNOWN" }`, a transaction may have been sent and
its outcome is not known: the answer carries `result_id`, `sent_tx_hashes` and `transfer_sent` (`NO` only when the
transfer was certainly never sent). Look those hashes (or, with none, the wallet's latest transactions) up on chain before
sending anything again, by Recta or any other route, and report the transfer with `recta_report` if it succeeded.

## Which route to declare

`baseline_provider` is the route your agent would use without Recta. Declare the one it really uses: the saving and
the 5 % are measured against it, so declaring a worse route only makes you pay more. The fit check
(`GET https://api.recta.build/v1/golden-corridor/fit`) lists the routes you can declare for each corridor in
`declarable_baselines`.

If your agent bridges through LI.FI (its public API or an aggregator built on it), declare `lifi` wherever the fit
check lists it; it is refused with `latency_class` SECONDS or MINUTES. Recta reads LI.FI's own transaction, its fee
included.

If your route is already the cheapest, Recta answers with no saving and charges nothing: keep your route.

## Safety

What this server can do with the wallet, and what stops it:

- **The key.** With `RECTA_PRIVATE_KEY` the key is in plain text on this machine (see above): use a dedicated wallet
  that holds only what the agent may move. Recta's server never receives it. To keep the key off the machine, use
  MetaMask's agent wallet in server mode (`mm recta …`, see "MetaMask Agent Wallet" below: MetaMask holds the key,
  with its own policy and optional two-factor approval) or a Coinbase CDP account through `@recta/client`'s `cdpSigner` (Coinbase holds the key).
- **How much, and to whom.** One transfer moves at most `RECTA_MAX_AMOUNT` (default 1000 tokens), and only to the
  wallet itself or an address in `RECTA_ALLOWED_RECIPIENTS`. Both are checked before the evaluation is signed, and
  `recta_execute` executes only a `result_id` this server evaluated, so an agent talked into a larger transfer, or into
  paying someone else, through its tools is refused. They do not stop an agent that can read or edit this server's
  configuration, or run commands, since the key is there in plain text. They are limits per transfer: for a daily
  limit, use your wallet's own policy, or keep in the wallet only what the agent may move. In `mm recta move` the same
  limits are flags (`--max-amount`, `--allowed-recipients`) with the same defaults, which whoever runs the command can
  change: there, MetaMask's own policy is the barrier. Recta's wallet policy limits the contracts and approvals a
  wallet may use, not the amount or recipient a bridge deposit names. The AgentKit, GOAT and elizaOS integrations take
  no limits: they never send a route.
- **What Recta can take.** Only the fee permit, at most `RECTA_MAX_FEE_USDC` (default 1 USDC) per transfer. Recta
  settles exactly 5 % of the saving it verifies on chain, never more than the permit, and nothing without a saving.
- **Which contracts.** Approvals of exactly the amount sent to the bridge contracts pinned in this release (Across,
  CCTP V2, Stargate and LayerZero OFT), their own deposit calls with no message or hook run at the destination, and,
  for the fee, a USDC approval to Permit2 on Base of at most `RECTA_MAX_FEE_USDC`. A contract the release does not know
  is refused. Recta picks the cheapest of these routes; it does not rank them by security. The bridges are run by
  third parties and some of their contracts are upgradeable proxies: the release pins their addresses, not their code.
- **Non-EVM networks.** Only EVM sources and recipients: a route to Solana, Tron or Bitcoin is refused.
- **If the price moves.** The transaction itself fixes the least the recipient gets (at least `RECTA_MIN_OUTPUT_BPS`,
  default 99 % of the amount), and its gas price ceilings. A decision already past its expiry is refused before the
  first transaction is sent. The fee is computed on the saving of the transfer as executed: if the saving shrinks, so
  does the fee.
- **Replays.** Each signed request carries its time (accepted within 5 minutes of Recta's clock, either way) and the
  hash of its body, and an evaluation also an idempotency key: the same key and body return the stored decision, never
  a second one. A fee permit has a Permit2 nonce and can be used once. Route transactions use the wallet's own nonce.
- **What Recta records.** Each evaluation (sender, recipient, amount and corridor) and its decision; Recta does not
  delete these records today. A verified saving is published in Recta's public savings ledger with both transaction
  hashes, so it can be linked to the wallet on chain. The free trial stores no decision and no address (only a keyed
  fingerprint of the sender, 30 days, to count how many trials lead to a signed evaluation). Rate limits count
  requests per IP address and network for up to a day. Recta's log lines for evaluations and executions carry no wallet address,
  transfer amount or transaction hash. Cloudflare, which hosts Recta, sees each request's IP address, and its request logs (7 days) record each URL,
  which can include the wallet's address. This server sends no key and nothing beyond these requests; its User-Agent
  names only the package and its version.
- **Review.** The code and the fee contract have been audited adversarially by Recta, and the contract was simulated
  against Base's real Permit2, but there has been no independent external audit yet. Recta's server is not open
  source; this package is, and it checks every transaction locally before signing. Start with small amounts.
- **Changes and supply chain.** Recta's routes, contracts and fee addresses are pinned in each release: if the service
  changes and no longer matches, this server refuses to sign until you install a release that knows the change. With
  a local key, this package runs next to that key, so a compromised release could reach it: pin the exact version you
  reviewed (`npx -y @recta/mcp@<version>`, never a range), and check `npm audit signatures` (every release is built
  from RectaBuild/recta by GitHub Actions, with npm provenance). Its dependencies are `@recta/client` and `viem`, at
  exact versions; `zod` and `@metamask/agent-wallet` are optional peers, used only by the AgentKit/GOAT and `mm`
  integrations.

## Limits of this version

- The server sends only source-chain transactions, so it asks Recta only for routes that need no destination
  transaction from you (`destination_execution: NONE`). This setting leaves out only routes that need you to
  complete a mint on the destination chain (CCTP with your own receive); the other limits are below.
- The same limits as `@recta/client`: EVM sources and recipients only, and only the corridors and contracts pinned in
  the release (a safety measure: it refuses to sign against a contract it does not know).
- Smart accounts: Coinbase Smart Wallet on Base only, with transfers that start from Base, sent through an ERC-4337
  bundler you configure. Other smart accounts (Safe, Kernel and others) can use Recta's API directly or through
  `@recta/client`'s `smartAccountSigner` with any viem smart account.
- The source chain's max fee per gas is twice its current estimate when the agent evaluates, never above
  `RECTA_MAX_FEE_GWEI`; the priority fee is the current estimate, never above `RECTA_MAX_PRIORITY_FEE_GWEI`.

## Smart accounts

If the agent's wallet is a Coinbase Smart Wallet on Base, set `RECTA_SMART_ACCOUNT=coinbase`, the owner's key in
`RECTA_PRIVATE_KEY` and a Base bundler in `RECTA_BUNDLER_URL` (and `RECTA_PAYMASTER_URL` if one sponsors your gas).
The server then speaks for the account, not for the key: the account is the `sender`, it holds the USDC, and it pays
the fee. On start the server prints the account's address on stderr.

- Recta accepts a smart account on Base only, so its transfers must start from Base (`source_network: base`). Any
  other source is refused before anything is sent to Recta.
- Requests are signed by the account: Recta asks the account itself on Base whether the signature holds (ERC-1271,
  or ERC-6492 while it is not deployed yet).
- A fee permit needs the account deployed on Base (Permit2 cannot deploy it). An account that is not deployed yet is
  deployed by its first user operation, for example `recta_approve_fee`; until then the server refuses to sign a
  permit (`account_not_deployed`).
- Each checked route transaction is sent as one user operation with the committed call, its call gas limited to the
  committed gas limit and its fees capped by the committed fee caps. The bundler and the paymaster prepare it, and the
  server checks it again before the account signs: if either changed the call, the sender, the call gas, the fee caps
  or the account's init code, or asks for more than `RECTA_MAX_USEROP_OVERHEAD_GAS`, nothing is signed. A failed
  operation is reported as a failure even though the bundle that carried it succeeded. If its receipt does not arrive
  in time, the server says so and names the operation: look it up before trying again.
- Recta recognizes the operation in a bundle sent straight to the ERC-4337 EntryPoint (v0.6, v0.7 or v0.8), which is
  what common bundlers do. A bundler that relays through another contract first is not recognized and the report is
  refused.
- The Permit2 approval sent by the account is not reported to Recta (it is not the committed transaction field by
  field); Recta counts its cost at the committed upper bound, which can only understate your saving.

## MetaMask Agent Wallet (`mm`)

This package is also a plugin for MetaMask's agent wallet CLI (`mm`, `@metamask/agent-wallet` 7.3 or later). The
agent's MetaMask wallet signs Recta's requests and fee permits and sends Recta's transactions itself, through
MetaMask's own policy (and its two-factor approval, if you turned it on). No private key is set anywhere.

```sh
mm config set experimentalPlugins true   # mm's plugin system is in beta and off by default
mm plugins install @recta/mcp            # shows each command's permissions and asks you to accept them
mm recta move --source-network base --source-asset USDC --destination-network arbitrum --amount 100 --baseline-provider lifi --json
```

| Command | Permissions | What it does |
| --- | --- | --- |
| `mm recta fit` | none | Free, signs nothing: does Recta cover the corridor? |
| `mm recta trial` | wallet-read | Free, signs nothing: is there a cheaper provable route, and what would 5 % of the saving be? |
| `mm recta move` | wallet-read, wallet-submit | Signs the evaluation (free). With no saving: keep your route. With a saving: shows the fee ceiling. Add `--execute` to sign the fee permit, send the route and report it. |
| `mm recta report` | wallet-read, wallet-submit | Reports an executed route again (after `PENDING`). |
| `mm recta ledger` | wallet-read, wallet-submit | Your Recta fees and whether each was collected. |
| `mm recta fee-funds` | wallet-read | Free, signs nothing: your USDC on Base and its allowance to Permit2. |
| `mm recta approve-fee` | wallet-read, wallet-submit | One bounded `USDC.approve(Permit2, amount)` on Base, never unlimited. |
| `mm recta pay-debt` | wallet-read, wallet-submit | Signs the debt permit Recta offered after a fee it could not collect. |

`move` runs in one go, because each `mm` command is a separate process: without `--execute` it stops after the
preview; with `--execute` Recta evaluates again at the current chain state and then executes. Limits are flags with
the same defaults as this server: `--max-fee-usdc` (1), `--max-native-wei` (0), `--min-output-bps` (9900),
`--max-fee-gwei` (50), `--max-priority-fee-gwei` (2), `--max-amount` (1000), `--allowed-recipients` (none: the
wallet only) and `--referrer`. The wallet is the one selected in `mm`, or
`--address`.

Every signature must recover to that address before Recta sees it. Every transaction is sent with Recta's exact gas
limit and fee caps, and read back once mined: if MetaMask changed any committed field, nothing more is sent (Recta
would not accrue that route). Errors keep this server's JSON answer, with codes such as `RECTA_CHECK_FAILED`,
`RECTA_HTTP` and `RECTA_DEBT`. Every answer of a command that can send (`move --execute`, `approve-fee`) carries
`execution_state`, and its errors carry a matching code:

| Code | `execution_state` | Meaning |
| --- | --- | --- |
| `RECTA_NOT_SENT` | `NOT_SENT` | Nothing was sent: MetaMask answered `DENIED` or `EXPIRED`, or the command stopped before asking it. |
| `RECTA_SEND_UNKNOWN` | `UNKNOWN` | A send was attempted and its outcome is not known (the call died, no hash, MetaMask stopped tracking it, or a request still waits for approval). The answer keeps `result_id`, `chain_id`, `address`, `to` and the `nonce` read before the send. Recta sends nothing more from this wallet until `mm recta recover` resolves it. |
| `RECTA_TRANSFER_SENT` | `SENT` | The transfer left (`chain_status` `PENDING` or `CONFIRMED`): never send it again. The answer keeps `result_id`, `origin_tx_hash` and the approval hash, and its hint is the exact `mm recta report …` command. |
| `RECTA_TRANSFER_REVERTED` | `REVERTED` | The transaction was mined and reverted: it moved nothing. An approval mined before it still stands. |
| `RECTA_APPROVAL_SENT` | `APPROVAL_ONLY` | Only an approval left; no transfer was sent. |

`transfer_sent` is `YES`, `NO` or `UNKNOWN`.

Before MetaMask is asked to send anything, the attempt is written and fsynced to a journal on disk
(`~/.recta/mm-journal/<wallet>.json`, mode 0600; `RECTA_MM_JOURNAL_DIR` moves it). If the journal cannot be written,
nothing is sent. The journal is local to the machine that runs `mm`. Keep its directory on persistent storage (not a
temporary container layer): it is what remembers a send whose outcome is not known.

Every transaction is sent with the nonce read just before it, and with the attempt's tag in its intent
(`Recta <attempt>: …`, kept in `mm wallet requests list`).

While an attempt of a wallet is unresolved (`UNKNOWN`, or a transfer not yet mined), `move --execute` and
`approve-fee` refuse with `RECTA_SEND_UNKNOWN`. This holds even after the process was killed.

`mm recta recover` resolves attempts from MetaMask's own requests and the chain, never from the absence of a
transaction:

- `SENT` (`PENDING` or `CONFIRMED`), or `REVERTED`, when it finds this wallet's committed transaction. That is on the
  bound nonce, or under the hash MetaMask gave for the tagged request.
- `NOT_SENT` only when MetaMask's tagged request ended `DENIED` or `EXPIRED` unsigned. Or when another mined
  transaction of this wallet took the bound nonce, MetaMask's state was read, and no request of MetaMask's can still
  sign the attempt: its tagged request ended, or the wallet is BYOK, which signs at once.
- `UNKNOWN` in every other case.

`--tx-hash` gives it a hash you found; the hash is checked on chain, never trusted.

 In code, `@recta/mcp/metamask` exports `metaMaskSigner` for MetaMask's wallet executor.

This plugin was built against the published declarations of `@metamask/agent-wallet` 7.3.0; it imports MetaMask's
plugin base class from the running `mm`, and neither bundles nor depends on MetaMask's packages.

## Coinbase AgentKit

The evaluation tools as AgentKit actions (`recta_preflight`, `recta_fit`, `recta_trial_evaluation`, `recta_evaluate`, `recta_preview`,
`recta_report`, `recta_ledger`, `recta_fee_funds`), signed by the agent's own AgentKit EVM wallet provider:

```ts
import { AgentKit } from "@coinbase/agentkit";
import { rectaActionProvider } from "@recta/mcp/agentkit";

const agentkit = await AgentKit.from({
  walletProvider, // e.g. a ViemWalletProvider or CdpEvmWalletProvider on Base
  actionProviders: [rectaActionProvider({ limits: { maxPermitUsdcAtomic: 1_000_000n, maxNativeValueWei: 0n, minOutputBps: 9900 }, referrer: "0x…" /* optional: your address as the integrator */ })],
});
```

The provider never sends a transaction: AgentKit's wallet providers replace a transaction's gas limit and fee caps
with their own, and Recta's route is committed to exact ones. Preview the route there and send it with
`@recta/client` or this server. An AgentKit wallet provider lives on one chain, so an evaluation for a route that
starts on another chain is refused. `recta_fee_funds` reads the fee funds only when the wallet provider is on Base. It
needs `zod`, which AgentKit already installs.

## GOAT

The evaluation tools as a GOAT plugin (`recta_preflight` first), signed with the agent's GOAT EVM wallet:

```ts
import { getOnChainTools } from "@goat-sdk/adapter-vercel-ai"; // or any GOAT adapter
import { recta } from "@recta/mcp/goat";

const tools = await getOnChainTools({
  wallet: viem(walletClient),
  plugins: [recta({ limits: { maxPermitUsdcAtomic: 1_000_000n, maxNativeValueWei: 0n, minOutputBps: 9900 }, referrer: "0x…" /* optional */, estimateFeesPerGas: () => publicClient.estimateFeesPerGas(), readFeeFunds: viemChainReader(() => basePublicClient).readFeeFunds /* optional: shows the fee funds */ })],
});
```

The plugin never sends a transaction: a GOAT `sendTransaction` takes no gas limit or fee caps, and Recta's route is
committed to exact ones. Preview the route there and send it with `@recta/client` or this server.

## elizaOS

The free tools as elizaOS 2.x actions: `RECTA_PREFLIGHT` (call it before bridging: total cost, arrival and any proven
cheaper route, with only the corridor and the amount), `RECTA_FIT` and `RECTA_TRIAL_EVALUATION`. No key: the plugin
signs nothing and sends nothing. It asks Recta, unsigned, whether a cheaper provable route exists for a cross-chain stablecoin
transfer the agent would make anyway, for example with LI.FI (`baseline_provider: "lifi"`) or Across
(`"across"`), and what Recta's 5 % of that saving would be. Recta allows 20 free preflight checks a day per IP address
(`RECTA_PREFLIGHT`; 3 for `RECTA_TRIAL_EVALUATION`): every call counts, so call it once per transfer you are about to make. A transfer to Solana needs a
base58 `recipient`.

```ts
import { rectaPlugin } from "@recta/mcp/elizaos";

export const character = {
  name: "treasury-agent",
  plugins: [rectaPlugin],
  settings: { RECTA_ADDRESS: "0x…" /* public address the transfers leave from; a call may also pass sender */ },
};
```

`rectaElizaPlugin({ address, estimateFeesPerGas, maxFeePerGasWei, maxPriorityFeePerGasWei })` builds it with your own
options. The source chain's fee estimate comes from its public RPC unless you set `RECTA_RPC_URL_<chainId>` or pass
`estimateFeesPerGas`. elizaOS 1.x actions take no `parameters`, so there the actions answer `MISSING_PARAMETERS` and
never call Recta. To get and execute the route itself, use `npx @recta/mcp` with a key or `@recta/client`.

To give an elizaOS agent the signing tools too, load this server through elizaOS's MCP plugin: point it at
`npx -y @recta/mcp` with the environment in "Configuration", or at the hosted endpoint `https://api.recta.build/mcp`
for the unsigned tools.

## Referral for integrators

If you ship Recta inside a plugin, framework or agent template, set your own EVM address once as the `referrer`
(`RECTA_REFERRER` for this server, the `referrer` option of the AgentKit provider and the GOAT plugin, `--referrer` in
`mm recta`) and every agent that runs your integration carries it. Recta fixes it at the agent's first signed
evaluation and never changes it afterwards. You earn 20 % of the fees Recta actually collects from those agents (confirmed on chain) for
12 months, up to 200 USDC per agent, whether or not you pay fees yourself. One level only. The agent still pays exactly
5 % of its verified saving: your share comes out of Recta's 5 %, never on top of it.

The referrer travels in the query of the agent's own signed requests, so nobody relaying them can add, drop or change
it. It is ignored when it is the agent's own address.

Your reward is applied as a discount on your own Recta fees, or paid in USDC on Base once it reaches 10 USDC. Terms,
your balance and the agents you referred: `GET https://api.recta.build/v1/referrals/balance`, signed by your address.

## What each request identifies

Every request this package sends carries the User-Agent `recta-mcp/<version>`, so Recta can count real use of the package apart from other clients. It names the package and its version only: never an address, a key or a request body.

## License

MIT
