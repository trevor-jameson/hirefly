import { and, eq, inArray } from "drizzle-orm";
import { dedupeKey, discoveryRuns, jobs, type DB, type Job } from "@cjs/core";
import type { DiscoveryConfig } from "./config.js";
import { applyRules, type RuleResult } from "./rules.js";
import { triage, type TriageInput } from "./triage.js";
import type { LlmFn, RawPosting, Source } from "./types.js";

/**
 * One sweep: fetch each source → drop postings already known → rules → store → Haiku triage on
 * everything still `pending` (this run's survivors plus any a previous run couldn't finish).
 * Rule-rejected postings are stored as `rejected` so repeat alerts don't re-evaluate them.
 */

export interface RunOptions {
  db: DB;
  sources: Source[];
  cfg: DiscoveryConfig;
  llm: LlmFn;
  dryRun?: boolean;
  skipTriage?: boolean;
  now?: Date;
  log?: (msg: string) => void;
}

export interface Evaluated {
  posting: RawPosting;
  rules: RuleResult;
  triage?: { reject: boolean; reason: string };
}

export interface SourceSummary {
  source: string;
  fetched: number;
  inserted: number;
  passed: number;
  rejected: number;
  pending: number;
  error?: string;
  /** Dry run only: every new posting with its verdicts. */
  evaluated?: Evaluated[];
}

export interface RunSummary {
  sources: SourceSummary[];
  /** Jobs that passed triage in this run, best first. */
  newMatches: Job[];
}

function isKnown(db: DB, p: RawPosting, key: string): boolean {
  if (p.externalId) {
    const byId = db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.source, p.source), eq(jobs.externalId, p.externalId))).get();
    if (byId) return true;
  }
  return !!db.select({ id: jobs.id }).from(jobs).where(eq(jobs.dedupeKey, key)).get();
}

/** New postings only, deduped against the DB and within the batch. */
export function freshPostings(db: DB, postings: RawPosting[]): { posting: RawPosting; key: string }[] {
  const seen = new Set<string>();
  const out: { posting: RawPosting; key: string }[] = [];
  for (const p of postings) {
    const key = dedupeKey(p.company, p.title, p.location);
    const idKey = p.externalId ? `${p.source}#${p.externalId}` : null;
    if (seen.has(key) || (idKey && seen.has(idKey)) || isKnown(db, p, key)) continue;
    seen.add(key);
    if (idKey) seen.add(idKey);
    out.push({ posting: p, key });
  }
  return out;
}

const toTriageInput = (j: Job): TriageInput => ({
  title: j.title,
  company: j.companyName,
  location: j.location,
  salary: j.compMax ? `$${j.compMin ?? j.compMax}-$${j.compMax}/yr` : null,
  jdText: j.jdText,
});

async function triagePending(db: DB, llm: LlmFn, source: string): Promise<{ passed: Job[]; rejected: number; pending: number }> {
  const pending = db.select().from(jobs).where(and(eq(jobs.source, source), eq(jobs.triage, "pending"))).all();
  if (!pending.length) return { passed: [], rejected: 0, pending: 0 };
  const verdicts = await triage(pending.map(toTriageInput), llm);
  const passed: Job[] = [];
  let rejected = 0;
  pending.forEach((job, i) => {
    const v = verdicts.get(i);
    if (!v) return;
    const reason = v.reject ? `triage: ${v.flags.join(", ") || "reject"} — ${v.reason}` : v.reason;
    db.update(jobs).set({ triage: v.reject ? "rejected" : "passed", triageReason: reason }).where(eq(jobs.id, job.id)).run();
    if (v.reject) rejected++;
    else passed.push({ ...job, triage: "passed", triageReason: reason });
  });
  return { passed, rejected, pending: pending.length - passed.length - rejected };
}

async function runSource(o: RunOptions, source: Source, now: Date, log: (m: string) => void): Promise<{ summary: SourceSummary; matches: Job[] }> {
  const { db, cfg, llm } = o;
  const summary: SourceSummary = { source: source.id, fetched: 0, inserted: 0, passed: 0, rejected: 0, pending: 0 };
  const runId = o.dryRun ? null : db.insert(discoveryRuns).values({ source: source.id, startedAt: now }).returning({ id: discoveryRuns.id }).get().id;
  let matches: Job[] = [];

  try {
    const batch = await source.fetch({ db, llm, now, log });
    summary.fetched = batch.postings.length;
    const fresh = freshPostings(db, batch.postings).map((f) => ({ ...f, rules: applyRules(f.posting, cfg) }));

    if (o.dryRun) {
      const evaluated: Evaluated[] = fresh.map((f) => ({ posting: f.posting, rules: f.rules }));
      const survivors = evaluated.filter((e) => e.rules.pass);
      if (!o.skipTriage && survivors.length) {
        const v = await triage(survivors.map((e) => e.posting), llm);
        survivors.forEach((e, i) => {
          const t = v.get(i);
          if (t) e.triage = { reject: t.reject, reason: t.reason };
        });
      }
      summary.evaluated = evaluated;
      summary.inserted = fresh.length;
      summary.passed = evaluated.filter((e) => e.rules.pass && e.triage && !e.triage.reject).length;
      summary.rejected = evaluated.filter((e) => !e.rules.pass || e.triage?.reject).length;
      summary.pending = fresh.length - summary.passed - summary.rejected;
      return { summary, matches };
    }

    const ids: number[] = [];
    for (const { posting: p, key, rules } of fresh) {
      const row = db
        .insert(jobs)
        .values({
          source: p.source,
          externalId: p.externalId ?? null,
          companyName: p.company,
          title: p.title,
          location: p.location ?? null,
          workMode: rules.workMode,
          url: p.url,
          jdText: p.jdText ?? null,
          compMin: rules.salary?.min ?? null,
          compMax: rules.salary?.max ?? null,
          postedAt: p.postedAt && !isNaN(+p.postedAt) ? p.postedAt : null,
          discoveredAt: now,
          dedupeKey: key,
          triage: rules.pass ? "pending" : "rejected",
          triageReason: rules.pass ? null : `rules: ${rules.reason}`,
          status: "new",
        })
        .onConflictDoNothing()
        .returning({ id: jobs.id })
        .get();
      if (row) ids.push(row.id);
      if (row && !rules.pass) summary.rejected++;
    }
    summary.inserted = ids.length;
    batch.commit();

    if (!o.skipTriage) {
      const t = await triagePending(db, llm, source.id);
      summary.rejected += t.rejected;
      summary.pending = t.pending;
      matches = t.passed;
      summary.passed = matches.length;
    } else {
      summary.pending = db.select({ id: jobs.id }).from(jobs).where(and(inArray(jobs.id, ids.length ? ids : [-1]), eq(jobs.triage, "pending"))).all().length;
    }
  } catch (e) {
    summary.error = e instanceof Error ? e.message : String(e);
    log(`${source.id}: ERROR ${summary.error}`);
  } finally {
    if (runId !== null) {
      db.update(discoveryRuns)
        .set({ finishedAt: new Date(), fetched: summary.fetched, inserted: summary.inserted, passed: summary.passed, rejected: summary.rejected, error: summary.error ?? null })
        .where(eq(discoveryRuns.id, runId))
        .run();
    }
  }
  return { summary, matches };
}

/** NYC above DC at equal footing (user preference), then hybrid before onsite, then newest. */
function rank(a: Job, b: Job): number {
  const metro = (j: Job) => (/new york|nyc|brooklyn|manhattan/i.test(j.location ?? "") ? 0 : 1);
  const mode = (j: Job) => (j.workMode === "hybrid" ? 0 : 1);
  return metro(a) - metro(b) || mode(a) - mode(b) || +(b.postedAt ?? 0) - +(a.postedAt ?? 0);
}

export async function runDiscovery(o: RunOptions): Promise<RunSummary> {
  const now = o.now ?? new Date();
  const log = o.log ?? (() => {});
  const sources: SourceSummary[] = [];
  const newMatches: Job[] = [];
  for (const s of o.sources) {
    const { summary, matches } = await runSource(o, s, now, log);
    sources.push(summary);
    newMatches.push(...matches);
  }
  return { sources, newMatches: newMatches.sort(rank) };
}
