import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, count, desc, eq, inArray, isNull, max } from "drizzle-orm";
import { discoveryInbox, jobs, loadSavedSearches, type DB, type SavedSearch } from "@cjs/core";
import { NAV, NAV_CSS } from "./pipeline.js";

/**
 * Minimal review queue for discovered jobs (a slice of Phase 8). Lists triage-passed jobs that
 * aren't dismissed or applied; Queue / Dismiss set `jobs.status`. Above it, the saved searches per
 * board with the push inbox's state. Served same-origin, no build step.
 */

const SetStatus = z.object({ status: z.enum(["new", "queued", "dismissed"]) });

export interface BoardSearches {
  board: string;
  searches: SavedSearch[];
  /** Inbox rows not yet processed by `pnpm discovery`. */
  waiting: number;
  /** When the collector last posted a row for this board (consumed or not). */
  lastReceivedAt: Date | null;
}

/** Saved searches grouped by board, plus every board that has inbox rows but no saved search. */
export function savedSearchesByBoard(db: DB, configFile?: string): BoardSearches[] {
  const searches = loadSavedSearches(configFile);
  const stats = new Map(
    db
      .select({ board: discoveryInbox.source, total: count(), last: max(discoveryInbox.receivedAt) })
      .from(discoveryInbox)
      .groupBy(discoveryInbox.source)
      .all()
      .map((r) => [r.board, { last: r.last, waiting: 0 }]),
  );
  for (const r of db
    .select({ board: discoveryInbox.source, n: count() })
    .from(discoveryInbox)
    .where(isNull(discoveryInbox.consumedAt))
    .groupBy(discoveryInbox.source)
    .all())
    stats.get(r.board)!.waiting = r.n;

  const boards = [...new Set([...searches.map((s) => s.board), ...stats.keys()])];
  return boards.map((board) => ({
    board,
    searches: searches.filter((s) => s.board === board),
    waiting: stats.get(board)?.waiting ?? 0,
    lastReceivedAt: stats.get(board)?.last ?? null,
  }));
}

export function registerQueue(app: FastifyInstance, db: DB, opts: { discoveryConfig?: string } = {}) {
  app.get("/discovery/searches", async () => ({ boards: savedSearchesByBoard(db, opts.discoveryConfig) }));

  // `?view=dismissed` lists dismissed jobs instead, so they can be restored.
  app.get("/jobs/queue", async (req) => {
    const { view } = z.object({ view: z.enum(["review", "dismissed"]).default("review") }).parse(req.query);
    return (
    db
      .select({
        id: jobs.id,
        source: jobs.source,
        company: jobs.companyName,
        title: jobs.title,
        location: jobs.location,
        workMode: jobs.workMode,
        url: jobs.url,
        compMin: jobs.compMin,
        compMax: jobs.compMax,
        postedAt: jobs.postedAt,
        discoveredAt: jobs.discoveredAt,
        triageReason: jobs.triageReason,
        status: jobs.status,
      })
      .from(jobs)
      .where(and(eq(jobs.triage, "passed"), view === "dismissed" ? eq(jobs.status, "dismissed") : inArray(jobs.status, ["new", "queued"])))
      .orderBy(desc(jobs.discoveredAt))
      .limit(500)
      .all()
    );
  });

  app.post("/jobs/:id/status", async (req, reply) => {
    const { id } = z.object({ id: z.coerce.number().int() }).parse(req.params);
    const { status } = SetStatus.parse(req.body);
    const r = db.update(jobs).set({ status }).where(eq(jobs.id, id)).run();
    if (!r.changes) return reply.status(404).send({ error: "no such job" });
    return { id, status };
  });

  app.get("/queue", async (_req, reply) => reply.type("text/html; charset=utf-8").send(QUEUE_HTML));
}

const QUEUE_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Job queue</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.4 -apple-system, system-ui, sans-serif; }
  body { margin: 24px auto; max-width: 1100px; padding: 0 16px; }
  h1 { font-size: 18px; margin: 0 0 4px; } .sub { color: GrayText; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, transparent); vertical-align: top; }
  th { font-weight: 600; font-size: 12px; color: GrayText; }
  td.t a { font-weight: 600; text-decoration: none; } td.t a:hover { text-decoration: underline; }
  .why { color: GrayText; font-size: 12px; } .num { white-space: nowrap; font-variant-numeric: tabular-nums; }
  tr.queued td.t::before { content: "★ "; color: #c80; }
  button { font: inherit; padding: 2px 8px; margin-right: 4px; cursor: pointer; }
  .filters { margin-bottom: 12px; } .filters label { margin-right: 12px; }
  #searches { margin-bottom: 20px; } #searches h2 { font-size: 14px; margin: 0 0 6px; }
  .board { margin-bottom: 10px; } .board b { margin-right: 8px; } .board a { margin-right: 12px; }
  .board .meta { color: GrayText; font-size: 12px; } .board .wait { color: #c80; }
  code { font: 12px ui-monospace, monospace; }
  ${NAV_CSS}
</style></head>
<body>
${NAV}
<section id="searches"><h2>Searches</h2><div id="boards">Loading…</div></section>
<h1>Job queue</h1><div class="sub" id="sub">Loading…</div>
<div class="filters"><label><input type="checkbox" id="onlyQueued"> Queued only</label><label><input type="checkbox" id="showDismissed"> Dismissed</label></div>
<table><thead><tr><th>Role</th><th>Location</th><th>Pay</th><th>Found</th><th></th></tr></thead><tbody id="rows"></tbody></table>
<script>
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const href = (u) => esc(/^https?:\\/\\//i.test(String(u ?? "")) ? u : "#");
const money = (n) => n ? "$" + Math.round(n / 1000) + "k" : "";
const ago = (t) => { const h = (Date.now() - new Date(t)) / 36e5; return h < 1 ? "just now" : h < 24 ? Math.floor(h) + "h ago" : Math.floor(h / 24) + "d ago"; };
let jobs = [];
async function loadSearches() {
  const { boards } = await (await fetch("/discovery/searches")).json();
  document.getElementById("boards").innerHTML = boards.map((b) => \`
    <div class="board"><b>\${esc(b.board)}</b>
      \${b.searches.map((s) => \`<a href="\${href(s.url)}" target="_blank" rel="noopener">\${esc(s.label)}</a>\`).join("")}
      <div class="meta">\${b.lastReceivedAt ? "Last collected " + ago(b.lastReceivedAt) : "Never collected"}\${
        b.waiting ? \` · <span class="wait">\${b.waiting} waiting: run <code>pnpm discovery</code></span>\` : ""}</div>
    </div>\`).join("") || "No saved searches.";
}
const dismissedView = () => document.getElementById("showDismissed").checked;
async function load() {
  jobs = await (await fetch("/jobs/queue" + (dismissedView() ? "?view=dismissed" : ""))).json();
  render();
}
function render() {
  const only = document.getElementById("onlyQueued").checked;
  const dis = dismissedView();
  document.getElementById("onlyQueued").disabled = dis;
  const list = jobs.filter((j) => dis || !only || j.status === "queued");
  document.getElementById("sub").textContent = dis ? jobs.length + " dismissed" : jobs.length + " to review, " + jobs.filter((j) => j.status === "queued").length + " queued";
  document.getElementById("rows").innerHTML = list.map((j) => \`
    <tr class="\${j.status}" data-id="\${j.id}">
      <td class="t"><a href="\${href(j.url)}" target="_blank" rel="noopener">\${esc(j.title)}</a><br>\${esc(j.company)}<div class="why">\${esc(j.triageReason)}</div></td>
      <td>\${esc(j.location)}</td>
      <td class="num">\${j.compMax ? money(j.compMin) + (j.compMin !== j.compMax ? "–" + money(j.compMax) : "") : ""}</td>
      <td class="num">\${ago(j.discoveredAt)}</td>
      <td class="num">\${j.status === "dismissed" ? '<button data-s="new">Restore</button>' : (j.status === "queued" ? '<button data-s="new">Unqueue</button>' : '<button data-s="queued">Queue</button>') + '<button data-s="applied">Mark applied</button><button data-s="dismissed">Dismiss</button>'}</td>
    </tr>\`).join("");
}
document.getElementById("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = Number(b.closest("tr").dataset.id), status = b.dataset.s;
  const r = status === "applied"
    ? await fetch("/jobs/" + id + "/apply", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
    : await fetch("/jobs/" + id + "/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
  if (!r.ok) return alert("Update failed: " + r.status);
  if (status === "dismissed" || status === "applied" || dismissedView()) jobs = jobs.filter((j) => j.id !== id); else jobs.find((j) => j.id === id).status = status;
  render();
});
document.getElementById("onlyQueued").addEventListener("change", render);
document.getElementById("showDismissed").addEventListener("change", load);
loadSearches();
load();
</script></body></html>`;
