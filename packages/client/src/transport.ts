import { RectaCheckError } from "./errors.js";

/**
 * SYNC-001 phase 1 (owner 2027-01-02): one transport for every request this package (and everything built on it:
 * @recta/mcp, its MetaMask, AgentKit, GOAT and elizaOS adapters) sends to Recta, with the protections Coinbase's
 * review of agentkit#1630 asked for, so they exist once and every adapter inherits them:
 * - a time limit on every request (the signed ones had none);
 * - `redirect: "error"`: Recta never redirects its API, so a redirect is refused and nothing is followed;
 * - a size limit per endpoint (owner condition C4: a read, a preflight and an evaluation with its artifact differ), checked
 *   against Content-Length before reading and again while reading, so a larger answer is never read whole.
 * The status is returned as it is: each caller already decides what every status means.
 */

/** The answers' size limits, in bytes, by kind of endpoint (C4). */
export const RESPONSE_LIMIT_BYTES = Object.freeze({
  /** fit, saving odds, status, accruals and other small reads. */
  read: 64 * 1024,
  /** The wallet allowlist: one row per served corridor (about 14 KB on 2027-01-02). */
  policy: 256 * 1024,
  /** The free preflight, with the route's transactions when it has them. */
  preflight: 256 * 1024,
  /** Fee authorization, execution report, debt payment. */
  write: 256 * 1024,
  /** A signed evaluation and its execution artifact (transactions with their calldata). */
  evaluation: 1024 * 1024,
});

/** How long each kind of request may take, in milliseconds. An evaluation reads the chains before it answers. */
export const REQUEST_TIMEOUT_MS = Object.freeze({
  read: 15_000,
  policy: 15_000,
  preflight: 10_000,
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
    response = await doFetch(url, { method: init.method, headers: init.headers, ...(init.body === undefined ? {} : { body: init.body }), redirect: "error", signal });
  } catch (e) {
    // The runtime's own error stays on `cause` for the operator's logs; its text never goes into the message, which an
    // agent's model may read. A fetch that refuses a redirect rejects like a network failure does.
    if (signal.aborted) throw Object.assign(new RectaCheckError("transport_timeout", `Recta did not answer within ${timeoutMs} ms.${maybeReached}`), { cause: e });
    throw Object.assign(new RectaCheckError("transport_failed", `the request to Recta failed before an answer (network error or a redirect, which is never followed).${maybeReached}`), { cause: e });
  }
  // Fetch implementations that do not honour `redirect: "error"` (some test doubles, some runtimes) still must not pass one.
  if (response.redirected === true || (response.status >= 300 && response.status < 400) || response.type === "opaqueredirect") {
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
    text = await readLimited(response, maxBytes);
  } catch (e) {
    if (e instanceof RectaCheckError) throw e;
    if (signal.aborted) throw new RectaCheckError("transport_timeout", `Recta's answer did not arrive whole within ${timeoutMs} ms.${maybeReached}`);
    throw new RectaCheckError("transport_failed", `Recta's answer could not be read whole.${maybeReached}`);
  }
  return { status: response.status, text };
}

async function cancel(response: Response): Promise<void> {
  try { await response.body?.cancel(); } catch { /* nothing to release */ }
}

/** The body as UTF-8 text, refused as soon as it passes `maxBytes` (it is never read whole). */
async function readLimited(response: Response, maxBytes: number): Promise<string> {
  const body = response.body as ReadableStream<Uint8Array> | null | undefined;
  if (body === null || body === undefined) {
    // A fetch double without a stream: its text is still held to the limit.
    const text = typeof response.text === "function" ? await response.text() : "";
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new RectaCheckError("response_too_large", `Recta's answer is larger than the ${maxBytes} bytes this request allows.`);
    return text;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try { await reader.cancel(); } catch { /* released */ }
      throw new RectaCheckError("response_too_large", `Recta's answer is larger than the ${maxBytes} bytes this request allows; reading stopped there.`);
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder("utf-8").decode(all);
}
