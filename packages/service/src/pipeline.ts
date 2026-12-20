import type { FastifyInstance } from "fastify";
import { APP_STATUS, type DB } from "@cjs/core";

/**
 * Pipeline board (Phase 8): queued leads → applied → screen → interview → offer, plus a closed
 * group. The page only renders; data and mutations go through the JSON routes in applications.ts
 * (`GET /pipeline/data`, `POST /jobs/:id/apply`, `POST /applications/:id/status|undo`) and
 * queue.ts (`POST /jobs/:id/status`). Served same-origin, no build step.
 */
export function registerPipeline(app: FastifyInstance, _db: DB) {
  app.get("/pipeline", async (_req, reply) => reply.type("text/html; charset=utf-8").send(PIPELINE_HTML));
}

export const NAV = `<nav class="nav"><a href="/queue">Queue</a><a href="/pipeline">Pipeline</a></nav>`;
export const NAV_CSS = `.nav { margin-bottom: 12px; } .nav a { margin-right: 12px; }`;

const PIPELINE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Pipeline</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.4 -apple-system, system-ui, sans-serif; }
  body { margin: 24px auto; max-width: 1400px; padding: 0 16px; }
  h1 { font-size: 18px; margin: 0 0 4px; } .sub { color: GrayText; margin-bottom: 16px; }
  ${NAV_CSS}
  .board { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; align-items: start; }
  .col h2, #closed summary { font-size: 12px; font-weight: 600; color: GrayText; margin: 0 0 6px; }
  .card { border: 1px solid color-mix(in srgb, CanvasText 12%, transparent); border-radius: 6px; padding: 8px; margin-bottom: 8px; }
  .card a.t { font-weight: 600; text-decoration: none; } .card a.t:hover { text-decoration: underline; }
  .meta { color: GrayText; font-size: 12px; } .acts { margin-top: 6px; }
  .empty { color: GrayText; font-size: 12px; }
  button, select { font: inherit; padding: 2px 8px; margin-right: 4px; cursor: pointer; }
  details.hist { margin-top: 4px; font-size: 12px; } details.hist ul { margin: 4px 0 0; padding-left: 16px; }
  #closed { margin-top: 20px; } #closed summary { cursor: pointer; font-size: 14px; }
  #closed .cards { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
</style></head>
<body>
${NAV}
<h1>Pipeline</h1><div class="sub" id="sub">Loading…</div>
<div class="board" id="board"></div>
<details id="closed"><summary>Closed (0)</summary><div class="cards" id="closedCards"></div></details>
<script>
const STATUSES = ${JSON.stringify(APP_STATUS)};
const CLOSED = ["rejected", "withdrawn", "ghosted"];
const COLS = [["queued", "Queued"], ["applied", "Applied"], ["screen", "Screen"], ["interview", "Interview"], ["offer", "Offer"]];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const href = (u) => esc(/^https?:\\/\\//i.test(String(u ?? "")) ? u : "#");
const ago = (t) => { if (t == null) return ""; const h = (Date.now() - new Date(t)) / 36e5; return isNaN(h) ? "" : h < 1 ? "just now" : h < 24 ? Math.floor(h) + "h ago" : Math.floor(h / 24) + "d ago"; };
const day = (t) => { const d = new Date(t); return isNaN(d) ? "" : d.toLocaleDateString(); };
const post = (url, body) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const openHist = new Set();
let data = { leads: [], applications: [] };

async function load() {
  const r = await fetch("/pipeline/data");
  if (!r.ok) return alert("Load failed: " + r.status);
  data = await r.json();
  render();
}
const head = (x) => \`<a class="t" href="\${href(x.url)}" target="_blank" rel="noopener">\${esc(x.title)}</a><br>\${esc(x.company)}\`;
function leadCard(l) {
  return \`<div class="card" data-job="\${esc(l.jobId)}">\${head(l)}
    <div class="meta">\${esc([l.location, l.workMode, l.source].filter(Boolean).join(" · "))}</div>
    <div class="meta">found \${ago(l.discoveredAt)}</div>
    <div class="acts"><button data-a="apply">Mark applied</button><button data-a="dismiss">Dismiss</button></div></div>\`;
}
function appCard(a) {
  const id = esc(a.applicationId);
  const age = a.status === "applied" ? "applied " + ago(a.appliedAt) : "updated " + ago(a.lastEventAt ?? a.updatedAt);
  const ev = a.events ?? [];
  return \`<div class="card" data-app="\${id}">\${head(a)}
    <div class="meta">\${esc([a.location, a.source].filter(Boolean).join(" · "))}</div>
    <div class="meta">\${esc(age)}</div>
    \${a.notes ? \`<div class="meta">\${esc(a.notes)}</div>\` : ""}
    <div class="acts"><label>Status <select data-a="status" data-cur="\${esc(a.status)}">\${STATUSES.map((s) =>
      \`<option value="\${s}"\${s === a.status ? " selected" : ""}>\${s}</option>\`).join("")}</select></label>\${
      a.status === "applied" ? '<button data-a="undo">Undo</button>' : ""}</div>
    \${ev.length ? \`<details class="hist" data-hist="\${id}"\${openHist.has(String(a.applicationId)) ? " open" : ""}><summary>History (\${ev.length})</summary><ul>\${
      ev.map((e) => \`<li>\${esc(day(e.occurredAt))}: \${esc(e.summary)}</li>\`).join("")}</ul></details>\` : ""}</div>\`;
}
function render() {
  const apps = data.applications ?? [], leads = data.leads ?? [];
  const by = (s) => apps.filter((a) => a.status === s);
  const closed = apps.filter((a) => CLOSED.includes(a.status));
  document.getElementById("board").innerHTML = COLS.map(([s, name]) => {
    const items = s === "queued" ? leads.map(leadCard) : by(s).map(appCard);
    return \`<section class="col" aria-label="\${name}"><h2>\${name} (\${items.length})</h2>\${items.join("") || '<div class="empty">None</div>'}</section>\`;
  }).join("");
  document.querySelector("#closed summary").textContent = "Closed (" + closed.length + ")";
  document.getElementById("closedCards").innerHTML = closed.map(appCard).join("") || '<div class="empty">None</div>';
  document.getElementById("sub").textContent = COLS.map(([s, name]) => name + " " + (s === "queued" ? leads.length : by(s).length)).join(" · ") + " · Closed " + closed.length;
}

document.body.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  const card = b.closest(".card"), a = b.dataset.a;
  let r;
  if (a === "apply") {
    r = await post("/jobs/" + card.dataset.job + "/apply");
    if (r.ok) { const j = await r.clone().json(); if (j.duplicate) alert("Already applied (matched by " + j.matchedBy + ")"); }
  } else if (a === "dismiss") r = await post("/jobs/" + card.dataset.job + "/status", { status: "dismissed" });
  else if (a === "undo") { if (!confirm("Undo this application? The job goes back to Queued.")) return; r = await post("/applications/" + card.dataset.app + "/undo"); }
  else return;
  if (!r.ok) alert("Update failed: " + r.status);
  load();
});
document.body.addEventListener("change", async (e) => {
  const s = e.target.closest("select[data-a=status]"); if (!s) return;
  const note = prompt("Note for " + s.value + " (optional):", "");
  if (note === null) { s.value = s.dataset.cur; return; }
  const r = await post("/applications/" + s.closest(".card").dataset.app + "/status", note ? { status: s.value, note } : { status: s.value });
  if (!r.ok) alert("Update failed: " + r.status);
  load();
});
document.body.addEventListener("toggle", (e) => {
  const d = e.target; if (!d.dataset || !d.dataset.hist) return;
  d.open ? openHist.add(d.dataset.hist) : openHist.delete(d.dataset.hist);
}, true);
load();
</script></body></html>`;
