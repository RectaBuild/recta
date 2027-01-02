import { keccak256, type Hex } from "viem";
import { preflightNormalizedOf } from "./names.js";
import { checkExecutionArtifact, type CheckedArtifact, type EvaluationRequestView } from "./artifact.js";
import { FEE_CHAIN_ID, ISSUED_AT_HEADER, PATHS, RECTA_ORIGIN, SIGNATURE_HEADER, SIGNED_REQUEST_PREFIX, SIGNER_CHAIN_HEADER, SIGNER_HEADER, SMART_ACCOUNT_SIGNED_REQUEST_PREFIX, USER_AGENT } from "./constants.js";
import { RectaCheckError, RectaDebtError, RectaHttpError, RectaSendUnknownError } from "./errors.js";
import { checkFeePermit } from "./fee.js";
import { assertFeeReady, feeReadiness, permit2ApprovalTransaction, routeReserveOf, safeErrorText, type FeeReadiness, type Permit2Approval } from "./funds.js";
import { parseWalletPolicy } from "./policy.js";
import { rectaFetch, type RequestKind } from "./transport.js";
import type { RectaChainReader, RectaSigner, RectaTypedData } from "./signer.js";

export interface RectaClientOptions {
  readonly signer: RectaSigner;
  readonly chain: RectaChainReader;
  readonly limits: {
    /** The most one fee permit may authorize, in USDC atomic units (6 decimals): e.g. 5_000_000n for 5 USDC. */
    readonly maxPermitUsdcAtomic: bigint;
    /** The most native value (wei) one route transaction may attach (LayerZero messaging fees). */
    readonly maxNativeValueWei: bigint;
    /** The least the recipient must be guaranteed, in basis points of the amount sent (e.g. 9950 = 99.5 %). */
    readonly minOutputBps: number;
  };
  /**
   * Who referred this agent to Recta (OD-REF-1): an EVM address, usually the author of the plugin, framework or template
   * that ships this client. Sent as `?referrer=` on the signed evaluation and fee-authorization requests, so it is part
   * of what the agent's own key signs. Recta fixes it once, at the agent's first signed evaluation, and never changes it;
   * the agent still pays exactly 5 % of its verified saving (the referrer's share comes out of Recta's 5 %). Ignored
   * when it is the signer's own address (nobody can refer itself).
   */
  readonly referrer?: string;
  /** Defaults to the global fetch. */
  readonly fetch?: typeof fetch;
  /** Milliseconds since the epoch; defaults to Date.now. */
  readonly now?: () => number;
}

/** The text a sender signs for one request (EIP-191), exactly as Recta's server rebuilds it. */
export function signedRequestMessage(f: { readonly method: string; readonly path: string; readonly idempotencyKey: string; readonly bodyKeccak256: string; readonly issuedAt: number }): string {
  return [
    SIGNED_REQUEST_PREFIX,
    `method: ${f.method.toUpperCase()}`,
    `path: ${f.path}`,
    `idempotency-key: ${f.idempotencyKey}`,
    `body-keccak256: ${f.bodyKeccak256.toLowerCase()}`,
    `issued-at: ${f.issuedAt}`,
  ].join("\n");
}

/** The text a smart account signs for one request (v2: it also names the signer and the chain), exactly as Recta's server
 *  rebuilds it. The signer and chain stop a request signed for one account from passing for a sibling of the same owner. */
export function smartAccountSignedRequestMessage(f: Parameters<typeof signedRequestMessage>[0] & { readonly signer: string; readonly chainId: number }): string {
  return [
    SMART_ACCOUNT_SIGNED_REQUEST_PREFIX,
    `signer: ${f.signer.toLowerCase()}`,
    `chain-id: ${f.chainId}`,
    `method: ${f.method.toUpperCase()}`,
    `path: ${f.path}`,
    `idempotency-key: ${f.idempotencyKey}`,
    `body-keccak256: ${f.bodyKeccak256.toLowerCase()}`,
    `issued-at: ${f.issuedAt}`,
  ].join("\n");
}

/** ERC-6492's magic suffix: a signature from an account that is not deployed yet. */
const ERC6492_SUFFIX = "6492649264926492649264926492649264926492649264926492649264926492";

/** A permit signature Recta can collect: never an ERC-6492 wrapper, which Permit2 cannot use (Fable B-4 on recta #15). */
function permitSignature(signature: Hex): Hex {
  if (signature.toLowerCase().endsWith(ERC6492_SUFFIX)) throw new RectaCheckError("account_not_deployed", "the signer returned an ERC-6492 signature (an account not deployed yet): Permit2 cannot use it, so it was not sent");
  return signature;
}

/** The limits a request to `path` runs under (transport.ts): evaluations and their artifacts are the large answers. */
export function requestKindOf(method: "GET" | "POST", path: string): RequestKind {
  const bare = path.split("?")[0]!;
  if (bare === PATHS.walletPolicy) return "policy";
  if (method === "GET" && bare.startsWith(PATHS.accruals)) return "ledger";
  // A new evaluation (POST to the collection), any read under it (its execution artifact) and the fee authorization
  // (its answer carries the artifact, Fable H13) carry transactions.
  if ((method === "POST" && bare === PATHS.evaluations) || (method === "GET" && bare.startsWith(`${PATHS.evaluations}/`)) || (method === "POST" && bare.startsWith(`${PATHS.evaluations}/`) && bare.endsWith("/fee-authorization"))) return "evaluation";
  return method === "POST" ? "write" : "read";
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

const RESULT_ID = /^[A-Za-z0-9_-]+$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The `?referrer=` suffix for a configured referrer: lower-cased, empty when none or when it is the payer itself. */
export function referrerQuery(referrer: string | undefined, payer: string): string {
  if (referrer === undefined) return "";
  if (!ADDRESS.test(referrer)) throw new RectaCheckError("referrer", "the referrer must be a 0x-prefixed 20-byte EVM address");
  const r = referrer.toLowerCase();
  return r === payer.toLowerCase() ? "" : `?referrer=${r}`;
}
const field = (v: unknown, k: string): unknown => (typeof v === "object" && v !== null ? (v as Record<string, unknown>)[k] : undefined);
const resultIdOf = (v: string): string => {
  if (!RESULT_ID.test(v)) throw new RectaCheckError("result_id", "not a Recta result id");
  return v;
};

export type FeeOutcome =
  | { readonly kind: "NOT_REQUIRED" }
  | { readonly kind: "ALREADY_AUTHORIZED" }
  | { readonly kind: "AUTHORIZED"; readonly amountUsdcAtomic: bigint; readonly signature: Hex }
  | { readonly kind: "DRY_RUN"; readonly amountUsdcAtomic: bigint; readonly typedData: RectaTypedData; readonly funds: FeeReadiness | null; readonly fundsError?: string };

type SentTransaction = { readonly role: "APPROVAL" | "EXECUTION"; readonly chainId: number; readonly hash: Hex };

/** A send whose outcome is not known (owner rule 2026-11-11): every hash already sent and the result_id, and the
 *  instruction to look them up (and the account's nonce) before anything is sent again. */
function unknownSend(resultId: string, sent: readonly SentTransaction[], what: string, transferSent: "NO" | "UNKNOWN"): RectaSendUnknownError {
  const hashes = sent.length === 0 ? "No transaction hash came back" : `${sent.map((s) => `${s.role} ${s.hash}`).join(", ")} sent`;
  // Fable A-1 on #23: whether the transfer was attempted is said by the caller, never deduced from the hashes (a
  // transfer whose send failed has no hash and may still have been broadcast).
  const may = transferSent === "NO" ? "the transfer was not sent, but the approval's outcome is not known" : "the transfer may have moved funds";
  return new RectaSendUnknownError(`${hashes} for ${resultId}, then ${what}: ${may}, so look ${sent.length === 0 ? "the account's latest transactions (its nonce)" : "these hashes"} up on chain (and report the EXECUTION if it succeeded) before sending anything again`, resultId, sent.map((s) => ({ ...s })), transferSent);
}

/**
 * Recta's flow for an agent that holds its own EOA or smart account (on Base): evaluate → authorizeFee → execute → report. Every step can be
 * called alone. Nothing is signed or sent before this package's own checks pass (see `checkFeePermit` and
 * `checkExecutionArtifact`); they cannot be turned off.
 */
export function createRectaClient(options: RectaClientOptions) {
  const { signer, chain, limits } = options;
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const nowUnix = (): bigint => BigInt(Math.floor(now() / 1000));
  const payer = signer.address.toLowerCase();
  const referral = referrerQuery(options.referrer, payer);
  const smart = signer.smartAccountChainId !== undefined;
  if (smart && (signer.smartAccountChainId !== FEE_CHAIN_ID || typeof signer.isDeployed !== "function")) {
    throw new RectaCheckError("smart_account", `a smart account signer must name Base (${FEE_CHAIN_ID}) and say whether it is deployed (smartAccountSigner does)`);
  }
  /** A fee or debt permit from a smart account: Permit2 asks the deployed account (ERC-1271) and cannot deploy it, so
   *  Recta refuses an ERC-6492 permit. Nothing is signed until the account's code is on Base. */
  async function assertPermitSignable(): Promise<void> {
    if (!smart) return;
    let deployed: boolean;
    try { deployed = await signer.isDeployed!(); } catch (e) { throw new RectaCheckError("account_not_deployed", `could not read whether the smart account is deployed on Base: ${safeErrorText(e)}`); }
    if (!deployed) throw new RectaCheckError("account_not_deployed", "the smart account is not deployed on Base yet, and a fee permit needs it deployed: its first user operation deploys it (e.g. the bounded Permit2 approval, feeApproval)");
  }
  if (typeof (chain as Partial<RectaChainReader>).readFeeFunds !== "function") {
    // Since 0.1.4 (ASTRA T2) a reader must read the fee funds on Base; an older custom reader fails here, clearly.
    throw new RectaCheckError("chain_reader", "the chain reader has no readFeeFunds(owner): since @recta/client 0.1.4 it must read the payer's USDC balance and Permit2 allowance on Base (viemChainReader does)");
  }
  /** The fee permit amount of each decision this client saw authorized: execute() checks the funds against it again
   *  right before the first transaction (Fable B-1/M-1 on recta #12). */
  const feeAmounts = new Map<string, bigint>();
  /** SYNC-001 (Fable H1): every decision this client started to send, with every hash sent so far. A second execute()
   *  of the same decision is refused, so a retry after a failure can never send the transfer twice. */
  const started = new Map<string, SentTransaction[]>();
  const parseAtomic = (v: unknown): bigint | undefined => (typeof v === "string" && /^(0|[1-9][0-9]{0,30})$/.test(v) ? BigInt(v) : undefined);
  let policyChecked = false;

  async function call(method: "GET" | "POST", path: string, body?: unknown, idempotencyKey?: string, signed = true): Promise<Answer> {
    const bytes = body === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(body));
    const headers: Record<string, string> = { accept: "application/json", "user-agent": USER_AGENT };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (idempotencyKey !== undefined) headers["idempotency-key"] = idempotencyKey;
    if (signed) {
      const issuedAt = Math.floor(now() / 1000);
      const fields = { method, path, idempotencyKey: idempotencyKey ?? "", bodyKeccak256: keccak256(bytes), issuedAt };
      const message = smart ? smartAccountSignedRequestMessage({ ...fields, signer: signer.address, chainId: FEE_CHAIN_ID }) : signedRequestMessage(fields);
      if (smart) headers[SIGNER_CHAIN_HEADER] = String(FEE_CHAIN_ID);
      headers[SIGNER_HEADER] = signer.address;
      headers[ISSUED_AT_HEADER] = String(issuedAt);
      headers[SIGNATURE_HEADER] = await signer.signMessage(message);
    }
    // SYNC-001 phase 1: every request has a time and size limit and never follows a redirect (transport.ts).
    const response = await rectaFetch(doFetch, `${RECTA_ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: bytes }) }, requestKindOf(method, path));
    // Fable H2 (C3): an answer that is not a JSON object or array is never kept as text (a proxy's page, say, could be
    // read by a model): a 2xx of that kind is refused, any other status keeps only a fixed marker.
    let parsed: unknown;
    try { parsed = JSON.parse(response.text); } catch { parsed = undefined; }
    if (typeof parsed !== "object" || parsed === null) {
      if (response.status >= 200 && response.status < 300) throw new RectaCheckError("response_not_json", `Recta answered HTTP ${response.status} without a JSON object; the text is not shown.${method === "POST" ? " The request may have reached Recta: do not assume it did not." : ""}`);
      parsed = { error: "NOT_JSON", message: `Recta answered HTTP ${response.status} without JSON; the text is not shown.` };
    }
    return { status: response.status, body: parsed };
  }

  /** Reads Recta's live wallet policy once and refuses to go on unless its fee block names this package's pins. */
  async function walletPolicy(): Promise<void> {
    if (policyChecked) return;
    const a = await call("GET", PATHS.walletPolicy, undefined, undefined, false);
    if (a.status !== 200) throw new RectaHttpError(a.status, a.body);
    parseWalletPolicy(a.body);
    policyChecked = true;
  }

  /** Step 1: a durable decision (free). Throws RectaDebtError when the sender owes a fee first. */
  async function evaluate(given: EvaluationRequestView & Record<string, unknown>, opts: { readonly idempotencyKey?: string } = {}): Promise<Record<string, unknown>> {
    // BIT-OPS-207: names read as Recta reads them («Base Mainnet», «usdc», «LI.FI») before the body is signed.
    const request = canonicalRequest(given);
    if (typeof request.sender !== "string" || request.sender.toLowerCase() !== payer) throw new RectaCheckError("sender", "the request's sender must be the signer");
    // Recta accepts a smart account on Base only (its address proves one account on one chain).
    if (smart && request.source_network !== "base") throw new RectaCheckError("source_network", "a smart account's transfer must start from Base (source_network: base)");
    await walletPolicy();
    const a = await call("POST", `${PATHS.evaluations}${referral}`, request, opts.idempotencyKey ?? crypto.randomUUID());
    if (a.status === 402) throw new RectaDebtError(a.body, field(a.body, "debt_offer") ?? null);
    if (a.status !== 200) throw new RectaHttpError(a.status, a.body);
    return a.body as Record<string, unknown>;
  }

  /**
   * Step 2: the decision's committed transactions. The artifact first asks for the fee
   * permit: it is checked, rebuilt, and signed only if it passes and the payer holds the permit's amount in USDC on
   * Base with at least that allowance to Permit2 (otherwise RectaCheckError `fee_balance` / `fee_allowance`, nothing
   * signed; see `feeApproval`); then it is stored and the answer carries the artifact. With `dryRun`,
   * it stops at the permit, before the artifact exists, and returns the typed data it would sign and the payer's funds:
   * the transactions can only be inspected after the permit is signed. Pass the evaluation's `request` so a route that
   * starts from USDC on Base reserves its own amount from the balance; `execute` checks the funds again either way.
   */
  async function authorizeFee(resultId: string, opts: { readonly dryRun?: boolean; readonly request?: EvaluationRequestView } = {}): Promise<{ readonly fee: FeeOutcome; readonly artifact: unknown }> {
    const id = resultIdOf(resultId);
    if (opts.dryRun !== true) assertNotStarted(id);
    const artifactPath = `${PATHS.evaluations}/${id}/execution-artifact`;
    const reserve = opts.request === undefined ? 0n : routeReserveOf(canonicalRequest(opts.request));
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const a = await call("GET", artifactPath);
      if (a.status === 200) {
        const fa = field(a.body, "fee_authorization");
        if (field(fa, "status") === "AUTHORIZED") {
          // A permit stored earlier: its amount is the stored cap plus what it carries; the funds are checked again
          // before execute() sends anything.
          const cap = parseAtomic(field(fa, "max_fee_authorization_usdc_atomic"));
          const carried = parseAtomic(field(fa, "carried_usdc_atomic"));
          if (cap === undefined || carried === undefined) throw new RectaCheckError("fee_amount", "the stored fee authorization has no readable amount");
          feeAmounts.set(id, cap + carried);
          return { fee: { kind: "ALREADY_AUTHORIZED" }, artifact: field(a.body, "artifact") };
        }
        return { fee: { kind: "NOT_REQUIRED" }, artifact: field(a.body, "artifact") };
      }
      if (a.status !== 402 || field(a.body, "status") !== "SIGNATURE_REQUIRED") throw new RectaHttpError(a.status, a.body);
      const expiry = field(a.body, "commercial_expiry_unix");
      const checked = checkFeePermit(field(a.body, "fee_authorization"), {
        payer,
        maxPermitUsdcAtomic: limits.maxPermitUsdcAtomic,
        nowUnix: nowUnix(),
        ...(typeof expiry === "string" && /^[0-9]+$/.test(expiry) ? { commercialExpiryUnix: BigInt(expiry) } : {}),
      });
      if (opts.dryRun === true) {
        // A preview reports the funds; a reader that cannot read Base yields `funds: null` and the reason, never a signature.
        let funds: FeeReadiness | null = null;
        let fundsError: string | undefined;
        try { funds = feeReadiness(await chain.readFeeFunds(signer.address), checked.amount, reserve); } catch (e) { fundsError = safeErrorText(e); }
        return { fee: { kind: "DRY_RUN", amountUsdcAtomic: checked.amount, typedData: checked.typedData, funds, ...(fundsError === undefined ? {} : { fundsError }) }, artifact: undefined };
      }
      // ASTRA T2: never sign a fee Recta could not collect (no USDC or no Permit2 allowance on Base).
      assertFeeReady(feeReadiness(await chain.readFeeFunds(signer.address), checked.amount, reserve));
      await assertPermitSignable();
      const signature = permitSignature(await signer.signTypedData(checked.typedData));
      const s = await call("POST", `${PATHS.evaluations}/${id}/fee-authorization${referral}`, { signature, amount_usdc_atomic: checked.amount.toString() });
      if (s.status === 200 || s.status === 201) feeAmounts.set(id, checked.amount);
      if (s.status === 200 || s.status === 201) return { fee: { kind: "AUTHORIZED", amountUsdcAtomic: checked.amount, signature }, artifact: field(s.body, "artifact") };
      if (!(s.status === 409 && field(s.body, "reason_code") === "OFFER_STALE")) throw new RectaHttpError(s.status, s.body);
    }
    throw new RectaHttpError(409, { reason_code: "OFFER_STALE" });
  }

  /** Checks the artifact against the request and the package's pinned routes; nothing is sent. */
  async function check(resultId: string, artifact: unknown, given: EvaluationRequestView): Promise<CheckedArtifact> {
    const request = canonicalRequest(given);
    await walletPolicy();
    return checkExecutionArtifact(artifact, { resultId: resultIdOf(resultId), request, limits: { signer: payer, nowUnix: nowUnix(), maxNativeValueWei: limits.maxNativeValueWei, minOutputBps: limits.minOutputBps } });
  }

  /** Step 3: checks, then sends the transactions in order: each mined successfully before the next, or, with a signer
   *  that can (`sendInSequence`), all of them back to back and then awaited (`executeInSequence`). */
  async function execute(resultId: string, artifact: unknown, given: EvaluationRequestView): Promise<{ readonly approvalTxHash?: Hex; readonly originTxHash: Hex }> {
    const request = canonicalRequest(given);
    // The last moment before anything is sent: with a fee authorized for this decision, the payer must still hold it
    // in USDC on Base (plus the transfer itself when it starts from Base USDC) with the Permit2 allowance for it.
    const fee = feeAmounts.get(resultIdOf(resultId));
    if (fee !== undefined) assertFeeReady(feeReadiness(await chain.readFeeFunds(signer.address), fee, routeReserveOf(request)));
    const checked = await check(resultId, artifact, request);
    const id = resultIdOf(resultId);
    assertNotStarted(id);
    const sent: SentTransaction[] = [];
    // From here on the decision counts as started whatever happens: a wallet's refusal may itself be ambiguous (its own
    // wallet_send_unknown), so no failure reopens it. A new evaluation gives a new result_id to try again.
    started.set(id, sent);
    return sendChecked(resultId, checked, sent);
  }

  /** SYNC-001 (Fable H1): a decision this client already started to send is never sent, nor its fee signed, again. */
  function assertNotStarted(id: string): void {
    const before = started.get(id);
    if (before === undefined) return;
    const hashes = before.length === 0 ? "no transaction hash came back" : before.map((t) => `${t.role} ${t.hash}`).join(", ");
    throw new RectaCheckError("already_executed", `this client already started sending ${id} (${hashes}): nothing was signed or sent now. Look those transactions (or the account's latest ones) up on chain and report the EXECUTION with report() or recta_report if it succeeded; never send this decision again`);
  }

  async function sendChecked(resultId: string, checked: CheckedArtifact, sent: SentTransaction[]): Promise<{ readonly approvalTxHash?: Hex; readonly originTxHash: Hex }> {
    if (signer.sendInSequence !== undefined && checked.transactions.length > 1) return executeInSequence(resultId, checked, signer.sendInSequence.bind(signer), sent);
    let approvalTxHash: Hex | undefined;
    for (const tx of checked.transactions) {
      const { role, ...send } = tx;
      let hash: Hex;
      try {
        hash = await signer.sendTransaction(send);
      } catch (e) {
        // Fable M-3 on #22 (owner rule 2026-11-11): a send that failed without a hash may still have been broadcast.
        // A wallet's own RectaCheckError (MetaMask's journal and recovery, which key on its own checks) passes as it is:
        // that wallet waits inside its own send, so a hash before this one is already mined and in its journal.
        if (e instanceof RectaCheckError) throw e;
        // An APPROVAL send that failed means the transfer was never asked for; anything else may have left.
        throw unknownSend(resultId, sent, `sending the ${role} failed without a hash (${safeErrorText(e).slice(0, 200)})`, role === "APPROVAL" ? "NO" : "UNKNOWN");
      }
      sent.push({ role, chainId: tx.chainId, hash });
      let ok: boolean;
      try {
        ok = await chain.waitForSuccess(tx.chainId, hash);
      } catch (e) {
        throw unknownSend(resultId, sent, `waiting for a receipt failed (${safeErrorText(e).slice(0, 200)})`, role === "APPROVAL" ? "NO" : "UNKNOWN");
      }
      if (!ok) throw new RectaCheckError("transaction_failed", `${role} transaction ${hash} reverted${role === "APPROVAL" ? ": nothing else was sent" : ": nothing was moved by it"}`);
      if (role === "APPROVAL") approvalTxHash = hash;
      else return { ...(approvalTxHash === undefined ? {} : { approvalTxHash }), originTxHash: hash };
    }
    throw new RectaCheckError("transaction_order", "the artifact has no execution");
  }

  /**
   * Recta's saving holds for a short horizon after its anchor block (60 s). On Ethereum, waiting for the approval's
   * receipt before sending the deposit took the deposit past it (Recta BIT-OPS-182: mined 72 s after the anchor, nothing
   * accrued). A signer that can (`sendInSequence`: a local key) sends the approval and the deposit one after another on
   * consecutive nonces, and they are awaited only then. From the first hash on, every failure names every hash sent:
   * whether the deposit moved funds is then UNKNOWN until the chain says so, and nothing may be sent again before.
   */
  async function executeInSequence(resultId: string, checked: CheckedArtifact, sendInSequence: NonNullable<RectaSigner["sendInSequence"]>, sent: SentTransaction[]): Promise<{ readonly approvalTxHash?: Hex; readonly originTxHash: Hex }> {
    // In sequence the transfer may have been handed to the node at any point: never "NO".
    const unknown = (what: string): RectaSendUnknownError => unknownSend(resultId, sent, what, "UNKNOWN");
    const roles = checked.transactions.map((t) => t.role);
    try {
      await sendInSequence(checked.transactions.map(({ role: _role, ...send }) => send), (i, hash) => { sent.push({ role: roles[i]!, chainId: checked.transactions[i]!.chainId, hash }); });
    } catch (e) {
      if (e instanceof RectaCheckError && sent.length === 0) throw e;
      throw unknown(`sending ${sent.length === 0 ? "the first" : "the next"} transaction failed without a hash (${safeErrorText(e).slice(0, 200)})`);
    }
    const execution = sent.find((s) => s.role === "EXECUTION");
    if (execution === undefined || sent.length !== checked.transactions.length) throw unknown("the signer stopped before the transfer");
    const ok: boolean[] = [];
    try {
      for (const s of sent) ok.push(await chain.waitForSuccess(s.chainId, s.hash));
    } catch (e) {
      throw unknown(`waiting for a receipt failed (${safeErrorText(e).slice(0, 200)})`);
    }
    if (!ok[sent.indexOf(execution)]) throw new RectaCheckError("transaction_failed", `EXECUTION transaction ${execution.hash} reverted: nothing was moved by it`);
    // The deposit moved funds even if an approval reverted (an allowance already there): it is reported, the reverted
    // approval is not (Recta then prices the approval at its committed upper bound: the saving can only be understated).
    const approvalsOk = sent.every((s, i) => s.role !== "APPROVAL" || ok[i]);
    const approvalTxHash = approvalsOk ? sent.filter((s) => s.role === "APPROVAL").at(-1)?.hash : undefined;
    return { ...(approvalTxHash === undefined ? {} : { approvalTxHash }), originTxHash: execution.hash };
  }

  /**
   * Step 4: reports the executed route; Recta verifies the delivery on chain and records the saving and its 5 %.
   * `stage`: ACCRUED (verified and recorded), PENDING (not yet verifiable: report again later) or REFUSED (Recta will
   * not accrue this execution; see `body.reason_code`). A smart account's approval is never reported: it is the
   * account's user operation, not the committed transaction field by field, so Recta prices it at its committed upper
   * bound (the saving can only be understated, never overstated).
   */
  async function report(resultId: string, originTxHash: Hex, approvalTxHash?: Hex): Promise<{ readonly stage: "ACCRUED" | "PENDING" | "REFUSED"; readonly body: Record<string, unknown> }> {
    if (smart) approvalTxHash = undefined;
    const a = await call("POST", `${PATHS.evaluations}/${resultIdOf(resultId)}/execution`, { origin_tx_hash: originTxHash, ...(approvalTxHash === undefined ? {} : { approval_tx_hash: approvalTxHash }) });
    const body = a.body as Record<string, unknown>;
    if (a.status === 200 || a.status === 201) return { stage: "ACCRUED", body };
    if (a.status === 202) return { stage: "PENDING", body };
    if (a.status === 422) return { stage: "REFUSED", body };
    throw new RectaHttpError(a.status, a.body);
  }

  /** The signer's fees and whether each was collected. */
  async function ledger(): Promise<Record<string, unknown>> {
    const a = await call("GET", `${PATHS.accruals}${payer}`);
    if (a.status !== 200) throw new RectaHttpError(a.status, a.body);
    return a.body as Record<string, unknown>;
  }

  /** Signs and submits a debt permit Recta offered (RectaDebtError.offer), after the same checks as a fee permit. */
  async function payDebt(offer: unknown): Promise<Record<string, unknown>> {
    const checked = checkFeePermit(offer, { payer, maxPermitUsdcAtomic: limits.maxPermitUsdcAtomic, nowUnix: nowUnix() }, "DEBT");
    const debtId = field(offer, "debt_id");
    if (typeof debtId !== "string") throw new RectaCheckError("debt", "the offer has no debt_id");
    assertFeeReady(feeReadiness(await chain.readFeeFunds(signer.address), checked.amount));
    await assertPermitSignable();
    const signature = permitSignature(await signer.signTypedData(checked.typedData));
    const a = await call("POST", PATHS.feeDebts, { debt_id: debtId, deadline_unix: checked.deadline.toString(), signature });
    if (a.status !== 200 && a.status !== 201) throw new RectaHttpError(a.status, a.body);
    return a.body as Record<string, unknown>;
  }

  /**
   * Step 4 right after execute() (SYNC-001, Fable H1): the same report, but the transfer is already on chain, so a report
   * that fails (Recta's error, a network failure, a timeout) never reads as «nothing happened». It throws a
   * RectaSendUnknownError with `transferSent: "YES"`, every hash this client sent for the decision and the instruction to
   * report them (report(), or recta_report) and never send again. execute() refuses the same decision a second time.
   */
  async function reportSent(resultId: string, sent: { readonly approvalTxHash?: Hex; readonly originTxHash: Hex }): Promise<Awaited<ReturnType<typeof report>>> {
    try {
      return await report(resultId, sent.originTxHash, sent.approvalTxHash);
    } catch (e) {
      const id = resultIdOf(resultId);
      const hashes = (started.get(id) ?? []).map((t) => ({ ...t }));
      const list = hashes.map((t) => `${t.role} ${t.hash} (chain ${t.chainId})`).join(", ");
      const why = e instanceof RectaCheckError ? e.check : e instanceof RectaHttpError ? `HTTP ${e.status}${e.reasonCode === undefined ? "" : ` ${e.reasonCode}`}` : "an error";
      throw Object.assign(new RectaSendUnknownError(`${list} sent for ${id}; the transfer ${sent.originTxHash} succeeded on chain, then reporting it to Recta failed (${why}). Do not send it again: report it (origin ${sent.originTxHash}${sent.approvalTxHash === undefined ? "" : `, approval ${sent.approvalTxHash}`}) with report() or recta_report until Recta answers`, id, hashes, "YES"), { cause: e });
    }
  }

  /**
   * The four steps in a row. With `dryRun`, it evaluates and checks but signs no permit and sends no transaction: it
   * stops at the permit (or, on a service that does not collect, after checking the artifact).
   */
  async function run(request: EvaluationRequestView & Record<string, unknown>, opts: { readonly dryRun?: boolean; readonly idempotencyKey?: string } = {}) {
    const decision = await evaluate(request, opts.idempotencyKey === undefined ? {} : { idempotencyKey: opts.idempotencyKey });
    const resultId = field(decision, "result_id");
    if (field(field(decision, "decision"), "state") !== "VERIFIED_POSITIVE" || typeof resultId !== "string") return { stage: "NO_ROUTE" as const, decision };
    const { fee, artifact } = await authorizeFee(resultId, opts.dryRun === true ? { dryRun: true, request } : { request });
    if (fee.kind === "DRY_RUN") return { stage: "DRY_RUN" as const, decision, fee };
    if (opts.dryRun === true) return { stage: "DRY_RUN" as const, decision, fee, checked: await check(resultId, artifact, request) };
    const sent = await execute(resultId, artifact, request);
    return { stage: "REPORTED" as const, decision, fee, ...sent, report: await reportSent(resultId, sent) };
  }

  /** The payer's USDC balance and Permit2 allowance on Base against an amount (default: this client's permit limit). */
  async function feeFunds(requiredUsdcAtomic: bigint = limits.maxPermitUsdcAtomic): Promise<FeeReadiness> {
    return feeReadiness(await chain.readFeeFunds(signer.address), requiredUsdcAtomic);
  }

  /**
   * The bounded approval `USDC.approve(Permit2, amount)` on Base, for the operator to send (`sendTransaction` is not
   * called here: this client never approves by itself). The amount defaults to, and may not exceed, this client's
   * permit limit, so the allowance never reaches past what one permit may authorize.
   */
  function feeApproval(amountUsdcAtomic: bigint = limits.maxPermitUsdcAtomic): Permit2Approval {
    if (amountUsdcAtomic > limits.maxPermitUsdcAtomic) throw new RectaCheckError("fee_approval", `the approval ${amountUsdcAtomic} exceeds your permit limit ${limits.maxPermitUsdcAtomic}`);
    return permit2ApprovalTransaction(amountUsdcAtomic);
  }

  return { evaluate, authorizeFee, check, execute, report, reportSent, ledger, payDebt, run, walletPolicy, feeFunds, feeApproval };
}

export type RectaClient = ReturnType<typeof createRectaClient>;

/** BIT-OPS-207: a request with its names, amount and classes in Recta's canonical form (the same reading as the service). */
function canonicalRequest<T extends object>(request: T): T {
  return preflightNormalizedOf(request).body as T;
}
