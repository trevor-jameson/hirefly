import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { APP_STATUS, applications, atsJobKey, dedupeKey, events, jobs, type Application, type DB, type Job } from "@cjs/core";

/**
 * Application tracking: recording an application (from the autofill extension's submit click or the
 * queue's "Mark applied"), status changes, undoing a false submit, and the pipeline board's data.
 * Every status change, including the initial "applied", is a `status_change` event with
 * `sourceRef` null, so the events table is the application's history.
 *
 * Linking a submit to its job: the extension only knows the ATS page (URL, company, title), and a
 * board's company name often differs from the ATS page's ("Careers at KKR"), so `atsJobKey` of the
 * URL is tried before `dedupeKey`. Otherwise the discovered job is missed and a duplicate is made.
 *
 * Dates in responses are epoch milliseconds (numbers), never ISO strings.
 */

const SOURCES_FROM_ATS = { greenhouse: "greenhouse", lever: "lever", ashby: "ashby" } as const;

export const JobUpsert = z.object({
  url: z.string().url(),
  company: z.string().min(1),
  title: z.string().min(1),
  location: z.string().nullish(),
  ats: z.enum(["greenhouse", "lever", "ashby", "other"]).default("other"),
  jdText: z.string().nullish(),
});
export type JobUpsert = z.infer<typeof JobUpsert>;

/** Find a job by `dedupeKey`, else insert it (queued, triage passed: the user chose it). */
/** Same posting by ATS key, else `dedupeKey`, else a new job (`POST /jobs/upsert`, side panel). */
export function upsertJob(db: DB, j: JobUpsert): number {
  return resolveJob(db, j).jobId;
}

function resolveByDedupe(db: DB, j: JobUpsert): number | null {
  const existing = db.select({ id: jobs.id }).from(jobs).where(eq(jobs.dedupeKey, dedupeKey(j.company, j.title, j.location))).get();
  if (!existing) return null;
  if (j.jdText) db.update(jobs).set({ jdText: j.jdText }).where(eq(jobs.id, existing.id)).run();
  return existing.id;
}

function insertJob(db: DB, j: JobUpsert): number {
  return db
    .insert(jobs)
    .values({
      source: j.ats === "other" ? "manual" : SOURCES_FROM_ATS[j.ats],
      companyName: j.company,
      title: j.title,
      location: j.location ?? null,
      url: j.url,
      applyUrl: j.url,
      jdText: j.jdText ?? null,
      dedupeKey: dedupeKey(j.company, j.title, j.location),
      triage: "passed",
      status: "queued",
    })
    .returning({ id: jobs.id })
    .get().id;
}

/**
 * The stored job whose `url` or `applyUrl` is the same ATS posting as `url`, or null. Prefers a
 * triage-passed job, then the oldest (the discovered original). A full scan: the table is small.
 */
export function findJobByAtsKey(db: DB, url: string): number | null {
  const key = atsJobKey(url);
  if (!key) return null;
  const rows = db.select({ id: jobs.id, url: jobs.url, applyUrl: jobs.applyUrl, triage: jobs.triage }).from(jobs).orderBy(jobs.id).all();
  const hits = rows.filter((r) => atsJobKey(r.url) === key || (r.applyUrl != null && atsJobKey(r.applyUrl) === key));
  return (hits.find((r) => r.triage === "passed") ?? hits[0])?.id ?? null;
}

export type MatchedBy = "id" | "ats" | "dedupe" | "new";

/** (a) `jobId` if it exists, (b) same ATS posting, (c) `dedupeKey`, (d) a new job. */
export function resolveJob(db: DB, body: JobUpsert & { jobId?: number }): { jobId: number; matchedBy: MatchedBy } {
  if (body.jobId != null && db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, body.jobId)).get()) {
    return { jobId: body.jobId, matchedBy: "id" };
  }
  const byAts = findJobByAtsKey(db, body.url);
  if (byAts != null) {
    if (body.jdText) db.update(jobs).set({ jdText: body.jdText }).where(and(eq(jobs.id, byAts), isNull(jobs.jdText))).run();
    return { jobId: byAts, matchedBy: "ats" };
  }
  const byKey = resolveByDedupe(db, body);
  if (byKey != null) return { jobId: byKey, matchedBy: "dedupe" };
  return { jobId: insertJob(db, body), matchedBy: "new" };
}

/**
 * Record an application for a job, once: if the job already has one, it is returned with
 * `duplicate: true`. A new one marks the job applied and logs the initial status_change event.
 */
export function applyToJob(db: DB, jobId: number, via: "extension" | "manual", note?: string): { applicationId: number; duplicate: boolean } {
  return db.transaction((tx) => {
    const dup = tx.select({ id: applications.id }).from(applications).where(eq(applications.jobId, jobId)).orderBy(desc(applications.appliedAt)).get();
    if (dup) return { applicationId: dup.id, duplicate: true };
    const app = tx.insert(applications).values({ jobId, notes: note ?? null }).returning({ id: applications.id }).get();
    tx.update(jobs).set({ status: "applied" }).where(eq(jobs.id, jobId)).run();
    tx.insert(events)
      .values({ applicationId: app.id, type: "status_change", summary: "applied", payload: { from: null, to: "applied", via, ...(note ? { note } : {}) } })
      .run();
    return { applicationId: app.id, duplicate: false };
  });
}

export const ApplicationPost = JobUpsert.extend({ jobId: z.number().int().optional() });
export const ManualApply = z.object({ note: z.string().max(5000).optional() }).nullish();
export const StatusChange = z.object({ status: z.enum(APP_STATUS), note: z.string().max(5000).optional() });
const IdParam = z.object({ id: z.coerce.number().int() });

/** Application as returned by the status route (dates as epoch ms). */
export interface ApplicationOut {
  id: number;
  jobId: number;
  status: Application["status"];
  appliedAt: number;
  updatedAt: number;
  notes: string | null;
}

const outApp = (a: Application): ApplicationOut => ({ ...a, appliedAt: a.appliedAt.getTime(), updatedAt: a.updatedAt.getTime() });

export function changeStatus(
  db: DB,
  id: number,
  { status, note }: z.infer<typeof StatusChange>,
): { changed: false; application: ApplicationOut } | { changed: true; application: ApplicationOut } | null {
  return db.transaction((tx) => {
    const cur = tx.select().from(applications).where(eq(applications.id, id)).get();
    if (!cur) return null;
    if (cur.status === status) return { changed: false as const, application: outApp(cur) };
    const notes = note ? (cur.notes ? `${cur.notes}\n${note}` : note) : cur.notes;
    const updated = tx.update(applications).set({ status, updatedAt: new Date(), notes }).where(eq(applications.id, id)).returning().get();
    tx.insert(events)
      .values({ applicationId: id, type: "status_change", summary: `${cur.status} → ${status}`, payload: { from: cur.status, to: status, note: note ?? null } })
      .run();
    return { changed: true as const, application: outApp(updated) };
  });
}

/** Remove a falsely recorded application and its events; the job goes back to the queue. */
export function undoApplication(db: DB, id: number): { jobId: number } | null {
  return db.transaction((tx) => {
    const cur = tx.select({ jobId: applications.jobId }).from(applications).where(eq(applications.id, id)).get();
    if (!cur) return null;
    tx.delete(events).where(eq(events.applicationId, id)).run();
    tx.delete(applications).where(eq(applications.id, id)).run();
    tx.update(jobs).set({ status: "queued" }).where(eq(jobs.id, cur.jobId)).run();
    return { jobId: cur.jobId };
  });
}

/** A queued job with no application yet. */
export interface Lead {
  jobId: number;
  company: string;
  title: string;
  location: string | null;
  url: string;
  source: string;
  workMode: Job["workMode"];
  discoveredAt: number;
}

export interface AppRow {
  applicationId: number;
  jobId: number;
  company: string;
  title: string;
  location: string | null;
  url: string;
  source: string;
  status: Application["status"];
  appliedAt: number;
  updatedAt: number;
  notes: string | null;
  /** Newest event's time, or null if the application has none. */
  lastEventAt: number | null;
  /** Newest first, at most 10. */
  events: { summary: string; occurredAt: number }[];
}

export function pipelineData(db: DB): { leads: Lead[]; applications: AppRow[] } {
  const appRows = db
    .select({ a: applications, j: jobs })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .orderBy(desc(applications.updatedAt), desc(applications.id))
    .all();
  const appliedJobIds = new Set(appRows.map((r) => r.a.jobId));

  const leads = db
    .select()
    .from(jobs)
    .where(eq(jobs.status, "queued"))
    .orderBy(desc(jobs.discoveredAt), desc(jobs.id))
    .all()
    .filter((j) => !appliedJobIds.has(j.id))
    .map((j) => ({
      jobId: j.id,
      company: j.companyName,
      title: j.title,
      location: j.location,
      url: j.url,
      source: j.source,
      workMode: j.workMode,
      discoveredAt: j.discoveredAt.getTime(),
    }));

  const ids = appRows.map((r) => r.a.id);
  const evs = ids.length
    ? db
        .select({ applicationId: events.applicationId, summary: events.summary, occurredAt: events.occurredAt })
        .from(events)
        .where(inArray(events.applicationId, ids))
        .orderBy(desc(events.occurredAt), desc(events.id))
        .all()
    : [];
  const byApp = new Map<number, { summary: string; occurredAt: number }[]>();
  for (const e of evs) {
    const list = byApp.get(e.applicationId!) ?? [];
    list.push({ summary: e.summary, occurredAt: e.occurredAt.getTime() });
    byApp.set(e.applicationId!, list);
  }

  return {
    leads,
    applications: appRows.map(({ a, j }) => {
      const history = byApp.get(a.id) ?? [];
      return {
        applicationId: a.id,
        jobId: j.id,
        company: j.companyName,
        title: j.title,
        location: j.location,
        url: j.url,
        source: j.source,
        status: a.status,
        appliedAt: a.appliedAt.getTime(),
        updatedAt: a.updatedAt.getTime(),
        notes: a.notes,
        lastEventAt: history[0]?.occurredAt ?? null,
        events: history.slice(0, 10),
      };
    }),
  };
}

export function registerApplications(app: FastifyInstance, db: DB) {
  // The autofill extension posts here on a submit click: `{ url, company, title, location, ats, jdText }`.
  app.post("/applications", async (req) => {
    const body = ApplicationPost.parse(req.body);
    const { jobId, matchedBy } = resolveJob(db, body);
    return { ...applyToJob(db, jobId, "extension"), jobId, matchedBy };
  });

  app.post("/jobs/:id/apply", async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const { note } = ManualApply.parse(req.body) ?? {};
    if (!db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, id)).get()) return reply.status(404).send({ error: "no such job" });
    return { ...applyToJob(db, id, "manual", note), jobId: id, matchedBy: "id" as const };
  });

  app.post("/applications/:id/status", async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const r = changeStatus(db, id, StatusChange.parse(req.body));
    if (!r) return reply.status(404).send({ error: "no such application" });
    return r;
  });

  app.post("/applications/:id/undo", async (req, reply) => {
    const { id } = IdParam.parse(req.params);
    const r = undoApplication(db, id);
    if (!r) return reply.status(404).send({ error: "no such application" });
    return { applicationId: id, jobId: r.jobId, jobStatus: "queued" as const };
  });

  app.get("/pipeline/data", async () => pipelineData(db));
}
