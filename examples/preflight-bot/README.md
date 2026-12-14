# Recta preflight bot (template)

A small, open template for a bot or agent that moves USDC or USDT between chains on a schedule (a treasury rebalancer,
a payout run, an agent topping up another chain). Before each transfer it asks
[Recta Preflight](https://api.recta.build/preflight), free and with no key, whether a cheaper route is proven for that
exact transfer at the same chain state.

- **No proven saving:** the bot calls your own bridge, unchanged.
- **Proven saving:** without a key, the bot reports it and calls your bridge as before. With `PRIVATE_KEY`, it also
  runs Recta's route as a dry run: it signs the evaluation request, but no fee permit and no transaction. With
  `RECTA_EXECUTE=1` as well, it takes that route from its own wallet with
  [`@recta/client`](https://www.npmjs.com/package/@recta/client), which checks every signature locally against the
  limits in `bot.mjs`. If Recta refuses before anything is sent, the bot uses your bridge. Once a transaction may have
  left the wallet, the bot never falls back: it prints the hashes and stops, so the money is never sent twice.
- Recta charges 5 % of the saving it verifies on chain afterwards, nothing otherwise. That fee is paid in USDC on Base
  through a one-time Permit2 approval; the dry run shows whether the wallet is ready.

The saving is measured against the route you declare. Put the route your bot really uses as `baseline_provider` in
each transfer (otherwise Recta compares against LI.FI's quote).

Recta never holds keys or funds: the bot signs and sends every transaction itself.

## Run

```sh
npm install
node bot.mjs                                   # preflight only, no key
PRIVATE_KEY=0x… node bot.mjs                   # dry run of Recta's route when a saving is proven
PRIVATE_KEY=0x… RECTA_EXECUTE=1 node bot.mjs   # take it
```

`TRANSFERS` sets the planned transfers (JSON, whole tokens), for example
`[{"source_network":"base","destination_network":"arbitrum","amount":"1000"}]`; `recipient` (default: the bot's own
address) and `baseline_provider` are optional. `RPC_<chainId>` sets your own RPC
for a chain (viem's public default otherwise).

## Make it yours

Replace `yourBridge()` with the call your bot already makes, and `PLANNED` with your own schedule or rebalancing rule.
Keep the limits in `bot.mjs` at or below what your bot should ever sign, and add to `chains` any other network your bot sends from. Free preflight checks: 20 a day per IP
address. Docs for agents: https://api.recta.build/llms.txt
