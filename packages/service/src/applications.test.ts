import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.hoisted(() => {
  process.env.CJS_DATA_DIR = new URL("../test/fixtures/data", import.meta.url).pathname;
});

const { openDb, jobs, applications, events, dedupeKey } = await import("@cjs/core");
const { buildServer } = await import("./server.js");

function setup() {
  const db = openDb(":memory:");
  return { db, app: buildServer(db) };
}

type DB = ReturnType<typeof openDb>;
function addJob(db: DB, o: Partial<typeof jobs.$inferInsert> = {}) {
  const company = o.companyName ?? "Careers at KKR";
  const title = o.title ?? "Senior Software Engineer";
  return db
    .insert(jobs)
    .values({
      source: "jobanni",
      companyName: company,
      title,
      location: "New York, NY",
      url: "https://job-boards.greenhouse.io/kkr/jobs/8486478",
      dedupeKey: dedupeKey(company, title, o.location ?? "New York, NY"),
      triage: "passed",
      status: "queued",
      ...o,
    })
    .returning({ id: jobs.id })
    .get().id;
}

const submit = (o: Record<string, unknown> = {}) => ({
  url: "https://job-boards.greenhouse.io/kkr/jobs/8486478",
  company: "KKR",
  title: "Senior Software Engineer",
  location: "New York, NY",
  ats: "greenhouse",
  ...o,
});

describe("POST /applications linking", () => {
  it("links by jobId when given", async () => {
    const { db, app } = setup();
    const id = addJob(db, { url: "https://example.com/x" });
    const r = (await app.inject({ method: "POST", url: "/applications", payload: submit({ url: "https://example.com/other", jobId: id }) })).json();
    expect(r).toMatchObject({ jobId: id, matchedBy: "id", duplicate: false });
  });

  it("links to the discovered job by ATS posting when the company name differs", async () => {
    const { db, app } = setup();
    const id = addJob(db);
    const r = (await app.inject({ method: "POST", url: "/applications", payload: submit({ url: "https://boards.greenhouse.io/embed/job_app?for=kkr&token=8486478" }) })).json();
    expect(r).toMatchObject({ jobId: id, matchedBy: "ats", duplicate: false });
    expect(db.select().from(jobs).all()).toHaveLength(1);
    expect(db.select().from(jobs).where(eq(jobs.id, id)).get()!.status).toBe("applied");
  });

  it("matches the ATS key on applyUrl and prefers a triage-passed job", async () => {
    const { db, app } = setup();
    addJob(db, { companyName: "A", url: "https://jobanni.com/j/1", applyUrl: "https://jobs.lever.co/ippon/af0b5765-2772-454f-ac49-7c3dcc2bcaec", triage: "rejected" });
    const passed = addJob(db, { companyName: "B", url: "https://jobanni.com/j/2", applyUrl: "https://jobs.lever.co/ippon/af0b5765-2772-454f-ac49-7c3dcc2bcaec" });
    const r = (await app.inject({ method: "POST", url: "/applications", payload: submit({ url: "https://jobs.lever.co/ippon/af0b5765-2772-454f-ac49-7c3dcc2bcaec/apply", ats: "lever" }) })).json();
    expect(r).toMatchObject({ jobId: passed, matchedBy: "ats" });
  });

  it("falls back to dedupeKey, then inserts a new job", async () => {
    const { db, app } = setup();
    const id = addJob(db, { companyName: "Acme", url: "https://example.com/acme" });
    const d = (await app.inject({ method: "POST", url: "/applications", payload: submit({ company: "Acme Inc", url: "https://acme.com/jobs/1" }) })).json();
    expect(d).toMatchObject({ jobId: id, matchedBy: "dedupe" });
    const n = (await app.inject({ method: "POST", url: "/applications", payload: submit({ company: "Globex", url: "https://globex.com/jobs/1" }) })).json();
    expect(n.matchedBy).toBe("new");
    expect(n.jobId).not.toBe(id);
  });

  it("is duplicate-safe and logs one applied event via the extension", async () => {
    const { db, app } = setup();
    addJob(db);
    const a = (await app.inject({ method: "POST", url: "/applications", payload: submit() })).json();
    const b = (await app.inject({ method: "POST", url: "/applications", payload: submit() })).json();
    expect(b).toMatchObject({ applicationId: a.applicationId, duplicate: true });
    const ev = db.select().from(events).all();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ applicationId: a.applicationId, type: "status_change", summary: "applied", sourceRef: null, payload: { from: null, to: "applied", via: "extension" } });
  });
});

describe("manual apply", () => {
  it("404s for an unknown job", async () => {
    expect((await setup().app.inject({ method: "POST", url: "/jobs/999/apply" })).statusCode).toBe(404);
  });

  it("records a manual application with a note, once", async () => {
    const { db, app } = setup();
    const id = addJob(db);
    const r = (await app.inject({ method: "POST", url: `/jobs/${id}/apply`, payload: { note: "via referral" } })).json();
    expect(r).toMatchObject({ jobId: id, duplicate: false, matchedBy: "id" });
    expect(db.select().from(applications).get()!.notes).toBe("via referral");
    expect(db.select().from(events).get()!.payload).toMatchObject({ via: "manual", to: "applied" });
    const again = (await app.inject({ method: "POST", url: `/jobs/${id}/apply` })).json();
    expect(again).toMatchObject({ applicationId: r.applicationId, duplicate: true });
  });
});

describe("status changes and undo", () => {
  async function applied() {
    const s = setup();
    const jobId = addJob(s.db);
    const { applicationId } = (await s.app.inject({ method: "POST", url: `/jobs/${jobId}/apply` })).json();
    return { ...s, jobId, applicationId: applicationId as number };
  }

  it("changes status, writes an event, and no-ops when unchanged", async () => {
    const { db, app, applicationId } = await applied();
    const r = (await app.inject({ method: "POST", url: `/applications/${applicationId}/status`, payload: { status: "screen", note: "recruiter call" } })).json();
    expect(r).toMatchObject({ changed: true, application: { id: applicationId, status: "screen", notes: "recruiter call" } });
    expect(typeof r.application.updatedAt).toBe("number");
    const ev = db.select().from(events).where(eq(events.applicationId, applicationId)).all();
    expect(ev.map((e) => e.summary)).toEqual(["applied", "applied → screen"]);
    expect(ev[1]!.payload).toEqual({ from: "applied", to: "screen", note: "recruiter call" });

    const same = (await app.inject({ method: "POST", url: `/applications/${applicationId}/status`, payload: { status: "screen" } })).json();
    expect(same.changed).toBe(false);
    expect(db.select().from(events).all()).toHaveLength(2);
  });

  it("validates status and 404s an unknown application", async () => {
    const { app, applicationId } = await applied();
    expect((await app.inject({ method: "POST", url: `/applications/${applicationId}/status`, payload: { status: "hired" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/applications/999/status", payload: { status: "screen" } })).statusCode).toBe(404);
  });

  it("undo removes the application and its events and requeues the job", async () => {
    const { db, app, jobId, applicationId } = await applied();
    await app.inject({ method: "POST", url: `/applications/${applicationId}/status`, payload: { status: "rejected" } });
    const r = (await app.inject({ method: "POST", url: `/applications/${applicationId}/undo` })).json();
    expect(r).toEqual({ applicationId, jobId, jobStatus: "queued" });
    expect(db.select().from(applications).all()).toHaveLength(0);
    expect(db.select().from(events).all()).toHaveLength(0);
    expect(db.select().from(jobs).where(eq(jobs.id, jobId)).get()!.status).toBe("queued");
    expect((await app.inject({ method: "POST", url: `/applications/${applicationId}/undo` })).statusCode).toBe(404);
  });
});

describe("GET /pipeline/data", () => {
  it("lists queued leads without applications and applications with history", async () => {
    const { db, app } = setup();
    const a = addJob(db, { companyName: "A", url: "https://example.com/a" });
    const b = addJob(db, { companyName: "B", url: "https://example.com/b", workMode: "hybrid" });
    addJob(db, { companyName: "C", url: "https://example.com/c", status: "new" });
    addJob(db, { companyName: "D", url: "https://example.com/d", status: "dismissed" });

    let d = (await app.inject({ url: "/pipeline/data" })).json();
    expect(d.leads.map((l: { company: string }) => l.company)).toEqual(["B", "A"]);
    expect(d.leads[0]).toEqual({
      jobId: b,
      company: "B",
      title: "Senior Software Engineer",
      location: "New York, NY",
      url: "https://example.com/b",
      source: "jobanni",
      workMode: "hybrid",
      discoveredAt: expect.any(Number),
    });
    expect(d.applications).toEqual([]);

    const { applicationId } = (await app.inject({ method: "POST", url: `/jobs/${a}/apply` })).json();
    await app.inject({ method: "POST", url: `/applications/${applicationId}/status`, payload: { status: "interview" } });
    d = (await app.inject({ url: "/pipeline/data" })).json();
    expect(d.leads.map((l: { jobId: number }) => l.jobId)).toEqual([b]);
    expect(d.applications).toHaveLength(1);
    expect(d.applications[0]).toEqual({
      applicationId,
      jobId: a,
      company: "A",
      title: "Senior Software Engineer",
      location: "New York, NY",
      url: "https://example.com/a",
      source: "jobanni",
      status: "interview",
      appliedAt: expect.any(Number),
      updatedAt: expect.any(Number),
      notes: null,
      lastEventAt: expect.any(Number),
      events: [
        { summary: "applied → interview", occurredAt: expect.any(Number) },
        { summary: "applied", occurredAt: expect.any(Number) },
      ],
    });
  });
});

describe("POST /jobs/upsert", () => {
  it("returns the discovered job for the same ATS posting despite a different company name", async () => {
    const { db, app } = setup();
    const id = addJob(db, { companyName: "Modern Treasury", url: "https://jobs.ashbyhq.com/moderntreasury/3fdb44fa-8285-4080-b840-bc645f8fef05" });
    const r = await app.inject({
      method: "POST",
      url: "/jobs/upsert",
      payload: submit({ company: "Moderntreasury", title: "Software Engineer - Infrastructure ", ats: "ashby", url: "https://jobs.ashbyhq.com/moderntreasury/3fdb44fa-8285-4080-b840-bc645f8fef05/application" }),
    });
    expect(r.json()).toEqual({ jobId: id });
    expect(db.select().from(jobs).all()).toHaveLength(1);
  });
});
