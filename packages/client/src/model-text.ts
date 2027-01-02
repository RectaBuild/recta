/**
 * SYNC-001 phase 1, owner condition C3 (2027-01-02): what an adapter hands an agent's model passes through here first.
 * It is a generic layer under the closed sets each answer will get from the versioned contract (phase 2):
 * - characters a model may read but a person reviewing the output cannot see (control characters other than tab and
 *   newline, bidirectional overrides, zero-width and other format characters) are removed from every string;
 * - every string is cut at MODEL_TEXT_MAX_CHARS, except pure hex (addresses, hashes, calldata), which is data;
 * - bigints become decimal strings (JSON has none).
 * Nothing is added or reworded: the answer keeps its structure and its meaning.
 */

/** The longest string handed to a model, in characters; Recta's own messages are far shorter. */
export const MODEL_TEXT_MAX_CHARS = 2_000;

/** Cc except tab and newline, and Cf (format: bidi controls, zero-width characters, the BOM…). */
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\p{Cf}]/gu;
const HEX = /^0x[0-9a-fA-F]*$/;

/** One string as a model may read it. */
export function modelSafeString(s: string): string {
  if (HEX.test(s)) return s;
  const visible = s.replace(INVISIBLE, "");
  return visible.length <= MODEL_TEXT_MAX_CHARS ? visible : `${visible.slice(0, MODEL_TEXT_MAX_CHARS)}… [cut at ${MODEL_TEXT_MAX_CHARS} characters]`;
}

/** A JSON value as a model may read it: every string (keys included) through modelSafeString, bigints as strings. */
export function modelSafe(value: unknown): unknown {
  if (typeof value === "string") return modelSafeString(value);
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(modelSafe);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[modelSafeString(k)] = modelSafe(v);
    return out;
  }
  return value;
}

/** The JSON text of a value as a model may read it. */
export function modelSafeJson(value: unknown, indent = 2): string {
  // JSON first (toJSON, undefined dropped, bigints as strings, as JSON.stringify always did here), then every string.
  const plain = JSON.stringify(value, (_, x) => (typeof x === "bigint" ? x.toString() : x));
  return plain === undefined ? "null" : JSON.stringify(modelSafe(JSON.parse(plain)), null, indent);
}
