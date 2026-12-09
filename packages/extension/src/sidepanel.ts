import type { BackgroundRequest, ContentRequest, FillReport, FlatProfile, JobMeta, ScanResult, ScannedField } from "./types.js";

// ---------- plumbing ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function bg<T>(msg: BackgroundRequest): Promise<T> {
  return new Promise((resolve, reject) =>
    chrome.runtime.sendMessage(msg, (r: { ok: boolean; data?: T; error?: string }) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      r?.ok ? resolve(r.data as T) : reject(new Error(r?.error ?? "no response"));
    }),
  );
}

function tab<T>(tabId: number, msg: ContentRequest): Promise<T> {
  return new Promise((resolve, reject) =>
    chrome.tabs.sendMessage(tabId, msg, (r: { ok: boolean; data?: T; error?: string } | undefined) => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      r?.ok ? resolve(r.data as T) : reject(new Error(r?.error ?? "no response"));
    }),
  );
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props) as HTMLElementTagNameMap[K];
  e.append(...kids);
  return e;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(msg: string) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3500);
}

// ---------- state ----------
interface State {
  tabId: number | null;
  scan: ScanResult | null;
  meta: JobMeta | null;
  jobId: number | null;
  variant: "nyc" | "dc";
  profile: FlatProfile | null;
  drafts: Map<string, { answerId: number; text: string; confidence: number; gaps: string[]; approved: boolean }>;
}
const S: State = { tabId: null, scan: null, meta: null, jobId: null, variant: "nyc", profile: null, drafts: new Map() };

// ---------- service status ----------
async function checkService() {
  const pill = $("svc");
  try {
    await bg({ type: "api", method: "GET", path: "/health" });
    pill.textContent = "service connected";
    pill.className = "pill ok";
    return true;
  } catch {
    pill.textContent = "service offline: run `pnpm service`";
    pill.className = "pill bad";
    return false;
  }
}

// ---------- load ----------
async function load() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  S.tabId = active?.id ?? null;
  S.drafts.clear();
  S.scan = null;
  S.meta = null;
  S.jobId = null;
  render();
  if (S.tabId == null) return;

  await checkService();
  try {
    S.scan = await tab<ScanResult | null>(S.tabId, { type: "scan" });
  } catch {
    S.scan = null; // no content script on this page
  }
  if (!S.scan) return render();

  S.meta = await bg<JobMeta>({ type: "jobMeta", url: S.scan.url, fallback: S.scan.pageMeta });
  try {
    const { variant, profile } = await bg<{ variant: "nyc" | "dc"; profile: FlatProfile }>({
      type: "api",
      method: "GET",
      path: `/profile?location=${encodeURIComponent(S.meta.location ?? "")}`,
    });
    S.variant = variant;
    S.profile = profile;
    const { jobId } = await bg<{ jobId: number }>({
      type: "api",
      method: "POST",
      path: "/jobs/upsert",
      body: { url: S.meta.url, company: S.meta.company || "Unknown", title: S.meta.title || "Unknown", location: S.meta.location, ats: S.meta.ats, jdText: S.meta.jdText },
    });
    S.jobId = jobId;
  } catch (e) {
    toast(`Profile load failed: ${(e as Error).message}`);
  }
  render();
}

async function loadProfileFor(variant: "nyc" | "dc") {
  const r = await bg<{ variant: "nyc" | "dc"; profile: FlatProfile }>({ type: "api", method: "GET", path: `/profile?variant=${variant}` });
  S.variant = r.variant;
  S.profile = r.profile;
}

// ---------- actions ----------
async function fill() {
  if (S.tabId == null || !S.profile) return;
  const btn = $<HTMLButtonElement>("fill");
  btn.disabled = true;
  try {
    const resume = await bg<{ name: string; mime: string; base64: string }>({ type: "resume", variant: S.variant }).catch((e) => {
      toast(`Resume not attached: ${e.message}`);
      return undefined;
    });
    const { report, scan } = await tab<{ report: FillReport; scan: ScanResult }>(S.tabId, { type: "fill", profile: S.profile, variant: S.variant, resume });
    S.scan = scan;
    renderReport(report);
    render(false);
    toast(`Filled ${report.filled.length} field(s)`);
  } catch (e) {
    toast(`Fill failed: ${(e as Error).message}`);
  } finally {
    btn.disabled = false;
  }
}

function currentCompany() {
  return $<HTMLInputElement>("company").value.trim() || S.meta?.company || "Unknown";
}

async function draft(f: ScannedField, card: HTMLElement) {
  const btn = card.querySelector<HTMLButtonElement>(".draft")!;
  btn.disabled = true;
  btn.textContent = "Drafting…";
  try {
    const r = await bg<{ id: number; answer: string; confidence: number; gaps: string[]; cached: boolean }>({
      type: "api",
      method: "POST",
      path: "/answer",
      body: {
        question: f.label,
        company: currentCompany(),
        title: $<HTMLInputElement>("title").value.trim() || S.meta?.title,
        jdText: S.meta?.jdText ?? undefined,
        charLimit: f.maxLength,
        variant: S.variant,
        jobId: S.jobId ?? undefined,
      },
    });
    S.drafts.set(f.id, { answerId: r.id, text: r.answer, confidence: r.confidence, gaps: r.gaps, approved: r.cached });
    card.replaceWith(questionCard(f));
  } catch (e) {
    toast(`Draft failed: ${(e as Error).message}`);
    btn.disabled = false;
    btn.textContent = "Draft";
  }
}

async function insert(f: ScannedField, text: string, approve: boolean) {
  if (S.tabId == null) return;
  const d = S.drafts.get(f.id);
  try {
    if (approve && d) {
      await bg({ type: "api", method: "POST", path: "/answer/approve", body: { id: d.answerId, answer: text } });
      d.approved = true;
      d.text = text;
    }
    await tab(S.tabId, { type: "setText", id: f.id, text });
    toast(approve ? "Approved and inserted" : "Inserted");
    const card = document.querySelector(`[data-fid="${f.id}"]`);
    card?.replaceWith(questionCard(f));
  } catch (e) {
    toast(`Insert failed: ${(e as Error).message}`);
  }
}

// ---------- render ----------
function confClass(c: number) {
  return c >= 0.85 ? "hi" : c >= 0.6 ? "mid" : "lo";
}

function questionCard(f: ScannedField): HTMLElement {
  const d = S.drafts.get(f.id);
  const card = el("div", { className: "q" });
  card.dataset.fid = f.id;
  const label = el("div", { className: "label", title: "Show on page" }, f.label, f.required ? el("span", { className: "req" }, " *") : "");
  label.onclick = () => S.tabId != null && tab(S.tabId, { type: "highlight", id: f.id }).catch(() => {});
  card.append(label);

  const ta = el("textarea", { value: d?.text ?? "", placeholder: "Click Draft, or write your own…" });
  const count = el("span", { className: "count" });
  const updateCount = () => {
    count.textContent = f.maxLength ? `${ta.value.length}/${f.maxLength}` : `${ta.value.length} chars`;
    count.classList.toggle("over", !!f.maxLength && ta.value.length > f.maxLength);
  };
  ta.oninput = updateCount;
  updateCount();
  card.append(ta);

  if (d?.gaps.length) card.append(el("ul", { className: "gaps" }, ...d.gaps.map((g) => el("li", {}, g))));

  const draftBtn = el("button", { className: "draft", textContent: d ? "Redraft" : "Draft" });
  draftBtn.onclick = () => draft(f, card);
  const insBtn = el("button", { textContent: "Insert" });
  insBtn.onclick = () => insert(f, ta.value, false);
  const okBtn = el("button", { textContent: d?.approved ? "✓ Approved" : "Approve & insert" });
  okBtn.disabled = !d;
  okBtn.onclick = () => insert(f, ta.value, true);

  const foot = el("div", { className: "foot" }, draftBtn, insBtn, okBtn);
  if (d) foot.append(el("span", { className: `conf ${confClass(d.confidence)}`, textContent: `${Math.round(d.confidence * 100)}%` }));
  foot.append(count);
  card.append(foot);
  return card;
}

function renderReport(r: FillReport) {
  const ul = $("report");
  ul.replaceChildren(
    ...r.filled.map((x) => reportItem(x.id, `✓ ${x.label}`, "", "done")),
    ...r.skipped.filter((x) => x.reason !== "already filled").map((x) => reportItem(x.id, x.label, x.reason)),
  );
}

function reportItem(id: string, text: string, right: string, cls = "") {
  const li = el("li", { className: cls }, el("span", {}, text), el("span", { className: "r" }, right));
  li.onclick = () => S.tabId != null && tab(S.tabId, { type: "highlight", id }).catch(() => {});
  return li;
}

function render(resetReport = true) {
  const has = !!S.scan;
  $("empty").hidden = has || S.tabId == null;
  $("fillSec").hidden = !has;
  $<HTMLInputElement>("company").value = S.meta?.company ?? "";
  $<HTMLInputElement>("title").value = S.meta?.title ?? "";
  $("meta").textContent = [S.meta?.location, S.meta?.comp, S.meta ? `${S.meta.ats}` : ""].filter(Boolean).join(" · ");
  document.querySelectorAll<HTMLInputElement>("input[name=variant]").forEach((r) => (r.checked = r.value === S.variant));
  if (resetReport) $("report").replaceChildren();

  const fields = S.scan?.fields ?? [];
  const qs = fields.filter((f) => f.key === "question");
  $("qSec").hidden = !qs.length;
  $("questions").replaceChildren(...qs.map(questionCard));

  const attn = fields.filter((f) => !f.filled && (f.key === "unknown" || f.kind === "combobox") && (f.required || f.key === "unknown"));
  $("attnSec").hidden = !attn.length;
  $("attn").replaceChildren(...attn.map((f) => reportItem(f.id, `${f.label || "(unlabeled)"}${f.required ? " *" : ""}`, f.kind)));
}

// ---------- wiring ----------
$("fill").onclick = fill;
$("rescan").onclick = load;
$("draftAll").onclick = async () => {
  const qs = (S.scan?.fields ?? []).filter((f) => f.key === "question" && !S.drafts.has(f.id));
  await Promise.all(
    qs.map((f) => {
      const card = document.querySelector<HTMLElement>(`[data-fid="${f.id}"]`);
      return card ? draft(f, card) : Promise.resolve();
    }),
  );
};
document.querySelectorAll<HTMLInputElement>("input[name=variant]").forEach((r) =>
  r.addEventListener("change", () => loadProfileFor(r.value as "nyc" | "dc").then(() => render(false)).catch((e) => toast(e.message))),
);

chrome.tabs.onActivated.addListener(() => load());
chrome.tabs.onUpdated.addListener((id, info) => {
  if (id === S.tabId && info.status === "complete") load();
});
chrome.runtime.onMessage.addListener((msg: { type?: string; tabId?: number; res?: { duplicate: boolean } }) => {
  if (msg?.type === "applicationRecorded" && msg.tabId === S.tabId) {
    toast(msg.res?.duplicate ? "Application already recorded" : "Application recorded ✓");
  }
});

load();
