import { RectaCheckError } from "./errors.js";

/**
 * SYNC-001 phase 1 (owner 2027-01-02): one transport for every request this package (and everything built on it:
 * @recta/mcp, its MetaMask, AgentKit, GOAT and elizaOS adapters) sends to Recta, with the protections Coinbase's
 * review of agentkit#1630 asked for, so they exist once and every adapter inherits them:
 * - a time limit on every request (the signed ones had none), raced against the request itself, so it holds even with a
 *   fetch that ignores the abort signal (Fable H6);
 * - `redirect: "manual"` (portable: Cloudflare Workers reject "error", Fable H3): Recta never redirects its API, so any
 *   3xx, opaque redirect or status 0 is refused and nothing is followed;
 * - a size limit per endpoint (owner condition C4: a read, a preflight and an evaluation with its artifact differ), checked
 *   against Content-Length before reading and again while reading, so a larger answer is never read whole.
 * The status is returned as it is: each caller already decides what every status means.
 */

/** The answers' size limits, in bytes, by kind of endpoint (C4). */
export const RESPONSE_LIMIT_BYTES = Object.freeze({
  /** fit, saving odds, status and other small reads. */
  read: 64 * 1024,
  /** The payer's ledger (one row per execution, ~0.8 KB each, not paginated yet: Fable H5). */
  ledger: 1024 * 1024,
  /** The wallet allowlist: one row per served corridor (about 14 KB on 2027-01-02). */
  policy: 256 * 1024,
  /** The free preflight, with the route's transactions when it has them. */
  preflight: 256 * 1024,
  /** Fee authorization, execution report, debt payment. */
  write: 256 * 1024,
  /** A signed evaluation, its execution artifact (transactions with their calldata) and the fee authorization that
   *  returns that artifact. */
  evaluation: 1024 * 1024,
});

/** How long each kind of request may take, in milliseconds. An evaluation reads the chains before it answers. */
export const REQUEST_TIMEOUT_MS = Object.freeze({
  read: 15_000,
  ledger: 15_000,
  policy: 15_000,
  preflight: 20_000,
  write: 30_000,
  evaluation: 60_000,
});

export type RequestKind = keyof typeof RESPONSE_LIMIT_BYTES;

export interface TransportAnswer {
  readonly status: number;
  /** The answer's text (UTF-8), at most the kind's limit. */
  readonly text: string;
}

/**
 * Sends one request and reads its answer within the kind's time and size limits. Refusals are RectaCheckError:
 * `transport_redirect`, `transport_timeout`, `transport_failed`, `response_too_large`. For a POST, a timeout or a failure
 * after sending means the request may have reached Recta: the message says so, and the caller must not assume it did not.
 */
export async function rectaFetch(
  doFetch: typeof fetch,
  url: string,
  init: { readonly method: "GET" | "POST"; readonly headers: Record<string, string>; readonly body?: BodyInit },
  kind: RequestKind,
  timeoutMs: number = REQUEST_TIMEOUT_MS[kind],
): Promise<TransportAnswer> {
  const maxBytes = RESPONSE_LIMIT_BYTES[kind];
  const signal = AbortSignal.timeout(timeoutMs);
  const maybeReached = init.method === "POST" ? " The request may have reached Recta: do not assume it did not." : "";
  let response: Response;
  try {
    response = await raced(doFetch(url, { method: init.method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }), redirect: "manual", signal }), signal);
  } catch (e) {
    // The runtime's own error stays on `cause` for the operator's logs; its text never goes into the message, which an
    // agent's model may read.
    if (signal.aborted) throw Object.assign(new RectaCheckError("transport_timeout", `Recta did not answer within ${timeoutMs} ms.${maybeReached}`), { cause: e });
    throw Object.assign(new RectaCheckError("transport_failed", `the request to Recta failed before an answer (network error).${maybeReached}`), { cause: e });
  }
  // A redirect is never followed here; a runtime that followed one anyway (`redirected`) is said so, not hidden.
  if (response.redirected === true) {
    await cancel(response);
    throw new RectaCheckError("transport_redirect", `the runtime followed a redirect away from Recta; its answer was refused.${maybeReached}`);
  }
  if ((response.status >= 300 && response.status < 400) || response.status === 0 || response.type === "opaqueredirect") {
    await cancel(response);
    throw new RectaCheckError("transport_redirect", `Recta answered with a redirect (HTTP ${response.status}); it was not followed.${maybeReached}`);
  }
  const declared = typeof response.headers?.get === "function" ? response.headers.get("content-length") : null;
  if (declared !== null && /^[0-9]+$/.test(declared) && Number(declared) > maxBytes) {
    await cancel(response);
    throw new RectaCheckError("response_too_large", `Recta's answer (${declared} bytes) is larger than the ${maxBytes} bytes this request allows; it was not read.`);
  }
  let text: string;
  try {
    text = await readLimited(response, maxBytes, signal);
  } catch (e) {
    if (e instanceof RectaCheckError) throw e;
    if (signal.aborted) throw new RectaCheckError("transport_timeout", `Recta's answer did not arrive whole within ${timeoutMs} ms.${maybeReached}`);
    throw new RectaCheckError("transport_failed", `Recta's answer could not be read whole.${maybeReached}`);
  }
  return { status: response.status, text };
}

/** The promise, or the signal's abort, whichever comes first (a fetch or a stream that ignores the signal still ends). */
function raced<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    p.then((v) => { signal.removeEventListener("abort", onAbort); resolve(v); }, (e) => { signal.removeEventListener("abort", onAbort); reject(e); });
  });
}

/** Releases the body without waiting for it: a stream whose cancel() never settles cannot hold the time limit (Fable R3). */
async function cancel(response: Response): Promise<void> {
  try { void response.body?.cancel().catch(() => undefined); } catch { /* nothing to release */ }
}

/** The body as UTF-8 text, refused as soon as it passes `maxBytes` (it is never read whole). */
async function readLimited(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  const body = response.body as ReadableStream<Uint8Array> | null | undefined;
  if (body === null || body === undefined) {
    // A fetch double without a stream: its text is still held to the limit.
    const text = typeof response.text === "function" ? await raced(response.text(), signal) : "";
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new RectaCheckError("response_too_large", `Recta's answer is larger than the ${maxBytes} bytes this request allows.`);
    return text;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await raced(reader.read(), signal);
    } catch (e) {
      void reader.cancel().catch(() => undefined);
      throw e;
    }
    const { done, value } = step;
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => undefined);
      throw new RectaCheckError("response_too_large", `Recta's answer is larger than the ${maxBytes} bytes this request allows; reading stopped there.`);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder("utf-8").decode(all);
}
