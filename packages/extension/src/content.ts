import { adapterFor } from "./adapters/index.js";
import { findById, scanFields } from "./fields.js";
import { fillForm, setNativeValue } from "./fill.js";
import type { BackgroundRequest, ContentRequest, JobMeta, ScanResult } from "./types.js";

/** Runs in every frame of supported ATS pages. Only frames that contain an application form respond. */

/** Per-ATS widget behavior for this frame (Greenhouse embeds run in a greenhouse.io frame). */
const adapter = adapterFor(location.hostname);

function formRoot(): HTMLElement | null {
  const forms = Array.from(document.querySelectorAll("form"));
  let best: HTMLElement | null = null;
  let bestCount = 0;
  for (const f of forms) {
    const n = f.querySelectorAll("input:not([type=hidden]), textarea, select").length;
    if (n > bestCount) {
      best = f;
      bestCount = n;
    }
  }
  if (best && bestCount >= 3) return best;
  // Some ATS builds render without a <form>; fall back to the body if it looks like an application.
  const body = document.body;
  const looksLikeApp = body.querySelector("input[type=file]") && body.querySelector("input[type=email], input[name*=email i], input[id*=email i]");
  return looksLikeApp ? body : null;
}

function pageMeta(): Partial<JobMeta> {
  const h1 = document.querySelector("h1, .posting-headline h2, [class*='jobPostingHeader'] h1")?.textContent?.trim();
  const site = document.querySelector<HTMLMetaElement>("meta[property='og:site_name']")?.content;
  const loc = document.querySelector(".posting-categories .location, .job__location, [class*='location']")?.textContent?.trim();
  const jd = document.querySelector("#content, .job__description, .posting-page .section-wrapper, [class*='descriptionText'], main")?.textContent;
  return {
    url: location.href,
    title: h1 ?? document.title,
    company: site ?? undefined,
    location: loc ?? null,
    jdText: jd ? jd.replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, 15000) : null,
  };
}

function send<T>(msg: BackgroundRequest): Promise<T> {
  return new Promise((resolve, reject) =>
    chrome.runtime.sendMessage(msg, (r: { ok: boolean; data?: T; error?: string }) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      r?.ok ? resolve(r.data as T) : reject(new Error(r?.error ?? "no response"));
    }),
  );
}

function b64ToFile(r: { name: string; mime: string; base64: string }): File {
  const bin = atob(r.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], r.name, { type: r.mime });
}

function scan(): ScanResult | null {
  const root = formRoot();
  if (!root) return null;
  return { url: location.href, fields: scanFields(root, document, adapter), pageMeta: pageMeta() };
}

chrome.runtime.onMessage.addListener((msg: ContentRequest, _sender, sendResponse) => {
  const root = formRoot();
  const isTop = window === window.top;

  if (!root) {
    // Let a framed form (e.g. Greenhouse embed) answer first; the top frame reports "no form" after a beat.
    if (isTop && msg.type === "scan") {
      setTimeout(() => sendResponse({ ok: true, data: null }), 600);
      return true;
    }
    return false;
  }

  switch (msg.type) {
    case "scan":
      sendResponse({ ok: true, data: scan() });
      return false;
    case "fill": {
      fillForm(() => scanFields(root, document, adapter), msg.profile, msg.variant, msg.resume ? b64ToFile(msg.resume) : null, root, adapter)
        // React may re-render; rescan after a tick so the panel sees the final state.
        .then((report) => setTimeout(() => sendResponse({ ok: true, data: { report, scan: scan() } }), 150))
        .catch((e: Error) => sendResponse({ ok: false, error: e.message }));
      return true;
    }
    case "setText": {
      const el = findById(msg.id, root)[0] as HTMLInputElement | HTMLTextAreaElement | undefined;
      if (!el) sendResponse({ ok: false, error: "field not found" });
      else {
        setNativeValue(el, msg.text);
        sendResponse({ ok: true, data: true });
      }
      return false;
    }
    case "highlight": {
      const el = findById(msg.id, root)[0];
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        const prev = el.style.outline;
        el.style.outline = "3px solid #f59e0b";
        setTimeout(() => (el.style.outline = prev), 1500);
      }
      sendResponse({ ok: true, data: !!el });
      return false;
    }
  }
  return false;
});

// Record the application when the user clicks submit. Idempotent server-side, so retries after
// validation errors are harmless.
let recorded = false;
document.addEventListener(
  "click",
  (e) => {
    if (recorded) return;
    const root = formRoot();
    const btn = (e.target as Element | null)?.closest("button, input[type=submit]");
    if (!root || !btn || !root.contains(btn)) return;
    const label = (btn.textContent || (btn as HTMLInputElement).value || "").trim();
    const isSubmit = (btn as HTMLButtonElement).type === "submit" || /submit/i.test(label);
    if (!isSubmit || !/submit|apply/i.test(label)) return;
    recorded = true;
    send<JobMeta>({ type: "jobMeta", url: location.href, fallback: pageMeta() })
      .then((meta) => send({ type: "submitted", meta }))
      .catch((err) => {
        recorded = false;
        console.warn("[cjs] failed to record application", err);
      });
  },
  true,
);
