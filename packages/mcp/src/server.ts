import { assetKeyOf, preflightNormalizedOf, RECTA_ASSET_KEYS, RECTA_NETWORK_KEYS, RECTA_PROVIDER_KEYS } from "./names.js";
import { createRectaClient, modelSafeJson, rectaFetch, safeErrorText, RectaCheckError, RectaDebtError, RectaHttpError, RectaSendUnknownError, pins, type RectaChainReader, type RectaClient, type RectaSigner } from "@recta/client";

/**
 * A local MCP server (stdio, JSON-RPC 2.0) that runs Recta's flow with a key that stays on the agent's machine. It is
 * a thin layer over @recta/client: every check of the client runs before any signature, and sending transactions is
 * off unless the operator turns it on (`allowExecute`).
 */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const SERVER_INFO = { name: "recta-local", version: "0.1.20" } as const;
/** Sent on every request this package makes (its own and the client's), so Recta can count real use of it apart from
 *  other clients (no address, no key). */
export const MCP_USER_AGENT = `recta-mcp/${SERVER_INFO.version}`;

/** `fetch` with this package's User-Agent on every request, whatever headers the caller set. */
export function withRectaUserAgent(f: typeof fetch): typeof fetch {
  return (input, init) => {
    const headers: Record<string, string> = {};
    // Fable J-2: a Request's own headers (a signature among them) are kept; init's override them, as fetch does.
    if (typeof Request !== "undefined" && input instanceof Request) input.headers.forEach((value, key) => { headers[key] = value; });
    new Headers(init?.headers).forEach((value, key) => { headers[key] = value; });
    headers["user-agent"] = MCP_USER_AGENT;
    return f(input, { ...init, headers });
  };
}

export interface LocalServerOptions {
  readonly signer: RectaSigner;
  readonly chain: RectaChainReader;
  readonly limits: { readonly maxPermitUsdcAtomic: bigint; readonly maxNativeValueWei: bigint; readonly minOutputBps: number };
  /** Off by default: without it the server evaluates and previews, but never signs a fee permit or sends a transaction. */
  readonly allowExecute: boolean;
  /**
   * No key (ASTRA T5): the server lists and answers only the tools that sign nothing, `recta_fit` and
   * `recta_trial_evaluation`; `signer` then only names an address (RECTA_ADDRESS, or none) and must never be asked to sign.
   */
  readonly keyless?: boolean;
  /** Gas caps for a source chain when the tool call gives none: `[maxFeePerGasWei, maxPriorityFeePerGasWei]`. */
  readonly gasCapsFor: (network: string) => Promise<readonly [bigint, bigint]>;
  /** Who referred this agent (OD-REF-1): see `RectaClientOptions.referrer`. Usually set by the integration's author. */
  readonly referrer?: string;
  /**
   * The operator's limits on the transfer itself (RECTA_MAX_AMOUNT, RECTA_ALLOWED_RECIPIENTS): checked before a request
   * is signed and again before a route is executed, so an agent talked into a larger transfer, or into one to someone
   * else's address, is refused before anything is signed. Absent: no check (the toolkits, which never send a route).
   */
  readonly transfer?: TransferLimits;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

export interface TransferLimits {
  /** The most one transfer may move, in whole tokens of source_asset (a decimal string, e.g. "1000"). */
  readonly maxAmount: string;
  /** Addresses besides the wallet itself that may receive a transfer (lowercase 0x addresses). Empty: the wallet only. */
  readonly allowedRecipients: readonly string[];
}

/** A decimal amount of whole tokens as an integer of 10^-18 tokens, or undefined when it is not a plain decimal. */
export function decimalUnits(v: string): bigint | undefined {
  const m = /^(\d{1,30})(?:\.(\d{1,18}))?$/.exec(v);
  return m === null ? undefined : BigInt(m[1]!) * 10n ** 18n + BigInt((m[2] ?? "").padEnd(18, "0"));
}

/**
 * Refuses a transfer above the operator's amount cap, or to a recipient that is neither the wallet nor on the operator's
 * list. The wallet's own address is always allowed. An amount that is not a plain decimal is refused (it could not be
 * compared with the cap).
 */
export function checkTransfer(limits: TransferLimits, request: { readonly amount: string; readonly sender: string; readonly recipient: string }): void {
  const amount = decimalUnits(request.amount);
  if (amount === undefined) throw new RectaCheckError("amount", "amount must be a plain decimal number of whole tokens, e.g. 100 or 3.5");
  if (amount > decimalUnits(limits.maxAmount)!) throw new RectaCheckError("amount_limit", `amount ${request.amount} is above the operator's limit of ${limits.maxAmount} per transfer (RECTA_MAX_AMOUNT, or --max-amount in mm); nothing was signed`);
  const to = request.recipient.toLowerCase();
  if (to !== request.sender.toLowerCase() && !limits.allowedRecipients.includes(to)) {
    throw new RectaCheckError("recipient_not_allowed", `recipient ${request.recipient} is neither this wallet nor on the operator's list (RECTA_ALLOWED_RECIPIENTS, or --allowed-recipients in mm); nothing was signed`);
  }
}

type Json = Record<string, unknown>;
// BIT-OPS-207: closed lists, so a client offers them as choices; any other name Recta recognises is still read (names.ts).
const ROUTE = {
  source_network: { type: "string", enum: RECTA_NETWORK_KEYS, description: "Source network. Other names are read too (\"Ethereum Mainnet\", \"BSC\", a chain ID)." },
  source_asset: { type: "string", enum: RECTA_ASSET_KEYS, description: "Asset moved (on BNB Chain USDC and USDT are the Binance-Peg keys; on Optimism, USDT_OP_BRIDGED is the older OP-bridged USDT, not USDT0)." },
  destination_network: { type: "string", enum: RECTA_NETWORK_KEYS },
  destination_asset: { type: "string", enum: RECTA_ASSET_KEYS, description: "Defaults to the same token on the destination network." },
} as const;

const EVALUATE_INPUT = {
  type: "object",
  properties: {
    ...ROUTE,
    amount: { type: "string", description: "How much of source_asset to send, in whole tokens (not cents, not wei): \"100\" with USDC means 100 USDC. Minimum 3.5 for stablecoins (about 3.5 USD). Recta sets no maximum; this server refuses more than the operator's limit (RECTA_MAX_AMOUNT, default 1000)." },
    baseline_provider: { type: "string", enum: RECTA_PROVIDER_KEYS, description: "The route you would use without Recta, one of the corridor's declarable_baselines in recta_fit (GET /v1/golden-corridor/fit): across, stargate_v2, usdt0, usdg_oft, debridge_dln or lifi (LI.FI: declarable where recta_fit lists lifi in declarable_baselines, never with latency_class SECONDS or MINUTES; Recta reads LI.FI's own transaction, fee included). The saving is measured against it. Relay is compared but cannot be declared, and CCTP needs a destination execution authority this tool does not send." },
    recipient: { type: "string", description: "Destination address; defaults to the local wallet. Any other address must be on the operator's list (RECTA_ALLOWED_RECIPIENTS), or the evaluation is refused before anything is signed." },
    guarantee_class: { type: "string", enum: ["COMMITTED_ENFORCED", "ANY"], description: "Default ANY." },
    latency_class: { type: "string", enum: ["SECONDS", "MINUTES", "FINALITY_BOUND", "ANY"], description: "Default ANY." },
  },
  required: ["source_network", "source_asset", "destination_network", "amount", "baseline_provider"],
  additionalProperties: false,
} as const;

/** The trial's arguments: the evaluation's, plus the sender, which a keyless server cannot take from a key. */
const TRIAL_INPUT = {
  ...EVALUATE_INPUT,
  properties: {
    ...EVALUATE_INPUT.properties,
    sender: { type: "string", description: "Only when the server runs without a key: the EVM address the transfer would leave from (0x + 40 hex), else RECTA_ADDRESS. With a key it is ignored: the sender is the local wallet." },
  },
} as const;

/**
 * The preflight's arguments (api.recta.build/v1/preflight, BIT-OPS-171/186): the corridor and the amount; the route the
 * agent would use, the sender and the recipient are optional (Recta compares against LI.FI, or Across where LI.FI does
 * not apply, and fills a stand-in address when none is given).
 */
const PREFLIGHT_INPUT = {
  type: "object",
  properties: {
    ...ROUTE,
    amount: { type: "string", description: "How much of source_asset to send, in whole tokens: \"1000\" with USDC means 1,000 USDC (\"1,000\", \"1k\" and \"1000 USDC\" are read too)." },
    baseline_provider: { type: "string", enum: RECTA_PROVIDER_KEYS, description: "Optional: the route you would use without Recta. Absent: lifi (LI.FI's own quote), or across where LI.FI does not apply." },
    sender: { type: "string", description: "Optional: the EVM address the transfer would leave from, for the most exact figure. With a key it is ignored: the sender is the local wallet." },
    recipient: { type: "string", description: "Optional: the receiving address." },
  },
  required: ["source_network", "destination_network", "amount"],
  additionalProperties: false,
} as const;

export const TOOLS = [
  {
    name: "recta_preflight",
    description: "Call before any cross-chain USDC/USDT transfer (free, no signature, no key, stores nothing). Give the corridor and the amount, and optionally the route you would use (baseline_provider). Returns your route's estimated total cost in USDC and its arrival time; and, when Recta proves a cheaper route, the saving (a proven lower bound), Recta's 5 % fee, that route's total cost and arrival, and execute_via_recta: the body to sign to get the route. Example: base -> arbitrum, 1000 USDC, against lifi. 20 a day per IP address.",
    inputSchema: PREFLIGHT_INPUT,
  },
  {
    name: "recta_fit",
    description: "Free and unsigned: does Recta cover this corridor, and which contracts would a route call? Call it before recta_evaluate.",
    inputSchema: { type: "object", properties: ROUTE, required: ["source_network", "source_asset", "destination_network"], additionalProperties: false },
  },
  {
    name: "recta_evaluate",
    description: "Before a cross-chain stablecoin transfer: ask Recta, signed with the local key, whether a cheaper route than the one you would use (baseline_provider) can be proven at the same chain state. Free; returns a result_id. If there is no saving, keep your own route: nothing is owed.",
    inputSchema: EVALUATE_INPUT,
  },
  {
    name: "recta_trial_evaluation",
    description: "Free, unsigned and stored nowhere: the same question as recta_evaluate with the same arguments, answered only with whether a cheaper provable route exists, the saving (lower bound, USDC) and Recta's 5 % of it. Names no route and returns no result_id; 3 a day per IP address. Use it to see whether Recta is worth a signature. Works without a key (give sender, or set RECTA_ADDRESS).",
    inputSchema: TRIAL_INPUT,
  },
  {
    name: "recta_preview",
    description: "For a result_id with a saving: shows the fee ceiling Recta asks you to authorize and, when no permit is needed, the transactions after this server's local checks. Signs nothing, sends nothing.",
    inputSchema: { type: "object", properties: { result_id: { type: "string" } }, required: ["result_id"], additionalProperties: false },
  },
  {
    name: "recta_execute",
    description: "For a result_id with a saving: signs the fee permit (never above the operator's cap), sends the committed transactions from the local wallet after the local checks, and reports them to Recta. Recta charges exactly 5 % of the saving it verifies on chain. Only available when the operator enabled execution.",
    inputSchema: { type: "object", properties: { result_id: { type: "string" } }, required: ["result_id"], additionalProperties: false },
  },
  {
    name: "recta_report",
    description: "Reports an executed route again (for example after a PENDING answer). Returns ACCRUED, PENDING or REFUSED.",
    inputSchema: { type: "object", properties: { result_id: { type: "string" }, origin_tx_hash: { type: "string" }, approval_tx_hash: { type: "string" } }, required: ["result_id", "origin_tx_hash"], additionalProperties: false },
  },
  {
    name: "recta_fee_funds",
    description: "Free, signs nothing: whether the local wallet can pay a Recta fee. Shows its USDC balance on Base and its USDC allowance to Permit2, against amount_usdc (default: the operator's fee cap). A fee permit is only signed, and a route only sent, when both cover the permit (if the transfer itself starts from USDC on Base, the balance must cover the transfer plus the fee), so a route never executes with a fee Recta cannot collect.",
    inputSchema: { type: "object", properties: { amount_usdc: { type: "string", description: "USDC to check against, e.g. \"0.5\" (the fee ceiling recta_preview shows); default the operator's fee cap." } }, additionalProperties: false },
  },
  {
    name: "recta_approve_fee",
    description: "Sends one bounded approval on Base, USDC.approve(Permit2, amount), so Recta's fee permits can be collected. amount_usdc defaults to the operator's fee cap and may not exceed it; never an unlimited approval. Only available when the operator enabled execution.",
    inputSchema: { type: "object", properties: { amount_usdc: { type: "string", description: "USDC, e.g. \"1\" or \"0.5\"; at most the operator's fee cap (RECTA_MAX_FEE_USDC)." } }, additionalProperties: false },
  },
  {
    name: "recta_pay_debt",
    description: "When recta_evaluate answered DEBT: signs the debt permit Recta offered (after the same checks as a fee permit, never above the operator's cap) so evaluations can continue. Only available when the operator enabled execution.",
    inputSchema: { type: "object", properties: { debt_offer: { type: "object", description: "The debt_offer object exactly as recta_evaluate returned it." } }, required: ["debt_offer"], additionalProperties: false },
  },
  {
    name: "recta_ledger",
    description: "The local wallet's Recta fees and whether each was collected.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
] as const;

/** The unsigned trial (api.recta.build, BIT-OPS-079). */
export const TRIAL_EVALUATION_PATH = "/v1/golden-corridor/trial-evaluation";
/** The free preflight (api.recta.build, BIT-OPS-171): cost, arrival and proven saving of a transfer, unsigned. */
export const PREFLIGHT_PATH = "/v1/preflight";
const EXECUTING_TOOLS: ReadonlySet<string> = new Set(["recta_execute", "recta_pay_debt", "recta_approve_fee"]);
/** The tools a server without a key offers: they sign nothing. */
export const KEYLESS_TOOLS: ReadonlySet<string> = new Set(["recta_preflight", "recta_fit", "recta_trial_evaluation"]);
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const USDC_AMOUNT = /^\d+(\.\d{1,6})?$/;
/** Gas limit of USDC.approve on Base (≈ 56 000 when the allowance goes from zero), with margin. */
const APPROVE_GAS = 80_000n;
/** The trial reads the chains before it answers, like a preflight (AgentKit's provider allows it 20 s). */
const TRIAL_TIMEOUT_MS = 20_000;

/** Recta's JSON answer; an answer that is not JSON is reported by status only (SYNC-001 C3: its text, which may not be
 *  Recta's own — a proxy page, say — never reaches the model). */
function jsonAnswerOf(r: { readonly status: number; readonly text: string }): unknown {
  try { return JSON.parse(r.text) as unknown; } catch { return { status: r.status, error: "NOT_JSON", message: `Recta answered HTTP ${r.status} without JSON; the text is not shown.` }; }
}

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x))) as unknown;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const str = (args: Json, k: string): string => {
  const v = args[k];
  if (typeof v !== "string" || v.length === 0 || v.length > 200) throw new RectaCheckError("input", `${k} must be a non-empty string`);
  return v;
};
const opt = (args: Json, k: string): string | undefined => (args[k] === undefined ? undefined : str(args, k));

/** The largest body of Recta's kept inside a tool answer that also carries local facts (hashes), in JSON characters. */
export const RECTA_BODY_IN_ANSWER_MAX_CHARS = 16 * 1024;

function boundedBody(body: unknown): unknown {
  // Measured as the model would get it (indented, cleaned); anything the layer refuses, or a body too deep to measure,
  // is left out so the hashes still arrive (Fable S1).
  const shown = modelSafeJson(body ?? null);
  const refused = shown.length < 1024 && shown.includes('"OUTPUT_TOO_LARGE"');
  return !refused && shown.length <= RECTA_BODY_IN_ANSWER_MAX_CHARS ? body : { omitted: true, characters: shown.length, note: "Recta's answer was too large or too deep to show here; the hashes above are what matters." };
}

export function createLocalServer(options: LocalServerOptions) {
  const client: RectaClient = createRectaClient({
    signer: options.signer,
    chain: options.chain,
    limits: options.limits,
    ...(options.referrer === undefined ? {} : { referrer: options.referrer }),
    fetch: withRectaUserAgent(options.fetch ?? fetch),
    ...(options.now === undefined ? {} : { now: options.now }),
  });
  const doFetch = withRectaUserAgent(options.fetch ?? fetch);
  /** The request behind each result_id this server evaluated: execute and preview check the artifact against it. */
  const requests = new Map<string, Json & { source_network: string; source_asset: string; destination_network: string; destination_asset: string; amount: string; sender: string; recipient: string }>();

  const requestOf = (args: Json) => {
    const id = str(args, "result_id");
    const request = requests.get(id);
    if (request === undefined) throw new RectaCheckError("result_id", "unknown result_id: evaluate with this server first");
    return { id, request };
  };

  /** The evaluation request for the local wallet, as recta_evaluate signs it and recta_trial_evaluation sends it unsigned. */
  async function evaluationRequestOf(args: Json, trial = false) {
    // Only a server without a key takes the trial's sender; with a key the sender is always the wallet (Fable L-1 on #13).
    const given = trial && options.keyless === true ? opt(args, "sender") : undefined;
    if (given !== undefined && !ADDRESS.test(given)) throw new RectaCheckError("input", "sender must be an EVM address, 0x + 40 hex characters");
    const sender = given ?? options.signer.address;
    if (sender.toLowerCase() === ZERO_ADDRESS) throw new RectaCheckError("sender", "no sender: pass sender, or set RECTA_ADDRESS (a public address, never a key)");
    // The operator's transfer limits, before any read, signature or request (a trial signs and moves nothing).
    if (!trial && options.transfer !== undefined) checkTransfer(options.transfer, { amount: str(args, "amount"), sender, recipient: opt(args, "recipient") ?? sender });
    const source = str(args, "source_network");
    const [maxFee, priority] = await options.gasCapsFor(source);
    return {
      schema: "RECTA_COMMERCIAL_ECONOMIC_REQUEST_V1",
      source_network: source,
      source_asset: str(args, "source_asset"),
      destination_network: str(args, "destination_network"),
      destination_asset: opt(args, "destination_asset") ?? sameAssetOn(args),
      amount: str(args, "amount"),
      // The client executes only the source side: no destination transaction is ever committed to.
      constraints: { guarantee_class: opt(args, "guarantee_class") ?? "ANY", latency_class: opt(args, "latency_class") ?? "ANY", destination_execution: "NONE" },
      sender,
      recipient: opt(args, "recipient") ?? sender,
      baseline_provider: str(args, "baseline_provider"),
      execution_authority: { headroom: "0.2", source_max_fee_per_gas_wei: maxFee.toString(), source_max_priority_fee_per_gas_wei: priority.toString() },
    };
  }

  async function call(name: string, given: Json): Promise<unknown> {
    // BIT-OPS-207: names, amount and classes read as Recta reads them («Base Mainnet», «usdc», «LI.FI»), before
    // any check, signature or request, so the request signed and the one checked later are the same.
    const args = preflightNormalizedOf(given).body as Json;
    if (options.keyless === true && !KEYLESS_TOOLS.has(name)) throw new RectaCheckError("no_key", `${name} needs the wallet's key: set RECTA_PRIVATE_KEY (a dedicated wallet); without it only recta_preflight, recta_fit and recta_trial_evaluation run`);
    switch (name) {
      case "recta_fit": {
        const q = new URLSearchParams({ source_network: str(args, "source_network"), source_asset: str(args, "source_asset"), destination_network: str(args, "destination_network"), destination_asset: opt(args, "destination_asset") ?? sameAssetOn(args) });
        const r = await rectaFetch(doFetch, `${pins.RECTA_ORIGIN}/v1/golden-corridor/fit?${q.toString()}`, { method: "GET", headers: { accept: "application/json" } }, "read");
        return jsonAnswerOf(r);
      }
      case "recta_evaluate": {
        const request = await evaluationRequestOf(args);
        const decision = (await client.evaluate(request)) as Json;
        const id = decision["result_id"];
        if (typeof id === "string") requests.set(id, request);
        return decision;
      }
      case "recta_preflight": {
        // BIT-OPS-208: whatever was given goes to the preflight, which fills what it can (a token, the same token on
        // arrival) and names exactly what is still missing, with an example built from these values.
        const body: Record<string, string> = {};
        for (const k of ["source_network", "source_asset", "destination_network", "amount", "destination_asset", "baseline_provider", "recipient"] as const) {
          const v = opt(args, k);
          if (v !== undefined) body[k] = v;
        }
        // The wallet's own address with a key; without one, the call's sender or RECTA_ADDRESS; else Recta's stand-in.
        const given = options.keyless === true ? opt(args, "sender") : undefined;
        if (given !== undefined && !ADDRESS.test(given)) throw new RectaCheckError("input", "sender must be an EVM address, 0x + 40 hex characters");
        const sender = given ?? options.signer.address;
        if (sender.toLowerCase() !== ZERO_ADDRESS) body["sender"] = sender;
        // SYNC-001 phase 1: the client's transport (time and size limits, no redirect followed).
        const r = await rectaFetch(doFetch, `${pins.RECTA_ORIGIN}${PREFLIGHT_PATH}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(body) }, "preflight");
        return jsonAnswerOf(r);
      }
      case "recta_trial_evaluation": {
        const r = await rectaFetch(doFetch, `${pins.RECTA_ORIGIN}${TRIAL_EVALUATION_PATH}`, { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(await evaluationRequestOf(args, true)) }, "preflight", TRIAL_TIMEOUT_MS);
        return jsonAnswerOf(r);
      }
      case "recta_preview": {
        const { id, request } = requestOf(args);
        const fee = await client.authorizeFee(id, { dryRun: true, request });
        if (fee.fee.kind === "DRY_RUN") {
          const funds = fee.fee.funds;
          return {
            fee_permit_required: true,
            fee_ceiling_usdc_atomic: fee.fee.amountUsdcAtomic.toString(),
            within_operator_cap: true,
            fee_funds: funds === null ? { checked: false, error: fee.fee.fundsError } : json(funds),
            note: `recta_execute signs this ceiling; Recta then charges exactly 5 % of the saving it verifies, never more than the ceiling. The transactions are shown only after the permit is signed.${funds !== null && !funds.ready ? ` Not ready to pay: ${funds.missing.join(" and ")} short on Base; recta_execute will refuse before signing (see recta_fee_funds / recta_approve_fee).` : ""}`,
          };
        }
        return { fee_permit_required: false, transactions: (await client.check(id, fee.artifact, request)).transactions };
      }
      case "recta_execute": {
        if (!options.allowExecute) throw new RectaCheckError("execution_disabled", "the operator has not enabled execution (RECTA_ALLOW_EXECUTE=yes)");
        const { id, request } = requestOf(args);
        if (options.transfer !== undefined) checkTransfer(options.transfer, request);
        const { fee, artifact } = await client.authorizeFee(id, { request });
        const sent = await client.execute(id, artifact, request);
        // SYNC-001 (Fable H1): after the send, a failed report is SEND_UNKNOWN with the hashes and transfer_sent YES,
        // and a second recta_execute of this result_id is refused (already_executed), so nothing is ever sent twice.
        const report = await client.reportSent(id, sent);
        // Fable R1: funds have moved, so the local fields (hashes) must always reach the agent: Recta's own body is
        // shown only while it is small, never at the cost of the whole answer.
        return { fee: fee.kind, ...sent, report: report.stage, recta: boundedBody(report.body) };
      }
      case "recta_report": {
        const id = str(args, "result_id");
        const origin = str(args, "origin_tx_hash");
        const approval = opt(args, "approval_tx_hash");
        if (!HEX32.test(origin) || (approval !== undefined && !HEX32.test(approval))) throw new RectaCheckError("input", "transaction hashes must be 0x + 64 hex characters");
        const r = await client.report(id, origin as `0x${string}`, approval as `0x${string}` | undefined);
        return { report: r.stage, recta: r.body };
      }
      case "recta_fee_funds": {
        const raw = opt(args, "amount_usdc");
        if (raw === undefined) return json(await client.feeFunds());
        if (!USDC_AMOUNT.test(raw)) throw new RectaCheckError("input", "amount_usdc must be a decimal USDC amount, e.g. 1 or 0.5");
        const [whole, frac = ""] = raw.split(".");
        return json(await client.feeFunds(BigInt(whole!) * 1_000_000n + BigInt(frac.padEnd(6, "0"))));
      }
      case "recta_approve_fee": {
        if (!options.allowExecute) throw new RectaCheckError("execution_disabled", "the operator has not enabled execution (RECTA_ALLOW_EXECUTE=yes)");
        const raw = opt(args, "amount_usdc");
        if (raw !== undefined && !USDC_AMOUNT.test(raw)) throw new RectaCheckError("input", "amount_usdc must be a decimal USDC amount, e.g. 1 or 0.5");
        const [whole, frac = ""] = (raw ?? "").split(".");
        const approval = client.feeApproval(raw === undefined ? undefined : BigInt(whole!) * 1_000_000n + BigInt(frac.padEnd(6, "0")));
        const [maxFeePerGas, maxPriorityFeePerGas] = await options.gasCapsFor("base");
        // Fable M-B on #23 (owner rule 2026-11-11): a send without a hash, or a wait that fails, is UNKNOWN with the hash.
        let hash: `0x${string}`;
        try {
          hash = await options.signer.sendTransaction({ chainId: approval.chainId, to: approval.to, data: approval.data, value: 0n, gas: APPROVE_GAS, maxFeePerGas, maxPriorityFeePerGas });
        } catch (e) {
          if (e instanceof RectaCheckError) throw e;
          throw new RectaSendUnknownError(`sending the Permit2 approval failed without a hash (${safeErrorText(e).slice(0, 200)}): it may have been broadcast, so look the account's latest transactions on Base up before approving again`, undefined, []);
        }
        let mined: boolean;
        try {
          mined = await options.chain.waitForSuccess(approval.chainId, hash);
        } catch (e) {
          throw new RectaSendUnknownError(`the Permit2 approval ${hash} was sent, then waiting for its receipt failed (${safeErrorText(e).slice(0, 200)}): look it up on chain before approving again`, undefined, [{ role: "APPROVAL", chainId: approval.chainId, hash }]);
        }
        if (!mined) throw new RectaCheckError("transaction_failed", `approval ${hash} reverted`);
        return { approved_usdc_atomic: approval.amountUsdcAtomic.toString(), tx_hash: hash, fee_funds: json(await client.feeFunds()) };
      }
      case "recta_pay_debt": {
        if (!options.allowExecute) throw new RectaCheckError("execution_disabled", "the operator has not enabled execution (RECTA_ALLOW_EXECUTE=yes)");
        return await client.payDebt(args["debt_offer"]);
      }
      case "recta_ledger":
        return await client.ledger();
      default:
        throw new RectaCheckError("tool", `unknown tool ${name}`);
    }
  }

  // SYNC-001 C3: every answer and error reaches the model through the client's model-safe layer (invisible characters
  // removed, strings bounded; hex data untouched). AgentKit, GOAT, elizaOS and MetaMask read this same text.
  const text = (v: unknown) => [{ type: "text", text: modelSafeJson(v) }];
  /** An answer the model-safe layer replaced by OUTPUT_TOO_LARGE is an error, never a silent success (Fable R1). */
  const tooLarge = (c: readonly { readonly text: string }[]): boolean => c[0] !== undefined && c[0].text.length < 1024 && c[0].text.includes('"OUTPUT_TOO_LARGE"');

  /** One JSON-RPC message in, at most one out (notifications get none). */
  async function handle(message: unknown): Promise<Json | undefined> {
    if (typeof message !== "object" || message === null || (message as Json)["jsonrpc"] !== "2.0") return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
    const m = message as Json;
    const id = m["id"];
    if (id === undefined) return undefined;
    const params = (typeof m["params"] === "object" && m["params"] !== null ? m["params"] : {}) as Json;
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    switch (m["method"]) {
      case "initialize": {
        const requested = params["protocolVersion"];
        const protocolVersion = typeof requested === "string" && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0];
        return ok({ protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions: options.keyless === true
          ? "Running without a key. Start with recta_preflight before any cross-chain USDC/USDT transfer: one free call gives your route's total cost and arrival, and whether Recta proves a cheaper route. recta_fit says whether Recta covers a corridor. To get the route, the operator sets RECTA_PRIVATE_KEY of a dedicated wallet."
          : `Before a cross-chain stablecoin transfer, start with recta_preflight (free, one call: cost, arrival, proven saving). When it finds a saving, call recta_evaluate with the route you would use anyway (baseline_provider) to get Recta's route. Use it only when it proves a saving; otherwise keep yours and nothing is owed.${options.signer.smartAccountChainId === undefined ? "" : " This wallet is a smart account on Base: Recta serves its transfers from Base (source_network base) only."}` });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: TOOLS.filter((t) => (options.keyless === true ? KEYLESS_TOOLS.has(t.name) : options.allowExecute || !EXECUTING_TOOLS.has(t.name))) });
      case "tools/call": {
        const name = params["name"];
        const args = (typeof params["arguments"] === "object" && params["arguments"] !== null ? params["arguments"] : {}) as Json;
        if (typeof name !== "string") return { jsonrpc: "2.0", id, error: { code: -32602, message: "tools/call needs a tool name" } };
        try {
          const content = text(await call(name, args));
          return ok({ content, isError: tooLarge(content) });
        } catch (e) {
          const body = e instanceof RectaDebtError ? { error: "DEBT", debt_offer: e.offer } : e instanceof RectaHttpError ? { error: "HTTP", status: e.status, reason_code: e.reasonCode, body: e.body } : e instanceof RectaSendUnknownError ? { error: "SEND_UNKNOWN", check: e.check, message: e.message, ...(e.resultId === undefined ? {} : { result_id: e.resultId }), sent_tx_hashes: e.sentTxHashes, transfer_sent: e.transferSent } : e instanceof RectaCheckError ? { error: "CHECK_FAILED", check: e.check, message: e.message } : { error: "FAILED", message: safeErrorText(e) };
          return ok({ content: text(body), isError: true });
        }
      }
      default:
        return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } };
    }
  }

  return { handle, call };
}

/** BIT-OPS-207: the source asset on the destination network, under the key it is served there (USDC toward BNB Chain is
 *  USDC_BINANCE_PEG). */
function sameAssetOn(args: Record<string, unknown>): string {
  const source = args["source_asset"];
  if (typeof source !== "string") throw new RectaCheckError("input", "source_asset is required");
  return assetKeyOf(source, typeof args["destination_network"] === "string" ? args["destination_network"] : undefined) ?? source;
}
