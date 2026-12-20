import { collect, type CollectMode, type InboxItem, type PushResult } from "./collect.js";
import { collectorFor } from "./collectors/index.js";
import type { PageMessage, PushResponse } from "./messages.js";

/**
 * Injected into the active tab when the user clicks the toolbar button (activeTab + scripting; the
 * extension has no standing access to any board). Board pages are fetched same-origin from the
 * user's tab; postings go to the background worker, which forwards them to the local service.
 * The background sets `__cjsMode` (normal run or backfill) just before injecting this script.
 */

const send = (m: PageMessage) => chrome.runtime.sendMessage(m);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const g = globalThis as { __cjsCollecting?: boolean; __cjsMode?: CollectMode };

async function run(mode: CollectMode) {
  const start = new URL(location.href);
  const c = collectorFor(start);
  if (!c) throw new Error("No collector for this page");
  const result = await collect(c, start, {
    async fetchText(url) {
      const r = await fetch(url, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
      return r.text();
    },
    async push(source: string, items: InboxItem[]): Promise<PushResult> {
      const r = (await chrome.runtime.sendMessage({ type: "push", source, items } satisfies PageMessage)) as PushResponse | undefined;
      if (!r) throw new Error("No answer from the extension");
      if ("error" in r) throw new Error(r.error);
      return r;
    },
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
    progress: (p) => void send({ type: "progress", mode, ...p }),
  }, { mode });
  await send({ type: "done", source: c.id, mode, result });
}

if (!g.__cjsCollecting) {
  g.__cjsCollecting = true;
  const mode = g.__cjsMode ?? "new";
  delete g.__cjsMode;
  run(mode)
    .catch((e) => send({ type: "failed", error: errorText(e) }))
    .finally(() => {
      g.__cjsCollecting = false;
    });
}
