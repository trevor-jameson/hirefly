/**
 * The paging loop every collector shares. Runs in the user's tab after they click the toolbar
 * button: fetches result pages one at a time from the board (same origin, the user's own session),
 * extracts job records, and pushes each page to the local inbox before fetching the next. Stops at
 * the first page holding a job the inbox already has (boards list newest first), an empty page, or
 * the page cap. Deliberately slow and bounded so a click can't hammer the board.
 */

export interface InboxItem {
  externalId: string;
  payload: Record<string, unknown>;
}

export interface PushResult {
  received: number;
  inserted: number;
  known: string[];
}

export interface Collector {
  /** Discovery source id; must match the board's `inboxSource` in packages/discovery. */
  id: string;
  /** True for the board pages this collector reads (e.g. a search results page). */
  matches(url: URL): boolean;
  /** URL of the results page starting at `offset`, keeping the user's search. */
  pageUrl(start: URL, offset: number): string;
  extract(html: string): InboxItem[];
  /** The search's total result count, when the page states it. */
  total?(html: string): number | null;
}

export interface CollectDeps {
  fetchText(url: string): Promise<string>;
  push(source: string, items: InboxItem[]): Promise<PushResult>;
  sleep(ms: number): Promise<void>;
  progress?(p: CollectProgress): void;
}

export type CollectMode = "new" | "backfill";

export interface CollectOptions {
  /** "new" (default) stops at known jobs; "backfill" pages past them. */
  mode?: CollectMode;
  maxPages?: number;
  /** Pause between page requests. */
  delayMs?: number;
}

export type StopReason = "known" | "empty" | "end" | "max-pages";

export interface CollectProgress {
  pages: number;
  received: number;
  inserted: number;
}

export interface CollectResult extends CollectProgress {
  stopped: StopReason;
}

export const DEFAULTS = { maxPages: 10, delayMs: 1500 } as const;
export const BACKFILL_DEFAULTS = { maxPages: 50, delayMs: 1500 } as const;

export async function collect(c: Collector, start: URL, deps: CollectDeps, opts: CollectOptions = {}): Promise<CollectResult> {
  const backfill = opts.mode === "backfill";
  const maxPages = opts.maxPages ?? (backfill ? BACKFILL_DEFAULTS : DEFAULTS).maxPages;
  const delayMs = opts.delayMs ?? DEFAULTS.delayMs;
  const p: CollectProgress = { pages: 0, received: 0, inserted: 0 };
  let offset = 0;
  while (p.pages < maxPages) {
    if (p.pages > 0) await deps.sleep(delayMs);
    const html = await deps.fetchText(c.pageUrl(start, offset));
    const items = c.extract(html);
    p.pages++;
    if (!items.length) return { ...p, stopped: "empty" };
    const r = await deps.push(c.id, items);
    p.received += r.received;
    p.inserted += r.inserted;
    deps.progress?.({ ...p });
    if (r.known.length && !backfill) return { ...p, stopped: "known" };
    offset += items.length;
    const total = c.total?.(html);
    if (total != null && offset >= total) return { ...p, stopped: "end" };
  }
  return { ...p, stopped: "max-pages" };
}
