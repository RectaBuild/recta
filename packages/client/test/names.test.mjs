// BIT-OPS-207 (route-hint): the client reads names exactly as api.recta.build does before it signs (never a slip).
// Run after the build: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { networkKeyOf, assetKeyOf, providerKeyOf, readTransferNames, RECTA_NETWORK_KEYS } from "../dist/index.js";

test("exact names, exchange labels and chain IDs are read; slips and other chains are not", () => {
  for (const [raw, key] of [["Ethereum Mainnet", "ethereum"], ["BSC", "bnb_chain"], ["Arbitrum One", "arbitrum"], ["8453", "base"], ["eip155:42161", "arbitrum"], ["Tron (TRC20)", "tron_mainnet"], ["Base (L2)", "base"]]) assert.equal(networkKeyOf(raw), key, raw);
  for (const raw of ["solanu", "Etherium", "Hyperliquid L1", "Avalanche L1", "Arbitrum Nova", "Base Sepolia", "litcoin", "ⓔthereum"]) assert.equal(networkKeyOf(raw), undefined, raw);
  for (const key of RECTA_NETWORK_KEYS) assert.equal(networkKeyOf(key), key);
  assert.equal(assetKeyOf("usdc", "bnb_chain"), "USDC_BINANCE_PEG");
  assert.equal(assetKeyOf("usdt coin", undefined, { near: true }), undefined);
  assert.equal(providerKeyOf("LI.FI"), "lifi");
});

test("a request is read once and reading it again changes nothing", () => {
  const once = readTransferNames({ source_network: "Base Mainnet", source_asset: "usdc", destination_network: "Arbitrum One", destination_asset: "USDC", amount: "10" });
  assert.equal(once.body.source_network, "base");
  assert.equal(once.body.destination_network, "arbitrum");
  assert.deepEqual(readTransferNames(once.body).normalized, []);
});
