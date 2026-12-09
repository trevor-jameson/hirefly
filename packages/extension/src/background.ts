import { fetchJobMeta } from "./ats.js";
import type { BackgroundRequest, JobMeta } from "./types.js";

const SERVICE = "http://127.0.0.1:4517";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
});

async function api(method: "GET" | "POST", path: string, body?: unknown) {
  const r = await fetch(`${SERVICE}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((json as { error?: string }).error ?? `${path} → ${r.status}`);
  return json;
}

function toBase64(buf: ArrayBuffer): string {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function handle(msg: BackgroundRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (msg.type) {
    case "api":
      return api(msg.method, msg.path, msg.body);
    case "resume": {
      const r = await fetch(`${SERVICE}/resume/${msg.variant}`);
      if (!r.ok) throw new Error(`resume → ${r.status}`);
      return {
        name: decodeURIComponent(r.headers.get("x-filename") ?? "resume.docx"),
        mime: r.headers.get("content-type") ?? "application/octet-stream",
        base64: toBase64(await r.arrayBuffer()),
      };
    }
    case "jobMeta":
      return fetchJobMeta(msg.url, msg.fallback);
    case "submitted": {
      const meta: JobMeta = msg.meta;
      const res = await api("POST", "/applications", {
        url: meta.url, company: meta.company, title: meta.title, location: meta.location, ats: meta.ats, jdText: meta.jdText,
      });
      chrome.runtime.sendMessage({ type: "applicationRecorded", tabId: sender.tab?.id, meta, res }).catch(() => {});
      return res;
    }
  }
}

chrome.runtime.onMessage.addListener((msg: BackgroundRequest, sender, sendResponse) => {
  if (!msg || !("type" in msg) || !["api", "resume", "jobMeta", "submitted"].includes(msg.type)) return false;
  handle(msg, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
  return true; // async
});
