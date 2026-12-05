# @recta/client

A client for [Recta](https://api.recta.build/llms.txt): before your agent moves stablecoins between blockchains, Recta
finds a cheaper route it can prove against the route you would use anyway, and charges exactly 5 % of the saving it
verifies on chain after you execute. No saving, no charge.

This package runs Recta's four steps with the wallet your agent already has:

```
evaluate → authorizeFee → execute → report
```

It never receives a key. Before it signs or sends anything it checks it locally, and those checks cannot be turned off.

No code to write? [`@recta/mcp`](https://www.npmjs.com/package/@recta/mcp) runs this same flow as a local MCP server, and
Recta Preflight (<https://api.recta.build/preflight>) is a free hosted check with no wallet at all.

## Install

```
npm install @recta/client viem
```

`viem` (>= 2.38.3, < 3) is a peer dependency: you choose and pin its version. The package has no other dependency.

## Use

```ts
import { createRectaClient, viemSigner, viemChainReader } from "@recta/client";

const recta = createRectaClient({
  signer: viemSigner({ account, walletClientFor: (chainId) => walletClients[chainId] }),
  chain: viemChainReader((chainId) => publicClients[chainId]),
  limits: {
    maxPermitUsdcAtomic: 5_000_000n, // never authorize more than 5 USDC in one fee permit
    maxNativeValueWei: 10n ** 15n,   // never attach more than 0.001 native to one route transaction
    minOutputBps: 9900,              // required, 1–10000: the route must guarantee the recipient at least 99 % of the amount sent
  },
  referrer: "0x…",                   // optional: the integrator that ships this agent (see "Referral for integrators")
});

// Dry run: evaluates and checks, signs no permit, sends no transaction. It stops at the fee permit, before the
// transactions exist (Recta hands them out only after the permit is signed): `preview.fee` carries the permit it
// would sign and `funds`, whether this wallet can pay it (see "Paying the fee").
const preview = await recta.run(request, { dryRun: true });

// The whole flow.
const result = await recta.run(request);
```

`request` is Recta's evaluation request (schema in the
[service descriptor](https://api.recta.build/v1/golden-corridor/commercial-evaluations/schema)); its `sender` must be
your signer's address. Each step is also available alone: `evaluate`, `authorizeFee`, `check`, `execute`, `report`,
`ledger`, `payDebt`, `feeFunds`, `feeApproval`.

An EOA signs its requests as EIP-191 signatures recovered to the sender's address. A smart account on Base signs
through `smartAccountSigner` (see "Smart accounts").

## Preflight in front of the bridge you already use

`withPreflight` runs Recta Preflight, free and unsigned, before every call to the bridge your agent already makes, so
the check happens on each transfer without the model having to remember it. It reports the route's total cost and
arrival time, and whether Recta proves a cheaper route (for example Base → Arbitrum, 1,000 USDC: 2.39 USDC cheaper than
LI.FI, measured on 2026-11-19). By default the bridge always runs, with the same arguments and the same result; a
failed or slow preflight (10 s at most) never blocks it. A transfer outside Recta's corridors is not checked.

A transfer you build yourself needs `source_network`, `source_asset`, `destination_network`, `destination_asset` and
`amount` (whole tokens; a string, a positive number or a bigint). From 0.1.11 a missing or unusable field throws
`PreflightInputError` before any request instead of sending an incomplete body, and without `onPreflight` the first
failed or refused preflight of each wrapped call is reported once with `console.warn` (`quiet: true` hides it).

LI.FI SDK:

```ts
import { executeRoute } from "@lifi/sdk";
import { withPreflight, lifiTransfer } from "@recta/client";

const execute = withPreflight(executeRoute, (route) => lifiTransfer(route), {
  onPreflight: ({ answer }) => console.log(answer?.outcome, answer?.via_recta?.saving_usdc),
  // stopOnSaving: true, // throw RectaSavingFoundError before bridging when Recta proves a saving
});
await execute(route);
```

A tool of the Vercel AI SDK (or any `{ execute(input) }` tool): its result gets a `recta_preflight` field, so the model
sees the cost, the arrival and any proven saving. With `stopOnSaving`, a proven saving returns
`{ status: "RECTA_SAVING_FOUND", recta_preflight }` instead of bridging, and the model can call the tool again with
`skip_preflight: true` to bridge anyway.

```ts
import { withPreflightTool, transferFromChainTokens } from "@recta/client";

const bridgeTool = withPreflightTool(myBridgeTool, (input) =>
  transferFromChainTokens({ fromChainId: input.fromChainId, toChainId: input.toChainId, fromToken: input.token, toToken: input.destinationToken, fromAmount: input.amount, baseline_provider: "across" }),
);
```

`preflight(transfer)` makes one check directly; `transferFromChainTokens` and `lifiTransfer` turn chain ids, token
addresses and atomic amounts into Recta's network and asset keys. Requests carry `recta-client/<version> (preflight)`
and nothing else about you. 20 free preflight checks a day per IP address.

## Network, asset and route names

`RECTA_NETWORK_KEYS`, `RECTA_ASSET_KEYS` and `RECTA_PROVIDER_KEYS` list Recta's keys, and the types `RectaNetwork`,
`RectaAsset` and `RectaProvider` let your editor offer them. Common names are read as those keys before anything is
signed: any case, `"Ethereum Mainnet"`, `"BSC"`, `"Arbitrum One"`, a chain ID such as `8453`, `"eip155:8453"`,
`"Tether"`, `"LI.FI"` (`networkKeyOf`, `assetKeyOf`, `providerKeyOf`, `readTransferNames`). A misspelt name is not
guessed before a signature; `preflight` sends it as written and the service reads it and says what it understood.
`preflight` needs only `source_network`, `destination_network` and `amount` (also as `from`, `to` and `value`): the
service reads USDC when no token is named (USDT from Tron), the same token on arrival when `destination_asset` is left
out, amounts such as `"1,000"`, `"1k"` or `"1000 USDC"`, and lists what it read, filled or set aside.

## Which route to declare

`baseline_provider` is the route your agent would use without Recta. Declare the one it really uses: the saving and
the 5 % are measured against it, so declaring a worse route only makes you pay more. The fit check
(`GET https://api.recta.build/v1/golden-corridor/fit`) lists the routes you can declare for each corridor in
`declarable_baselines`.

If your agent bridges through LI.FI (its public API or an aggregator built on it), declare `lifi` wherever the fit
check lists it; it is refused with `latency_class` SECONDS or MINUTES. Recta reads LI.FI's own transaction, its fee
included.

If your route is already the cheapest, Recta answers with no saving and charges nothing: keep your route.

## Paying the fee: USDC and the Permit2 allowance on Base

Recta's fee is collected in USDC on Base through Permit2. Signing the permit is not enough: when Recta settles it,
Permit2 pulls the fee with USDC's own `transferFrom`, so the wallet also needs, on Base, (1) at least the permit's amount
in USDC and (2) an ERC-20 allowance from USDC to Permit2 (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) of at least that
amount. A new wallet has neither.

Before it signs a fee or debt permit, the client reads both through `chain.readFeeFunds` (on Base: `viemChainReader`
uses `publicClients[8453]`) and refuses, with `RectaCheckError` `fee_balance` or `fee_allowance`, when either is short.
Nothing is signed and no route transaction is sent, so a route never executes with a fee Recta cannot collect.

```ts
const funds = await recta.feeFunds();      // { ready, balanceUsdcAtomic, permit2AllowanceUsdcAtomic, missing }
if (funds.missing.includes("allowance")) {
  const approval = recta.feeApproval();    // USDC.approve(Permit2, maxPermitUsdcAtomic) on Base, for you to send
  // send `approval` (chainId, to, data, value) with your own wallet
}
```

The approval is bounded: `feeApproval` defaults to, and may not exceed, `maxPermitUsdcAtomic`, and
`permit2ApprovalTransaction` refuses 0 and any "unlimited" amount. The client never approves by itself. Each collected
fee lowers the allowance; approve again when `feeFunds` reports it short. The check is a snapshot at signing: a wallet
that later spends its USDC or revokes the allowance leaves the fee unpaid, which Recta records as a debt to settle
before the next evaluation (`payDebt`).

When the route itself starts from USDC on Base, the transfer spends the same balance before the fee is pulled, so the
balance must cover the transfer plus the fee: `run` passes the request to `authorizeFee` for that (pass it yourself as
`authorizeFee(id, { request })` when calling the steps alone), and `execute` checks the funds again, for every fee
this client authorized or found authorized, right before the first transaction. A reader error never carries the RPC
URL (it may hold an API key).

Since 0.1.4 `RectaChainReader` requires `readFeeFunds`; `createRectaClient` refuses a reader without it.

A custom `RectaChainReader` must implement `readFeeFunds(owner)`; when it cannot read Base it must throw, and the permit
is then not signed (a dry run reports `funds: null` and the reason).

## When a send goes wrong

`execute()` sends the route's transactions in order. With a local key (`viemSigner`), the approval and the transfer
leave back to back on consecutive nonces, so they fit in Recta's 60-second window even on Ethereum; other wallets wait
for each receipt. Errors say what happened:

- `RectaSendUnknownError` (`check` `transaction_unknown`): a transaction may have been sent and its outcome is not
  known. `sentTxHashes` lists every hash already sent, `resultId` the evaluation, and `transferSent` is `NO` only when the
  transfer was certainly never sent (otherwise `UNKNOWN`). Look them up on chain (with no hash,
  the account's latest transactions) before sending anything again, by Recta or any other route. If the transfer
  succeeded, report it with `report(resultId, originTxHash)`.
- `RectaCheckError` `transaction_failed`: the named transaction was mined and reverted.
- `wallet_*` checks (the MetaMask signer): their message says what was sent.
- Any other `RectaCheckError`: nothing was signed or sent.

## What is checked before signing

**Pins.** The package carries Recta's fee addresses in its own code: Permit2, x402's `upto` proxy, USDC on Base,
Recta's fee recipient and Recta's facilitator. Recta's wallet policy is read live and must agree with them; if it does
not, nothing is signed.

**The fee permit** (Permit2 `PermitWitnessTransferFrom` on Base) is signed only if the domain is Permit2 on Base, the
types are exactly Recta's, the spender is the `upto` proxy, the token is USDC, `witness.to` is Recta's recipient,
`witness.facilitator` is Recta's sender, the amount is the decision's cap plus what it carries from earlier unpaid fees
and is within `maxPermitUsdcAtomic`, and the deadline is in the future and no later than the commercial expiry plus 37
days. The typed data signed is rebuilt from those checked fields, not taken as the server sent it. Recta settles exactly
5 % of the verified saving, never more than the permit.

**The fee permit is signed before the route can be reviewed.** Recta hands out a decision's transactions only once its
fee authorization is stored, so the permit comes first. Its ceiling (`max_fee_authorization` plus earlier unpaid fees,
never more than `maxPermitUsdcAtomic`) is the most you can owe for a decision; Recta still settles only 5 % of a saving
it verifies on chain, so a route you refuse below and never execute owes nothing.

**Every route transaction** is checked against a route table pinned in this package, generated from Recta's own server
configuration: for each EVM corridor, the source and destination tokens and the only contracts a route may approve
and call, with the destination each call must name. The wallet policy Recta serves never adds to it. A transaction is
sent only if: it is EIP-1559 with an empty access list, on the source chain, from your signer, within your request's
gas price ceilings; an approval is `approve` of the pinned source token, for exactly the transfer amount, to the pinned
contract the execution then calls; the execution decodes as that contract's own call (Across `deposit`, CCTP V2
`depositForBurn` or LayerZero OFT/Stargate `send`) naming your sender, your recipient, the source token and the exact
amount, the pinned destination (Across chain id and output token, with no message; CCTP domain, completable by
anyone; LayerZero endpoint id, with no executor options, compose message or OFT command), and a guaranteed output of at least `minOutputBps` of the
amount (Across `outputAmount`, CCTP amount minus `maxFee`, LayerZero `minAmountLD`); native value is allowed only as
the declared messaging fee, within `maxNativeValueWei`.

Native ETH (since 0.1.13: Ethereum to and from Base, Arbitrum and Optimism, `source_asset` and `destination_asset`
`"ETH"`, amount in ETH): the route is an Across `deposit` of the network's wrapped ETH with no approval, and its value
must be exactly the amount you asked to move (that value is the transfer itself, so `maxNativeValueWei` does not
bound it). Across delivers native ETH to a recipient without code.

`report` returns `stage`: `ACCRUED` (Recta verified and recorded the saving), `PENDING` (report again later) or
`REFUSED` (Recta will not accrue this execution; see `body.reason_code`).

**Debts.** If Recta refuses a new evaluation because an earlier fee could not be collected, `evaluate` throws
`RectaDebtError` with the offer. The package never signs a debt by itself: call `payDebt(offer)` if you agree (same
checks, exact amount).

## Safety

- **The key.** This package never receives a key: your signer signs and sends. Where the key lives is your choice of
  signer (`viemSigner` with your own account, `cdpSigner` with the key kept at Coinbase, `smartAccountSigner`).
- **How much, and to whom.** The amount and the recipient are the ones your request names; the package checks that the
  route delivers exactly there, but it does not cap them. Cap them in your own code, or in your wallet's policy (a rule
  on the deposit call's recipient and amount, if your wallet supports one, and a daily limit; Recta's wallet policy
  limits contracts and approvals, not the amount or recipient a bridge deposit names). `@recta/mcp`'s local server
  (`npx @recta/mcp`, from 0.1.14) refuses a transfer above `RECTA_MAX_AMOUNT` (default 1000 tokens) or to a recipient
  that is neither the wallet nor in `RECTA_ALLOWED_RECIPIENTS`.
- **What Recta can take.** Only the fee permit, within `maxPermitUsdcAtomic`: exactly 5 % of the saving verified on
  chain, never more than the permit, nothing without a saving.
- **Which contracts.** Exact-amount approvals to, and deposits into, the pinned bridge contracts (no message or hook at
  the destination), and a bounded USDC approval to Permit2 on Base for the fee (`feeApproval`). The bridges are run by
  third parties and some of their contracts are upgradeable proxies: the package pins their addresses, not their code.
- **If the price moves.** The route transaction fixes the least the recipient gets (`minOutputBps`) and its gas price
  ceilings; a decision already past its expiry is refused before the first transaction is sent. The fee is computed on
  the saving of the transfer as executed.
- **Replays.** A signed request carries its time (within 5 minutes of Recta's clock, either way) and its body's hash,
  and an evaluation its idempotency key: a repeat returns the stored decision. A fee permit has a Permit2 nonce and can
  be used once. Route transactions use your wallet's own nonce.
- **What Recta records.** Each evaluation (sender, recipient, amount, corridor) and its decision; Recta does not delete
  these records today. A verified saving is published in the public savings ledger with both transaction hashes. Recta's
  log lines for evaluations and executions carry no wallet address, transfer amount or transaction hash; Cloudflare, which hosts Recta, sees each request's IP
  address and keeps its request logs, whose URLs can include an address, 7 days.
- **Review.** Audited adversarially by Recta, with the fee contract simulated against Base's real Permit2; no
  independent external audit yet. Recta's server is not open source; this package is. Start with small amounts.
- **Changes and supply chain.** Pin the exact version you reviewed and check `npm audit signatures`: Recta's routes,
  contracts and fee addresses are pinned in each release, and a service that no longer matches them is refused, never
  followed. It has no dependency of its own: `viem` is a peer range, so pin it too.

## Limits of this version

- EVM sources and EVM recipients only. Solana, Tron and Bitcoin routes, Relay and deBridge are refused.
- Smart accounts on Base only, with transfers that start from Base (Recta's own rule: an address proves one account
  on one chain). The route is sent through an ERC-4337 bundler; an account that is only driven by its owner's direct
  calls (no bundler) is not supported by `smartAccountSigner`.
- Only the corridors and contracts pinned in the release, as a safety measure: the package refuses to sign against a
  contract it does not know. A corridor or contract Recta adds later is served by the API at once, but refused by
  this package until a new release pins it.

## Smart accounts

A smart account on Base works through `smartAccountSigner`: any viem smart account (for example
`toCoinbaseSmartAccount` from `viem/account-abstraction`) and an ERC-4337 bundler client on Base, with a paymaster if
one sponsors your gas:

```ts
import { createPublicClient, http } from "viem";
import { base } from "viem/chains";
import { createBundlerClient, toCoinbaseSmartAccount } from "viem/account-abstraction";
import { privateKeyToAccount } from "viem/accounts";
import { createRectaClient, smartAccountSigner, viemChainReader } from "@recta/client";

const client = createPublicClient({ chain: base, transport: http(BASE_RPC) });
const account = await toCoinbaseSmartAccount({ client, owners: [privateKeyToAccount(OWNER_KEY)], version: "1.1" });
const bundlerClient = createBundlerClient({ account, client, transport: http(BUNDLER_URL) });

const recta = createRectaClient({
  signer: smartAccountSigner({ account, bundlerClient }),
  chain: viemChainReader((chainId) => publicClients[chainId]),
  limits: { maxPermitUsdcAtomic: 5_000_000n, maxNativeValueWei: 10n ** 15n, minOutputBps: 9900 },
});
```

- The account is the `sender`, holds the USDC and pays the fee. Recta accepts a smart account on Base only, so its
  transfers must start from Base; any other source is refused before any request.
- Requests carry `x-recta-signer-chain: 8453` and are signed in Recta's v2 text, which also names the account and the
  chain. Recta asks the account on Base whether the signature holds (ERC-1271, or ERC-6492 while it is not deployed).
- A fee or debt permit is signed only once the account is deployed on Base (Permit2 cannot deploy it): otherwise
  `RectaCheckError` `account_not_deployed`. Its first user operation deploys it, for example the bounded approval from
  `feeApproval()`.
- Each checked route transaction is one user operation: the committed call, call gas limited to the committed gas
  limit, fees capped by the committed fee caps. The bundler client (and its paymaster) prepares it, and the signer
  checks it again before the account signs. Nothing is signed if they changed the call, the sender, the call gas, the
  fee caps or the init code, or if verification, pre-verification and paymaster gas exceed `maxOverheadGas` (default
  `DEFAULT_USER_OPERATION_OVERHEAD_GAS`, 1 500 000). A failed operation throws even when its bundle transaction
  succeeded. A receipt that does not arrive in time throws an error naming the operation: look it up before sending
  again.
- Recta recognizes the operation in a bundle sent straight to an ERC-4337 EntryPoint (v0.6, v0.7 or v0.8). A bundler
  that relays through another contract first is not recognized.
- `report` never sends a smart account's `approval_tx_hash`: the approval is the account's operation, not the
  committed transaction field by field, so Recta counts it at its committed upper bound.

## Coinbase CDP accounts

A [Coinbase CDP](https://docs.cdp.coinbase.com) EVM server account (an EOA whose key stays in CDP) works through
`cdpSigner`. This package does not depend on the CDP SDK:

```ts
import { CdpClient } from "@coinbase/cdp-sdk";
import { createRectaClient, cdpSigner, viemChainReader } from "@recta/client";

const cdp = new CdpClient();
const account = await cdp.evm.getOrCreateAccount({ name: "my-agent" });

const recta = createRectaClient({
  signer: cdpSigner({ account }),
  chain: viemChainReader((chainId) => publicClients[chainId]),
  limits: { maxPermitUsdcAtomic: 5_000_000n, maxNativeValueWei: 10n ** 15n, minOutputBps: 9900 },
});
```

CDP signs Recta's requests and the fee permit. On Ethereum, Base, Arbitrum, Optimism, Polygon and Avalanche, CDP also
sends each route transaction once this package has checked it. On any other chain, pass `walletClientFor` as well:
CDP then signs the transaction and your RPC sends it.

To limit the account to Recta's contracts at CDP's side too, apply the
[CDP Policy Engine policy Recta serves](https://api.recta.build/v1/golden-corridor/wallet-policy/cdp). CDP refuses
anything that policy does not allow, and it allows sending only on those six chains: with the policy applied, a route
on any other chain is refused by CDP unless you add your own rule for it.

## Referral for integrators

If you ship Recta inside a plugin, framework or agent template, set your own EVM address once as the `referrer` and
every agent that runs your integration carries it. Recta fixes it at the agent's first signed evaluation and never
changes it afterwards. You earn 20 % of the fees Recta actually collects from those agents (confirmed on chain) for
12 months, up to 200 USDC per agent, whether or not you pay fees yourself. One level only. The agent still pays exactly
5 % of its verified saving: your share comes out of Recta's 5 %, never on top of it.

The referrer travels in the query of the agent's own signed requests, so nobody relaying them can add, drop or change
it. It is ignored when it is the agent's own address.

Your reward is applied as a discount on your own Recta fees, or paid in USDC on Base once it reaches 10 USDC. Terms,
your balance and the agents you referred: `GET https://api.recta.build/v1/referrals/balance`, signed by your address.

## What each request identifies

Every request this package sends carries the User-Agent `recta-client/<version>`, so Recta can count real use of the package apart from other clients. It names the package and its version only: never an address, a key or a request body.

## Provenance

Every release is published from [RectaBuild/recta](https://github.com/RectaBuild/recta) by GitHub Actions with npm
provenance and no long-lived token. Check it before you trust a version:

```
npm audit signatures
```

## License

MIT
