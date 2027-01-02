/**
 * SYNC-001 phase 1, owner condition C3 (2027-01-02): what an adapter hands an agent's model passes through here first.
 * It is a generic layer under the closed sets each answer will get from the versioned contract (phase 2):
 * - characters a model may read but a person reviewing the output cannot see (control characters other than tab and
 *   newline, bidirectional overrides, zero-width and other format characters) are removed from every string;
 * - every string is cut at MODEL_TEXT_MAX_CHARS, except pure hex (addresses, hashes, calldata), which is data;
 * - bigints become decimal strings (JSON has none).
 * Nothing is added or reworded: the answer keeps its structure and its meaning.
 */

/** The longest string handed to a model, in characters (code points); Recta's own messages are far shorter. */
export const MODEL_TEXT_MAX_CHARS = 2_000;
/** The longest pure-hex string (calldata) handed over whole; longer hex is cut like text (Fable H9). */
export const MODEL_HEX_MAX_CHARS = 65_536;
/** The most text one tool answer hands a model (Fable H9): a larger answer is replaced by a fixed refusal. */
export const MODEL_OUTPUT_MAX_CHARS = 512 * 1024;

/**
 * Removed from every string (Fable H7): control characters other than tab and newline (Cc), format characters (Cf:
 * bidi controls, zero-width characters, tag characters, the BOM), private use (Co), lone surrogate halves (Cs),
 * unassigned code points and non-characters of every plane (Cn, Fable R5: «unassigned» is as of the runtime's Unicode
 * version, so an old Node may drop a character newer than its tables; addresses, hashes and amounts are ASCII),
 * variation selectors, non-characters and the invisible fillers (Hangul fillers, braille blank, combining grapheme
 * joiner, Khmer and Mongolian invisible vowels and selectors).
 */
const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\p{Cf}\p{Co}\p{Cs}\p{Cn}\uFE00-\uFE0F\u{E0100}-\u{E01EF}\uFDD0-\uFDEF\uFFFE\uFFFF\u3164\u115F\u1160\uFFA0\u2800\u034F\u17B4\u17B5\u180B-\u180D\u180F]/gu;
/** Line and paragraph separators (Zl, Zp) read as a plain newline. */
const SEPARATORS = /[\p{Zl}\p{Zp}]/gu;
const HEX = /^0x[0-9a-fA-F]*$/;

/** At most `max` code points, never half a surrogate pair, with a marker when cut. */
function cut(s: string, max: number): string {
  const points = Array.from(s);
  return points.length <= max ? s : `${points.slice(0, max).join("")}… [cut at ${max} characters]`;
}

/** One string as a model may read it. */
export function modelSafeString(s: string): string {
  if (HEX.test(s)) return s.length <= MODEL_HEX_MAX_CHARS ? s : `${s.slice(0, MODEL_HEX_MAX_CHARS)}… [cut at ${MODEL_HEX_MAX_CHARS} characters]`;
  return cut(s.replace(SEPARATORS, "\n").replace(INVISIBLE, ""), MODEL_TEXT_MAX_CHARS);
}

/**
 * A JSON value as a model may read it: every string (keys included) through modelSafeString, bigints as strings. Keys
 * are own properties even when they read `__proto__` (the prototype never changes, Fable H8), and two keys that the
 * layer makes equal are both kept (the second gets «~2»).
 */
export function modelSafe(value: unknown): unknown {
  if (typeof value === "string") return modelSafeString(value);
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(modelSafe);
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    // The next suffix to try for each cleaned key, so many colliding keys cost linear time (Fable R2).
    const next = new Map<string, number>();
    for (const [k, v] of Object.entries(value)) {
      const clean = modelSafeString(k);
      let key = clean;
      if (Object.hasOwn(out, key)) {
        let n = next.get(clean) ?? 2;
        while (Object.hasOwn(out, `${clean}~${n}`)) n += 1;
        key = `${clean}~${n}`;
        next.set(clean, n + 1);
      }
      Object.defineProperty(out, key, { value: modelSafe(v), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return value;
}

/** The JSON text of a value as a model may read it; past MODEL_OUTPUT_MAX_CHARS, a fixed refusal instead. */
export function modelSafeJson(value: unknown, indent = 2): string {
  // JSON first (toJSON, undefined dropped, bigints as strings, as JSON.stringify always did here), then every string.
  let text: string;
  try {
    const plain = JSON.stringify(value, (_, x) => (typeof x === "bigint" ? x.toString() : x));
    text = plain === undefined ? "null" : JSON.stringify(modelSafe(JSON.parse(plain)), null, indent);
  } catch {
    // A value nested too deep for the stack (or cyclic) is refused whole, never half shown (Fable S1).
    return JSON.stringify({ error: "OUTPUT_TOO_LARGE", message: "This answer is nested too deeply to show a model; it was not shown." }, null, indent);
  }
  if (text.length <= MODEL_OUTPUT_MAX_CHARS) return text;
  return JSON.stringify({ error: "OUTPUT_TOO_LARGE", message: `This answer is ${text.length} characters, more than the ${MODEL_OUTPUT_MAX_CHARS} a model is handed; it was not shown.` }, null, indent);
}
