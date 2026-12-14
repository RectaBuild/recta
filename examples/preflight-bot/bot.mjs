// Recta preflight bot: an open template for an agent or treasury bot that moves USDC/USDT between chains.
// Before each planned transfer it asks Recta Preflight (free, no key, no wallet) whether a cheaper route is proven.
// No saving: it calls YOUR bridge, unchanged. Saving: with RECTA_EXECUTE=1 it takes Recta's route from its own wallet
// (dry run otherwise); without a key it only reports. Recta never holds keys or funds.
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import { createRectaClient, preflight, RectaCheckError, RectaSendUnknownError, viemChainReader, viemSigner } from "@recta/client";

// The transfers your bot plans (whole tokens). Replace with your own schedule or rebalancing rule.
const PLANNED = JSON.parse(process.env.TRANSFERS ?? '[{"source_network":"base","destination_network":"arbitrum","amount":"1000"}]');

// Your current bridge, called when Recta proves no saving. Replace this stub with the call you already make.
async function yourBridge(transfer) {
  console.log(`[your bridge] ${transfer.amount} ${transfer.source_network} → ${transfer.destination_network}`);
}

const key = process.env.PRIVATE_KEY;
const execute = process.env.RECTA_EXECUTE === "1";
const account = key ? privateKeyToAccount(key) : undefined;
// The chains the bot can send from; add any other network Recta serves that your bot uses.
const chains = [mainnet, base, arbitrum, optimism, polygon];
const rpc = (chain) => http(process.env[`RPC_${chain.id}`]);
const recta = account && createRectaClient({
  signer: viemSigner({ account, walletClientFor: (id) => createWalletClient({ account, chain: chains.find((c) => c.id === id), transport: rpc(chains.find((c) => c.id === id)) }) }),
  chain: viemChainReader((id) => createPublicClient({ chain: chains.find((c) => c.id === id), transport: rpc(chains.find((c) => c.id === id)) })),
  // Local limits, checked before every signature: change them to your bot's own.
  limits: { maxPermitUsdcAtomic: 5_000_000n, maxNativeValueWei: 10n ** 15n, minOutputBps: 9900 },
});

for (const transfer of PLANNED) {
  const answer = await preflight({ ...transfer, ...(account ? { sender: account.address } : {}) }).catch((e) => ({ outcome: "PREFLIGHT_FAILED", message: String(e) }));
  console.log(`[preflight] ${transfer.amount} ${transfer.source_network} → ${transfer.destination_network}: ${answer.outcome ?? answer.http_status}${answer.via_recta?.saving_usdc ? `, saving ${answer.via_recta.saving_usdc} USDC` : ""}`);
  const body = answer.execute_via_recta?.body_to_sign;
  if (answer.outcome !== "SAVING_FOUND" || !body || !recta) {
    await yourBridge(transfer); // no proven saving (or no key): the bot does what it always did
    continue;
  }
  const request = { ...body, sender: account.address, recipient: transfer.recipient ?? account.address };
  // Before anything is sent, any refusal falls back to your bridge.
  let resultId, artifact;
  try {
    const decision = await recta.evaluate(request);
    resultId = decision.result_id;
    if (decision.decision?.state !== "VERIFIED_POSITIVE" || typeof resultId !== "string") {
      console.log("[recta] the signed evaluation proved no saving now: using your bridge");
      await yourBridge(transfer);
      continue;
    }
    const authorized = await recta.authorizeFee(resultId, { request, dryRun: !execute });
    artifact = authorized.artifact;
    if (!execute) {
      // A dry run signs only the evaluation request: no fee permit, no transaction.
      const funds = authorized.fee.funds;
      console.log(`[recta] dry run only (no permit signed, no transaction sent)${funds ? `; fee funds on Base: ${JSON.stringify(funds, (_, v) => (typeof v === "bigint" ? String(v) : v))}` : ""}. Set RECTA_EXECUTE=1 to take the route`);
      await yourBridge(transfer);
      continue;
    }
  } catch (e) {
    console.log(`[recta] not taken (${e?.message ?? e}): using your bridge`);
    await yourBridge(transfer);
    continue;
  }
  // From here a transaction may leave the wallet: an error NEVER sends the money again through your bridge.
  let sent;
  try {
    sent = await recta.execute(resultId, artifact, request);
  } catch (e) {
    if (e instanceof RectaCheckError && !(e instanceof RectaSendUnknownError)) {
      console.log(`[recta] refused before sending (${e.message}): using your bridge`);
      await yourBridge(transfer);
      continue;
    }
    console.error(`[recta] STOP: a transaction may have been sent (${e?.message ?? e}). Look these up on chain before sending anything again: ${JSON.stringify(e?.sentTxHashes ?? [])}`);
    process.exit(1);
  }
  console.log(`[recta] sent: ${sent.originTxHash}`);
  try {
    const report = await recta.report(resultId, sent.originTxHash, sent.approvalTxHash);
    console.log(`[recta] reported to Recta: ${report.stage}`);
  } catch (e) {
    console.error(`[recta] the transfer was sent (${sent.originTxHash}, evaluation ${resultId}) but reporting it to Recta failed (${e?.message ?? e}); report it later, never send it again`);
    process.exit(1);
  }
}
