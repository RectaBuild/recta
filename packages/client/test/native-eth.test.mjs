// Native ETH routes (BIT-ARCH-130 in route-hint): an Across deposit of WETH carrying exactly the amount as value, no approval.
// Run after the build: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, padHex, parseAbi } from "viem";
import { checkExecutionArtifact, PINNED_ROUTES } from "../dist/index.js";

const AGENT = "0x1111111111111111111111111111111111111111";
const RECIPIENT = "0x2222222222222222222222222222222222222222";
const ROUTE = PINNED_ROUTES["ethereum:ETH>base:ETH"];
const POOL = ROUTE.contracts[0].address;
const AMOUNT = 500000000000000000n; // 0.5 ETH
const NOW = 1_800_000_000n;
const ABI = parseAbi(["function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)", "function approve(address spender, uint256 amount)"]);
const w = (a) => padHex(a, { size: 32 });
const deposit = (o = {}) => encodeFunctionData({ abi: ABI, functionName: "deposit", args: [w(AGENT), w(RECIPIENT), w(o.input ?? ROUTE.source_token), w(ROUTE.output_token), AMOUNT, o.output ?? 499000000000000000n, 8453n, w("0x0000000000000000000000000000000000000000"), 1, 2, 0, "0x"] });
const tx = (role, to, data, value) => ({ role, chain_id: "1", from: AGENT, to, data, value_wei: String(value), gas_limit: "200000", max_fee_per_gas_wei: "3000000000", max_priority_fee_per_gas_wei: "1000000", transaction_type: "EIP1559", access_list: [] });
const artifact = (transactions) => ({ schema: "RECTA_COMMERCIAL_EXECUTION_ARTIFACT_V2", result_id: "r1", commercial_expiry_unix: String(NOW + 60n), transactions });
const REQUEST = { source_network: "ethereum", source_asset: "ETH", destination_network: "base", destination_asset: "ETH", amount: "0.5", sender: AGENT, recipient: RECIPIENT };
const check = (a, maxNativeValueWei = 0n) => checkExecutionArtifact(a, { resultId: "r1", request: REQUEST, limits: { signer: AGENT, nowUnix: NOW, maxNativeValueWei, minOutputBps: 9950 } });
const refusal = (a) => { try { check(a); return undefined; } catch (e) { return e.check; } };

test("the six native ETH routes are pinned by their WETH, Across only", () => {
  const keys = Object.keys(PINNED_ROUTES).filter((k) => PINNED_ROUTES[k].native === true).sort();
  assert.deepEqual(keys, ["arbitrum:ETH>ethereum:ETH", "base:ETH>ethereum:ETH", "ethereum:ETH>arbitrum:ETH", "ethereum:ETH>base:ETH", "ethereum:ETH>optimism:ETH", "optimism:ETH>ethereum:ETH"]);
  for (const k of keys) {
    assert.equal(PINNED_ROUTES[k].source_decimals, 18);
    assert.ok(PINNED_ROUTES[k].contracts.every((c) => c.protocol === "across"));
  }
});

test("a native deposit carrying exactly the amount passes, whatever the fee limit", () => {
  const c = check(artifact([tx("EXECUTION", POOL, deposit(), AMOUNT)]));
  assert.equal(c.transactions.length, 1);
  assert.equal(c.transactions[0].value, AMOUNT);
});

test("any other value, an approval, another input token or a low output is refused", () => {
  assert.equal(refusal(artifact([tx("EXECUTION", POOL, deposit(), 0n)])), "execution_value");
  assert.equal(refusal(artifact([tx("EXECUTION", POOL, deposit(), AMOUNT + 1n)])), "execution_value");
  const approve = encodeFunctionData({ abi: ABI, functionName: "approve", args: [POOL, AMOUNT] });
  assert.equal(refusal(artifact([tx("APPROVAL", ROUTE.source_token, approve, 0n), tx("EXECUTION", POOL, deposit(), AMOUNT)])), "approval");
  assert.equal(refusal(artifact([tx("EXECUTION", POOL, deposit({ input: "0x3333333333333333333333333333333333333333" }), AMOUNT)])), "execution_amount");
  assert.equal(refusal(artifact([tx("EXECUTION", POOL, deposit({ output: 1n }), AMOUNT)])), "execution_min_output");
});
