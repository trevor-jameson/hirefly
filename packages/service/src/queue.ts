import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { jobs, type DB } from "@cjs/core";

/**
 * Minimal review queue for discovered jobs (a slice of Phase 8). Lists triage-passed jobs that
 * aren't dismissed or applied; Queue / Dismiss set `jobs.status`. Served same-origin, no build step.
 */

const SetStatus = z.object({ status: z.enum(["new", "queued", "dismissed"]) });

export function registerQueue(app: FastifyInstance, db: DB) {
  app.get("/jobs/queue", async () =>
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
      .where(and(eq(jobs.triage, "passed"), inArray(jobs.status, ["new", "queued"])))
      .orderBy(desc(jobs.discoveredAt))
      .limit(500)
      .all(),
  );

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
</style></head>
<body>
<h1>Job queue</h1><div class="sub" id="sub">Loading…</div>
<div class="filters"><label><input type="checkbox" id="onlyQueued"> Queued only</label></div>
<table><thead><tr><th>Role</th><th>Location</th><th>Pay</th><th>Found</th><th></th></tr></thead><tbody id="rows"></tbody></table>
<script>
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (n) => n ? "$" + Math.round(n / 1000) + "k" : "";
const ago = (t) => { const h = (Date.now() - new Date(t)) / 36e5; return h < 1 ? "just now" : h < 24 ? Math.floor(h) + "h ago" : Math.floor(h / 24) + "d ago"; };
let jobs = [];
async function load() {
  jobs = await (await fetch("/jobs/queue")).json();
  render();
}
function render() {
  const only = document.getElementById("onlyQueued").checked;
  const list = jobs.filter((j) => !only || j.status === "queued");
  document.getElementById("sub").textContent = jobs.length + " to review, " + jobs.filter((j) => j.status === "queued").length + " queued";
  document.getElementById("rows").innerHTML = list.map((j) => \`
    <tr class="\${j.status}" data-id="\${j.id}">
      <td class="t"><a href="\${esc(j.url)}" target="_blank" rel="noopener">\${esc(j.title)}</a><br>\${esc(j.company)}<div class="why">\${esc(j.triageReason)}</div></td>
      <td>\${esc(j.location)}</td>
      <td class="num">\${j.compMax ? money(j.compMin) + (j.compMin !== j.compMax ? "–" + money(j.compMax) : "") : ""}</td>
      <td class="num">\${ago(j.discoveredAt)}</td>
      <td class="num">\${j.status === "queued" ? '<button data-s="new">Unqueue</button>' : '<button data-s="queued">Queue</button>'}<button data-s="dismissed">Dismiss</button></td>
    </tr>\`).join("");
}
document.getElementById("rows").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const id = Number(b.closest("tr").dataset.id), status = b.dataset.s;
  const r = await fetch("/jobs/" + id + "/status", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }) });
  if (!r.ok) return alert("Update failed: " + r.status);
  if (status === "dismissed") jobs = jobs.filter((j) => j.id !== id); else jobs.find((j) => j.id === id).status = status;
  render();
});
document.getElementById("onlyQueued").addEventListener("change", render);
load();
</script></body></html>`;
