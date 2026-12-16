/**
 * Next.js App Router pages embed their React Server Components payload ("flight" stream) in the
 * server-rendered HTML as `self.__next_f.push([1, "<chunk>"])` scripts. Chunks concatenate into rows:
 *   `<hex id>:<json or tagged value>\n`        e.g. `25:{"total":1716,"jobs":[...]}`
 *   `<hex id>:T<hex byte length>,<text>`       long strings, referenced elsewhere as "$<id>"
 * A row can span chunk boundaries, and T lengths count UTF-8 bytes, so rows are read from bytes.
 */

const PUSH = /self\.__next_f\.push\((\[[\s\S]*?\])\)<\/script>/g;

/** The concatenated flight stream from a page's HTML. */
export function flightStream(html: string): string {
  const parts: string[] = [];
  for (const m of html.matchAll(PUSH)) {
    let arr: unknown;
    try {
      arr = JSON.parse(m[1]!);
    } catch {
      continue;
    }
    if (Array.isArray(arr) && arr[0] === 1 && typeof arr[1] === "string") parts.push(arr[1]);
  }
  return parts.join("");
}

const COLON = 0x3a;
const NEWLINE = 0x0a;
const COMMA = 0x2c;
const T = 0x54;

/** Row id → raw row value (text rows without their `T<len>,` header). */
export function flightRows(stream: string): Map<string, string> {
  const bytes = new TextEncoder().encode(stream);
  const dec = new TextDecoder();
  const rows = new Map<string, string>();
  let i = 0;
  while (i < bytes.length) {
    let j = i;
    while (j < bytes.length && bytes[j] !== COLON && bytes[j] !== NEWLINE) j++;
    if (j >= bytes.length) break;
    if (bytes[j] === NEWLINE) {
      i = j + 1; // blank or malformed line
      continue;
    }
    const id = dec.decode(bytes.subarray(i, j));
    j++;
    if (bytes[j] === T) {
      let k = j + 1;
      while (k < bytes.length && bytes[k] !== COMMA) k++;
      const len = parseInt(dec.decode(bytes.subarray(j + 1, k)), 16);
      if (Number.isFinite(len)) {
        rows.set(id, dec.decode(bytes.subarray(k + 1, k + 1 + len)));
        i = k + 1 + len;
        continue;
      }
    }
    let k = j;
    while (k < bytes.length && bytes[k] !== NEWLINE) k++;
    rows.set(id, dec.decode(bytes.subarray(j, k)));
    i = k + 1;
  }
  return rows;
}

/** A flight string value: "$<hex id>" references a row, "$$…" is a literal "$…". */
export function resolveRef(value: unknown, rows: Map<string, string>): unknown {
  if (typeof value !== "string" || !value.startsWith("$")) return value;
  if (value.startsWith("$$")) return value.slice(1);
  const id = value.slice(1);
  return /^[0-9a-f]+$/.test(id) && rows.has(id) ? rows.get(id) : value;
}

/** Every JSON row value, parsed (rows that aren't plain JSON objects/arrays are skipped). */
export function* jsonRows(rows: Map<string, string>): Generator<unknown> {
  for (const v of rows.values()) {
    if (!v.startsWith("{") && !v.startsWith("[")) continue;
    try {
      yield JSON.parse(v);
    } catch {
      /* not JSON */
    }
  }
}
