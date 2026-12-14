# Recta preflight bot (template)

A small, open template for a bot or agent that moves USDC or USDT between chains on a schedule (a treasury rebalancer,
a payout run, an agent topping up another chain). Before each transfer it asks
[Recta Preflight](https://api.recta.build/preflight), free and with no key, whether a cheaper route is proven for that
exact transfer at the same chain state.

- **No proven saving:** the bot calls your own bridge, unchanged.
- **Proven saving:** without a key, the bot reports it and calls your bridge as before. With `PRIVATE_KEY`, it also
  runs Recta's route as a dry run (nothing signed). With `RECTA_EXECUTE=1` as well, it takes that route from its own wallet with
  [`@recta/client`](https://www.npmjs.com/package/@recta/client), which checks every signature locally against the
  limits in `bot.mjs`; if any check refuses, the bot falls back to your bridge. Recta charges 5 % of the saving it verifies on chain afterwards, nothing otherwise.

Recta never holds keys or funds: the bot signs and sends every transaction itself.

## Run

```sh
npm install
node bot.mjs                                   # preflight only, no key
PRIVATE_KEY=0x… node bot.mjs                   # dry run of Recta's route when a saving is proven
PRIVATE_KEY=0x… RECTA_EXECUTE=1 node bot.mjs   # take it
```

`TRANSFERS` sets the planned transfers (JSON, whole tokens), for example
`[{"source_network":"base","destination_network":"arbitrum","amount":"1000"}]`. `RPC_<chainId>` sets your own RPC
for a chain (viem's public default otherwise).

## Make it yours

Replace `yourBridge()` with the call your bot already makes, and `PLANNED` with your own schedule or rebalancing rule.
Keep the limits in `bot.mjs` at or below what your bot should ever sign. Free preflight checks: 20 a day per IP
address. Docs for agents: https://api.recta.build/llms.txt
