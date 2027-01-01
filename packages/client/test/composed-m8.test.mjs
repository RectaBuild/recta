// M8 composed corridors (route-hint BIT-ARCH-145/148): the Across periphery's swapAndBridge, every field checked
// against the pinned composition and the request; Tron recipients; earlier corridors unchanged.
// Run after the build: node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeFunctionData, padHex, parseAbi } from "viem";
import { checkExecutionArtifact, PINNED_ROUTES, tronAccountOf } from "../dist/index.js";

const AGENT = "0x1111111111111111111111111111111111111111";
const EVM_RECIPIENT = "0x2222222222222222222222222222222222222222";
const TRON_RECIPIENT = "TD5gsCwxykWsLN9aPrq2TAfNjByuZKYp4E"; // account 0x2222…2222
const OTHER_TRON = "TEdvoHEatmDKvTh3o9vBRB9Vdtbhn4QFhy"; // account 0x3333…3333
const EVIL = "0x6666666666666666666666666666666666666666";
const NOW = 1_800_000_000n;
const AMOUNT = 1000_000000n; // 1000 USDC
const ABI = parseAbi([
  "struct Fees { uint256 amount; address recipient; }",
  "struct BaseDepositData { address inputToken; bytes32 outputToken; uint256 outputAmount; address depositor; bytes32 recipient; uint256 destinationChainId; bytes32 exclusiveRelayer; uint32 quoteTimestamp; uint32 fillDeadline; uint32 exclusivityParameter; bytes message; }",
  "struct SwapAndDepositData { Fees submissionFees; BaseDepositData depositData; address swapToken; address exchange; uint8 transferType; uint256 swapTokenAmount; uint256 minExpectedInputTokenAmount; bytes routerCalldata; bool enableProportionalAdjustment; address spokePool; uint256 nonce; }",
  "function swapAndBridge(SwapAndDepositData swapAndDepositData) payable",
  "struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }",
  "function exactInputSingle(ExactInputSingleParams params) payable returns (uint256 amountOut)",
  "function approve(address spender, uint256 amount)",
  "function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)",
  "struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }",
  "struct MessagingFee { uint256 nativeFee; uint256 lzTokenFee; }",
  "function send(SendParam _sendParam, MessagingFee _fee, address _refundAddress) payable",
]);
const w = (a) => padHex(a, { size: 32 });
const ZERO = "0x0000000000000000000000000000000000000000";
const COMPOSED = ["ethereum:USDC>bnb_chain:USDT_BINANCE_PEG", "arbitrum:USDC>bnb_chain:USDT_BINANCE_PEG", "polygon:USDC>bnb_chain:USDT_BINANCE_PEG", "ethereum:USDC>tron_mainnet:USDT", "arbitrum:USDC>tron_mainnet:USDT", "polygon:USDC>tron_mainnet:USDT"];

const requestOf = (key, recipient) => {
  const [from, to] = key.split(">");
  const [source_network, source_asset] = from.split(":");
  const [destination_network, destination_asset] = to.split(":");
  return { source_network, source_asset, destination_network, destination_asset, amount: "1000", sender: AGENT, recipient };
};
const recipientOf = (key) => (PINNED_ROUTES[key].recipient_family === "TRON" ? TRON_RECIPIENT : EVM_RECIPIENT);
const recipientWordOf = (key) => (PINNED_ROUTES[key].recipient_family === "TRON" ? w(tronAccountOf(TRON_RECIPIENT)) : w(EVM_RECIPIENT));

/** A well-formed composed call for `key`, with `o` overriding any field. */
function composedCall(key, o = {}) {
  const route = PINNED_ROUTES[key];
  const pin = route.contracts.find((c) => c.protocol === "across_swap_and_bridge");
  const minExpected = o.minExpected ?? 999_000000n * 10n ** BigInt(pin.bridged_decimals - 6);
  const router = o.routerCalldata ?? encodeFunctionData({ abi: ABI, functionName: "exactInputSingle", args: [{
    tokenIn: o.tokenIn ?? route.source_token, tokenOut: o.tokenOut ?? pin.bridged_token, fee: o.fee ?? pin.pool_fee, recipient: o.swapRecipient ?? pin.swap_proxy,
    amountIn: o.amountIn ?? AMOUNT, amountOutMinimum: o.amountOutMinimum ?? minExpected, sqrtPriceLimitX96: o.sqrtPriceLimit ?? 0n,
  }] });
  const outputUnits = 10n ** BigInt(route.output_decimals - 6);
  return encodeFunctionData({ abi: ABI, functionName: "swapAndBridge", args: [{
    submissionFees: { amount: o.feeAmount ?? 0n, recipient: o.feeRecipient ?? ZERO },
    depositData: {
      inputToken: o.inputToken ?? pin.bridged_token, outputToken: o.outputToken ?? w(route.output_token), outputAmount: o.outputAmount ?? 998_000000n * outputUnits,
      depositor: o.depositor ?? AGENT, recipient: o.recipientWord ?? recipientWordOf(key), destinationChainId: o.destination ?? BigInt(pin.destination_id),
      exclusiveRelayer: o.exclusiveRelayer ?? w(ZERO), quoteTimestamp: o.quoteTimestamp ?? Number(NOW) - 10, fillDeadline: o.fillDeadline ?? Number(NOW) + 3600, exclusivityParameter: o.exclusivity ?? 0, message: o.message ?? "0x",
    },
    swapToken: o.swapToken ?? route.source_token, exchange: o.exchange ?? pin.exchange, transferType: o.transferType ?? 0, swapTokenAmount: o.swapTokenAmount ?? AMOUNT,
    minExpectedInputTokenAmount: minExpected, routerCalldata: router, enableProportionalAdjustment: o.proportional ?? true, spokePool: o.spokePool ?? pin.spoke_pool, nonce: o.nonce ?? 0n,
  }] });
}
const tx = (key, role, to, data, value = 0n) => ({ role, chain_id: String(PINNED_ROUTES[key].source_chain_id), from: AGENT, to, data, value_wei: String(value), gas_limit: "400000", max_fee_per_gas_wei: "3000000000", max_priority_fee_per_gas_wei: "1000000", transaction_type: "EIP1559", access_list: [] });
const approve = (spender, amount = AMOUNT) => encodeFunctionData({ abi: ABI, functionName: "approve", args: [spender, amount] });
const artifact = (transactions) => ({ schema: "RECTA_COMMERCIAL_EXECUTION_ARTIFACT_V2", result_id: "r1", commercial_expiry_unix: String(NOW + 60n), transactions });
const periphery = (key) => PINNED_ROUTES[key].contracts.find((c) => c.protocol === "across_swap_and_bridge").address;
const composedArtifact = (key, o = {}, value = 0n) => artifact([tx(key, "APPROVAL", PINNED_ROUTES[key].source_token, approve(periphery(key))), tx(key, "EXECUTION", periphery(key), o.data ?? composedCall(key, o), value)]);
const check = (key, a, recipient = recipientOf(key)) => checkExecutionArtifact(a, { resultId: "r1", request: requestOf(key, recipient), limits: { signer: AGENT, nowUnix: NOW, maxNativeValueWei: 10n ** 16n, minOutputBps: 9950 } });
const refusal = (key, a, recipient) => { try { check(key, a, recipient); return undefined; } catch (e) { return e.check ?? String(e); } };

test("every M8 composed corridor is pinned to the periphery's swapAndBridge only, with its whole composition", () => {
  const composed = Object.keys(PINNED_ROUTES).filter((k) => PINNED_ROUTES[k].contracts.some((c) => c.protocol === "across_swap_and_bridge")).sort();
  assert.deepEqual(composed, [...COMPOSED].sort());
  for (const k of composed) {
    const [pin, ...rest] = PINNED_ROUTES[k].contracts;
    assert.equal(rest.length, 0, `${k} pins nothing but the composition`);
    for (const f of ["spoke_pool", "swap_proxy", "exchange", "bridged_token"]) assert.match(pin[f], /^0x[0-9a-f]{40}$/);
    assert.ok(Number.isInteger(pin.pool_fee) && pin.pool_fee > 0);
  }
});

test("a well-formed composed execution passes on every composed corridor", () => {
  for (const k of COMPOSED) {
    const c = check(k, composedArtifact(k));
    assert.equal(c.transactions.length, 2, k);
    assert.equal(c.transactions[1].to, periphery(k));
  }
});

test("each manipulated field of a composed call is refused, on every composed corridor", () => {
  for (const k of COMPOSED) {
    const route = PINNED_ROUTES[k];
    const pin = route.contracts[0];
    const cases = {
      depositor: [{ depositor: EVIL }, "execution_parties"],
      recipient: [{ recipientWord: w(EVIL) }, "execution_parties"],
      swap_token: [{ swapToken: EVIL }, "execution_amount"],
      swap_amount_low: [{ swapTokenAmount: AMOUNT - 1n }, "execution_amount"],
      swap_amount_high: [{ swapTokenAmount: AMOUNT + 1n }, "execution_amount"],
      transfer_type_permit: [{ transferType: 1 }, "execution_transfer"],
      transfer_type_transfer: [{ transferType: 2 }, "execution_transfer"],
      submission_fee: [{ feeAmount: 1n, feeRecipient: EVIL }, "execution_fees"],
      submission_fee_recipient: [{ feeRecipient: EVIL }, "execution_fees"],
      nonce: [{ nonce: 7n }, "execution_transfer"],
      exchange: [{ exchange: EVIL }, "execution_swap"],
      router_token_in: [{ tokenIn: EVIL }, "execution_swap"],
      router_token_out: [{ tokenOut: EVIL }, "execution_swap"],
      router_fee: [{ fee: pin.pool_fee === 100 ? 500 : 100 }, "execution_swap"],
      router_recipient: [{ swapRecipient: EVIL }, "execution_swap"],
      router_amount: [{ amountIn: AMOUNT - 1n }, "execution_swap"],
      router_minimum: [{ amountOutMinimum: 1n }, "execution_swap"],
      router_price_limit: [{ sqrtPriceLimit: 1n }, "execution_swap"],
      router_other_call: [{ routerCalldata: approve(EVIL) }, "execution_swap"],
      router_extra_bytes: [{ routerCalldata: `${encodeFunctionData({ abi: ABI, functionName: "exactInputSingle", args: [{ tokenIn: route.source_token, tokenOut: pin.bridged_token, fee: pin.pool_fee, recipient: pin.swap_proxy, amountIn: AMOUNT, amountOutMinimum: 999_000000n * 10n ** BigInt(pin.bridged_decimals - 6), sqrtPriceLimitX96: 0n }] })}00` }, "execution_swap"],
      zero_minimum: [{ minExpected: 0n, amountOutMinimum: 0n }, "execution_swap"],
      spoke_pool: [{ spokePool: EVIL }, "execution_destination"],
      input_token: [{ inputToken: EVIL }, "execution_destination"],
      destination: [{ destination: 8453n }, "execution_destination"],
      output_token: [{ outputToken: w(EVIL) }, "execution_destination"],
      message: [{ message: "0x1234" }, "execution_destination"],
      relative_quote: [{ quoteTimestamp: 60 }, "execution_destination"],
      relative_deadline: [{ fillDeadline: 3600 }, "execution_destination"],
      past_deadline: [{ fillDeadline: Number(NOW) - 1 }, "execution_destination"],
      low_output: [{ outputAmount: 1n }, "execution_min_output"],
      // Fable A-1: a small but consistent swap minimum (a sandwich would deposit cents).
      tiny_swap_minimum: [{ minExpected: 1n }, "execution_min_output"],
      swap_minimum_below_bps: [{ minExpected: 994_000000n * 10n ** BigInt(pin.bridged_decimals - 6) }, "execution_min_output"],
      swap_minimum_below_output: [{ minExpected: 997_000000n * 10n ** BigInt(pin.bridged_decimals - 6) }, "execution_min_output"],
      exclusive_relayer: [{ exclusiveRelayer: w(EVIL), exclusivity: 4_294_967_295 }, "execution_destination"],
      exclusivity_only: [{ exclusivity: 60 }, "execution_destination"],
      far_deadline: [{ fillDeadline: 4_294_967_295 }, "execution_destination"],
      future_quote: [{ quoteTimestamp: Number(NOW) + 3600 }, "execution_destination"],
    };
    for (const [name, [o, expected]] of Object.entries(cases)) assert.equal(refusal(k, composedArtifact(k, o)), expected, `${k}: ${name}`);
    // Calldata shape, value, approval and target.
    assert.equal(refusal(k, composedArtifact(k, { data: `${composedCall(k)}00` })), "execution_call", `${k}: trailing bytes`);
    assert.equal(refusal(k, composedArtifact(k, {}, 1n)), "execution_value", `${k}: native value`);
    const exec = tx(k, "EXECUTION", periphery(k), composedCall(k));
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", route.source_token, approve(periphery(k), AMOUNT + 1n)), exec])), "approval_amount", `${k}: approval amount`);
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", route.source_token, approve(EVIL)), exec])), "approval_spender", `${k}: approval spender`);
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", pin.bridged_token, approve(periphery(k))), exec])), "approval", `${k}: approval of another token`);
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", route.source_token, approve(periphery(k))), tx(k, "EXECUTION", EVIL, composedCall(k))])), "execution_target", `${k}: other target`);
    // A plain SpokePool deposit is not pinned on a composed corridor (it would deliver the source token, not the asset asked for).
    const plain = encodeFunctionData({ abi: ABI, functionName: "deposit", args: [w(AGENT), recipientWordOf(k), w(route.source_token), w(route.output_token), AMOUNT, AMOUNT, BigInt(pin.destination_id), w(ZERO), 1, 2, 0, "0x"] });
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", route.source_token, approve(pin.spoke_pool)), tx(k, "EXECUTION", pin.spoke_pool, plain)])), "approval_spender", `${k}: plain SpokePool deposit`);
    assert.equal(refusal(k, artifact([tx(k, "APPROVAL", route.source_token, approve(periphery(k))), tx(k, "EXECUTION", periphery(k), plain)])), "execution_call", `${k}: deposit() on the periphery`);
  }
});

test("the edges a legitimate call may reach still pass: minimum at minOutputBps and equal to the output, deadline at the buffer", () => {
  for (const k of COMPOSED) {
    const pin = PINNED_ROUTES[k].contracts[0];
    const out = 10n ** BigInt(PINNED_ROUTES[k].output_decimals - 6);
    const br = 10n ** BigInt(pin.bridged_decimals - 6);
    assert.equal(check(k, composedArtifact(k, { minExpected: 995_000000n * br, outputAmount: 995_000000n * out })).transactions.length, 2, k);
    assert.equal(check(k, composedArtifact(k, { fillDeadline: Number(NOW) + 21_600, quoteTimestamp: Number(NOW) + 600 })).transactions.length, 2, k);
  }
});

test("Tron recipients: base58check checked and carried as their 20-byte account", () => {
  assert.equal(tronAccountOf(TRON_RECIPIENT), "0x2222222222222222222222222222222222222222");
  assert.equal(tronAccountOf("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"), "0xa614f803b6fd780986a42c78ec9c7f77e6ded13c");
  assert.equal(tronAccountOf("TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"), undefined, "bad checksum");
  assert.equal(tronAccountOf("T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb"), undefined, "zero account");
  assert.equal(tronAccountOf(EVM_RECIPIENT), undefined);
  const k = "polygon:USDC>tron_mainnet:USDT";
  assert.equal(refusal(k, composedArtifact(k), OTHER_TRON), "execution_parties", "another Tron recipient than the call's");
  assert.equal(refusal(k, composedArtifact(k), EVM_RECIPIENT), "recipient", "an EVM recipient towards Tron");
  assert.equal(refusal(k, composedArtifact(k), "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u"), "recipient", "bad checksum");
  const b = "ethereum:USDC>bnb_chain:USDT_BINANCE_PEG";
  assert.equal(refusal(b, composedArtifact(b), TRON_RECIPIENT), "recipient", "a Tron recipient towards BNB");
  // Plain Across and USDT0 towards Tron carry the same word.
  const across = "base:USDC>tron_mainnet:USDT";
  const ar = PINNED_ROUTES[across];
  const pool = ar.contracts[0].address;
  const dep = encodeFunctionData({ abi: ABI, functionName: "deposit", args: [w(AGENT), w(tronAccountOf(TRON_RECIPIENT)), w(ar.source_token), w(ar.output_token), AMOUNT, 998_000000n, 728126428n, w(ZERO), 1, 2, 0, "0x"] });
  assert.equal(check(across, artifact([tx(across, "APPROVAL", ar.source_token, approve(pool)), tx(across, "EXECUTION", pool, dep)])).transactions.length, 2);
  const usdt0 = "arbitrum:USDT>tron_mainnet:USDT";
  const ur = PINNED_ROUTES[usdt0];
  const oft = ur.contracts.find((c) => c.protocol === "oft");
  const send = encodeFunctionData({ abi: ABI, functionName: "send", args: [{ dstEid: oft.destination_id, to: w(tronAccountOf(TRON_RECIPIENT)), amountLD: AMOUNT, minAmountLD: 999_000000n, extraOptions: "0x", composeMsg: "0x", oftCmd: "0x" }, { nativeFee: 1000n, lzTokenFee: 0n }, AGENT] });
  assert.equal(check(usdt0, artifact([tx(usdt0, "APPROVAL", ur.source_token, approve(oft.address)), tx(usdt0, "EXECUTION", oft.address, send, 1000n)])).transactions.length, 2);
});

test("Stargate is pinned only where it delivers the asset asked for (never pathUSD on Tempo)", () => {
  const k = "base:USDC>tempo:PATHUSD";
  assert.deepEqual(PINNED_ROUTES[k].contracts.map((c) => c.protocol), ["across"]);
  assert.ok(PINNED_ROUTES["base:USDC>tempo:USDC_STARGATE"].contracts.some((c) => c.protocol === "oft"));
});

test("earlier corridors keep passing: a plain Across deposit Ethereum to Base", () => {
  const k = "ethereum:USDC>base:USDC";
  const r = PINNED_ROUTES[k];
  const pool = r.contracts.find((c) => c.protocol === "across").address;
  const dep = encodeFunctionData({ abi: ABI, functionName: "deposit", args: [w(AGENT), w(EVM_RECIPIENT), w(r.source_token), w(r.output_token), AMOUNT, 998_000000n, 8453n, w(ZERO), 1, 2, 0, "0x"] });
  assert.equal(check(k, artifact([tx(k, "APPROVAL", r.source_token, approve(pool)), tx(k, "EXECUTION", pool, dep)])).transactions.length, 2);
  assert.equal(refusal(k, artifact([tx(k, "APPROVAL", r.source_token, approve(pool)), tx(k, "EXECUTION", pool, composedCall("ethereum:USDC>tron_mainnet:USDT"))])), "execution_call", "swapAndBridge on a plain corridor");
});
