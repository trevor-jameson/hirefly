import { BACKFILL_DEFAULTS, type CollectMode, type InboxItem, type PushResult, type StopReason } from "./collect.js";
import { collectorFor } from "./collectors/index.js";
import type { PageMessage, PushResponse } from "./messages.js";

/**
 * Toolbar click → collect new jobs from the current tab, if a collector knows the page. The toolbar
 * button's right-click menu has "Backfill", which pages past jobs already collected. The badge
 * shows progress (new jobs so far), then the result; its tooltip has the details.
 */

const SERVICE = "http://127.0.0.1:4517";
const GREY = "#6b7280";
const GREEN = "#15803d";
const RED = "#b91c1c";

const STOPPED: Record<StopReason, string> = {
  known: "reached jobs already collected",
  empty: "no more results",
  end: "end of the results",
  "max-pages": "page limit reached",
};

async function badge(tabId: number, text: string, title: string, color = GREY) {
  await Promise.all([
    chrome.action.setBadgeText({ tabId, text }),
    chrome.action.setBadgeBackgroundColor({ tabId, color }),
    chrome.action.setTitle({ tabId, title }),
  ]);
}

async function postInbox(source: string, items: InboxItem[]): Promise<PushResult> {
  let r: Response;
  try {
    r = await fetch(`${SERVICE}/discovery/inbox`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source, items }),
    });
  } catch {
    throw new Error("Local service isn't running (pnpm service)");
  }
  if (!r.ok) throw new Error(`Service answered ${r.status}: ${await r.text()}`);
  return (await r.json()) as PushResult;
}

const BACKFILL_MENU = "backfill";
const label = (mode: CollectMode) => (mode === "backfill" ? "Backfilling" : "Collecting");

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: BACKFILL_MENU,
    title: `Backfill this search (whole search, up to ${BACKFILL_DEFAULTS.maxPages} pages)`,
    contexts: ["action"],
  });
});

async function start(tab: chrome.tabs.Tab, mode: CollectMode) {
  if (tab.id === undefined) return;
  const c = tab.url ? collectorFor(tab.url) : null;
  if (!c) {
    await badge(tab.id, "–", "No collector for this page. Open a saved search on a supported board.");
    return;
  }
  await badge(tab.id, "…", `${label(mode)} from ${c.id}…`);
  try {
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, func: (m: CollectMode) => void ((globalThis as { __cjsMode?: CollectMode }).__cjsMode = m), args: [mode] });
    await chrome.scripting.executeScript({ target, files: ["page.js"] });
  } catch (e) {
    await badge(tab.id, "ERR", `Couldn't run on this page: ${e instanceof Error ? e.message : String(e)}`, RED);
  }
}

chrome.action.onClicked.addListener((tab) => void start(tab, "new"));
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === BACKFILL_MENU && tab) void start(tab, "backfill");
});

chrome.runtime.onMessage.addListener((m: PageMessage, sender, sendResponse: (r: PushResponse) => void) => {
  if (m.type === "push") {
    postInbox(m.source, m.items).then(sendResponse, (e: unknown) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
    return true; // async response
  }
  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  if (m.type === "progress") void badge(tabId, String(m.inserted), `${label(m.mode)}… ${m.pages} page(s), ${m.inserted} new so far`);
  else if (m.type === "done") {
    const r = m.result;
    void badge(tabId, String(r.inserted), `${m.source}${m.mode === "backfill" ? " backfill" : ""}: ${r.inserted} new of ${r.received} from ${r.pages} page(s); stopped: ${STOPPED[r.stopped]}. Run pnpm discovery to triage.`, GREEN);
  } else if (m.type === "failed") void badge(tabId, "ERR", m.error, RED);
});
