// Recta preflight bot: an open template for an agent or treasury bot that moves USDC/USDT between chains.
// Before each planned transfer it asks Recta Preflight (free, no key, no wallet) whether a cheaper route is proven.
// No saving: it calls YOUR bridge, unchanged. Saving: with RECTA_EXECUTE=1 it takes Recta's route from its own wallet
// (dry run otherwise); without a key it only reports. Recta never holds keys or funds.
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum, base, mainnet, optimism, polygon } from "viem/chains";
import { createRectaClient, preflight, viemChainReader, viemSigner } from "@recta/client";

// The transfers your bot plans (whole tokens). Replace with your own schedule or rebalancing rule.
const PLANNED = JSON.parse(process.env.TRANSFERS ?? '[{"source_network":"base","destination_network":"arbitrum","amount":"1000"}]');

// Your current bridge, called when Recta proves no saving. Replace this stub with the call you already make.
async function yourBridge(transfer) {
  console.log(`[your bridge] ${transfer.amount} ${transfer.source_network} → ${transfer.destination_network}`);
}

const key = process.env.PRIVATE_KEY;
const execute = process.env.RECTA_EXECUTE === "1";
const account = key ? privateKeyToAccount(key) : undefined;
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
  console.log(`[preflight] ${transfer.amount} ${transfer.source_network} → ${transfer.destination_network}: ${answer.outcome ?? answer.http_status}${answer.saving_usdc ? `, saving ${answer.saving_usdc} USDC` : ""}`);
  const body = answer.execute_via_recta?.body_to_sign;
  if (answer.outcome !== "SAVING_FOUND" || !body || !recta) {
    await yourBridge(transfer); // no proven saving (or no key): the bot does what it always did
    continue;
  }
  try {
    const result = await recta.run({ ...body, sender: account.address }, { dryRun: !execute });
    console.log(execute ? `[recta] executed: ${JSON.stringify(result.report ?? result, (_, v) => (typeof v === "bigint" ? String(v) : v))}` : "[recta] dry run only: set RECTA_EXECUTE=1 to take the route");
    if (!execute) await yourBridge(transfer);
  } catch (e) {
    console.log(`[recta] not taken (${e?.message ?? e}): using your bridge`); // a refused check never blocks the transfer
    await yourBridge(transfer);
  }
}
