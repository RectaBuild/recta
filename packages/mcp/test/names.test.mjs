// BIT-OPS-207 in route-hint (Miguel, 2026-12-05): names read as the agent meant them, and closed lists in the tool schemas.
// Run after the build: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { keylessSigner } from "../dist/index.js";
import { createLocalServer, TOOLS } from "../dist/server.js";
import { networkKeyOf, assetKeyOf, providerKeyOf, RECTA_NETWORK_KEYS, RECTA_ASSET_KEYS, RECTA_PROVIDER_KEYS } from "../dist/names.js";

const limits = { maxPermitUsdcAtomic: 1_000_000n, maxNativeValueWei: 0n, minOutputBps: 9900 };
const chain = { waitForSuccess: async () => true, readFeeFunds: async () => { throw new Error("unused"); } };

test("the same reader as the service, and the same reader as @recta/client", () => {
  assert.equal(readFileSync(new URL("../src/names.ts", import.meta.url), "utf8"), readFileSync(new URL("../../client/src/names.ts", import.meta.url), "utf8"));
  for (const [raw, key] of [["Ethereum Mainnet", "ethereum"], ["bsc", "bnb_chain"], ["Arbitrum One", "arbitrum"], [8453, "base"], ["eip155:10", "optimism"], ["Base Sepolia", undefined], ["opBNB Chain", undefined]]) assert.equal(networkKeyOf(raw), key, String(raw));
  // Slips are read only with near, which this package never uses before a signature (the service reads them in its free checks).
  assert.equal(networkKeyOf("Etherium"), undefined);
  assert.equal(networkKeyOf("solanu", { near: true }), "solana_mainnet");
  assert.equal(assetKeyOf("usdt", "bnb_chain"), "USDT_BINANCE_PEG");
  assert.equal(assetKeyOf("usdd"), undefined);
  assert.equal(providerKeyOf("LI.FI"), "lifi");
});

test("every corridor field and route is a closed list in the tool schemas", () => {
  for (const tool of TOOLS) {
    const p = tool.inputSchema.properties ?? {};
    for (const f of ["source_network", "destination_network"]) if (p[f]) assert.deepEqual(p[f].enum, RECTA_NETWORK_KEYS, `${tool.name}.${f}`);
    for (const f of ["source_asset", "destination_asset"]) if (p[f]) assert.deepEqual(p[f].enum, RECTA_ASSET_KEYS, `${tool.name}.${f}`);
    if (p.baseline_provider) assert.deepEqual(p.baseline_provider.enum, RECTA_PROVIDER_KEYS, `${tool.name}.baseline_provider`);
  }
});

test("recta_preflight and recta_fit send Recta's keys for every exact name, and leave slips for the service to read", async () => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ status: "OK" }), { status: 200 }); };
  const s = createLocalServer({ signer: keylessSigner(), chain, limits, allowExecute: false, keyless: true, fetch: f, gasCapsFor: async () => { throw new Error("unused"); } });
  await s.call("recta_preflight", { source_network: "Ethereum Mainnet", source_asset: "usd coin", destination_network: "BSC", destination_asset: "tether", amount: " 1000 ", baseline_provider: "Li.Fi" });
  assert.deepEqual(JSON.parse(calls[0].init.body), { source_network: "ethereum", source_asset: "USDC", destination_network: "bnb_chain", destination_asset: "USDT_BINANCE_PEG", amount: "1000", baseline_provider: "lifi" });
  await s.call("recta_preflight", { source_network: "solanu", source_asset: "usdc", destination_network: "base", amount: "1,000,000" });
  const sent = JSON.parse(calls.at(-1).init.body);
  assert.deepEqual([sent.source_network, sent.amount], ["solanu", "1,000,000"]);
  await s.call("recta_fit", { source_network: "Ethereum Mainnet", source_asset: "usdc", destination_network: "bsc" });
  const q = new URL(calls.at(-1).url).searchParams;
  assert.deepEqual([q.get("source_network"), q.get("source_asset"), q.get("destination_network"), q.get("destination_asset")], ["ethereum", "USDC", "bnb_chain", "USDC_BINANCE_PEG"]);
});
