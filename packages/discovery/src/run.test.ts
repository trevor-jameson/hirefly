import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { discoveryRuns, ingestedMessages, jobs, openDb } from "@cjs/core";
import { DiscoveryConfigSchema } from "./config.js";
import { notificationText } from "./notify.js";
import { recheckRuleRejects, runDiscovery } from "./run.js";
import { emailSource, EmailExtraction } from "./sources/email.js";
import { canonicalLinkedInJob, normalizeLinkedIn, SOURCE_ID } from "./sources/linkedinEmail.js";
import type { LlmFn, RawPosting, Source } from "./types.js";

const cfg = DiscoveryConfigSchema.parse({});
const post = (o: Partial<RawPosting>): RawPosting => ({
  source: "fake",
  title: "Senior Software Engineer",
  company: "Widgets",
  location: "New York, NY (Hybrid)",
  url: "https://example.com/1",
  ...o,
});
const fakeSource = (postings: RawPosting[], commit = vi.fn()): Source => ({ id: "fake", fetch: async () => ({ postings, commit }) });

/** Triage stub: rejects any company named in `reject`, passes the rest. */
function triageLlm(reject: string[] = []): LlmFn {
  return (async (opts: { prompt: string }) => {
    const results = [...opts.prompt.matchAll(/^\[(\d+)\] .* — (.*)$/gm)].map((m) => {
      const bad = reject.includes(m[2]!);
      return { id: Number(m[1]), reject: bad, flags: bad ? ["adtech"] : [], reason: bad ? "ad exchange" : "ok" };
    });
    return { data: { results }, costUsd: 0, durationMs: 0 };
  }) as unknown as LlmFn;
}

describe("runDiscovery", () => {
  it("stores rule rejects, triages survivors, and records the run", async () => {
    const db = openDb(":memory:");
    const commit = vi.fn();
    const source = fakeSource(
      [
        post({ externalId: "1", company: "Widgets" }),
        post({ externalId: "2", company: "AdCo", url: "u2" }),
        post({ externalId: "3", company: "Remote Inc", location: "United States (Remote)", url: "u3" }),
        post({ externalId: "1", company: "Widgets" }), // repeat within batch
      ],
      commit,
    );
    const s = await runDiscovery({ db, sources: [source], cfg, llm: triageLlm(["AdCo"]) });

    expect(s.sources[0]).toMatchObject({ fetched: 4, inserted: 3, passed: 1, rejected: 2, pending: 0 });
    expect(s.newMatches.map((j) => j.companyName)).toEqual(["Widgets"]);
    expect(commit).toHaveBeenCalledOnce();
    const rows = db.select().from(jobs).all();
    expect(rows.find((r) => r.companyName === "AdCo")).toMatchObject({ triage: "rejected", triageReason: expect.stringMatching(/^triage: adtech/) });
    expect(rows.find((r) => r.companyName === "Remote Inc")).toMatchObject({ triage: "rejected", triageReason: "rules: remote-only" });
    expect(rows.find((r) => r.companyName === "Widgets")).toMatchObject({ triage: "passed", status: "new", workMode: "hybrid" });
    expect(db.select().from(discoveryRuns).get()).toMatchObject({ source: "fake", fetched: 4, inserted: 3, passed: 1, rejected: 2, error: null });
  });

  it("skips postings already known by external id or dedupe key", async () => {
    const db = openDb(":memory:");
    const llm = triageLlm();
    await runDiscovery({ db, sources: [fakeSource([post({ externalId: "1" })])], cfg, llm });
    const s = await runDiscovery({
      db,
      sources: [fakeSource([post({ externalId: "1", title: "Renamed" }), post({ externalId: "9" })])],
      cfg,
      llm,
    });
    expect(s.sources[0]).toMatchObject({ fetched: 2, inserted: 0 });
    expect(s.newMatches).toEqual([]);
  });

  it("leaves skipped verdicts pending and retries them next run", async () => {
    const db = openDb(":memory:");
    const silent = (async () => ({ data: { results: [] }, costUsd: 0, durationMs: 0 })) as unknown as LlmFn;
    const first = await runDiscovery({ db, sources: [fakeSource([post({})])], cfg, llm: silent });
    expect(first.sources[0]).toMatchObject({ inserted: 1, pending: 1, passed: 0 });
    const second = await runDiscovery({ db, sources: [fakeSource([])], cfg, llm: triageLlm() });
    expect(second.sources[0]).toMatchObject({ inserted: 0, passed: 1, pending: 0 });
  });

  it("dry run writes nothing and doesn't commit", async () => {
    const db = openDb(":memory:");
    const commit = vi.fn();
    const s = await runDiscovery({
      db,
      sources: [fakeSource([post({}), post({ title: "Recruiter", url: "u2" })], commit)],
      cfg,
      llm: triageLlm(),
      dryRun: true,
    });
    expect(s.sources[0]!.evaluated!.map((e) => [e.rules.pass, e.triage?.reject])).toEqual([
      [true, false],
      [false, undefined],
    ]);
    expect(commit).not.toHaveBeenCalled();
    expect(db.select().from(jobs).all()).toEqual([]);
    expect(db.select().from(discoveryRuns).all()).toEqual([]);
  });

  it("records a source error and keeps going", async () => {
    const db = openDb(":memory:");
    const broken: Source = { id: "broken", fetch: async () => Promise.reject(new Error("gmail down")) };
    const s = await runDiscovery({ db, sources: [broken, fakeSource([post({})])], cfg, llm: triageLlm() });
    expect(s.sources.map((x) => x.error)).toEqual(["gmail down", undefined]);
    expect(s.newMatches).toHaveLength(1);
    expect(db.select().from(discoveryRuns).where(eq(discoveryRuns.source, "broken")).get()!.error).toBe("gmail down");
  });

  it("ranks NYC above DC, then hybrid", async () => {
    const db = openDb(":memory:");
    const s = await runDiscovery({
      db,
      sources: [
        fakeSource([
          post({ company: "A", location: "McLean, VA (Hybrid)", url: "a" }),
          post({ company: "B", location: "New York, NY (On-site)", url: "b" }),
          post({ company: "C", location: "New York, NY (Hybrid)", url: "c" }),
        ]),
      ],
      cfg,
      llm: triageLlm(),
    });
    expect(s.newMatches.map((j) => j.companyName)).toEqual(["C", "B", "A"]);
  });
});

describe("emailSource", () => {
  const spec = {
    id: SOURCE_ID,
    query: "from:jobalerts-noreply@linkedin.com",
    instructions: "notes",
    normalize: normalizeLinkedIn,
    mailbox: "jobs@example.com",
  };
  const extraction = (ids: string[]) => ({
    gmailAvailable: true,
    messages: ids.map((messageId, i) => ({
      messageId,
      receivedAt: "2026-12-15T12:00:00Z",
      postings: [
        {
          title: "Software Engineer",
          company: "Widgets",
          location: "New York, NY (Hybrid)",
          url: `https://www.linkedin.com/comm/jobs/view/40000${i + 1}0/?trackingId=abc`,
          salary: null,
        },
        { title: "Ad", company: "X", location: null, url: "https://www.linkedin.com/premium", salary: null },
      ],
    })),
  });

  it("uses read-only Gmail tools, skips processed messages, and records them on commit", async () => {
    const db = openDb(":memory:");
    const calls: { prompt: string; allowedTools?: string[]; tools?: string }[] = [];
    const llm = (async (opts: { prompt: string; allowedTools?: string[]; tools?: string }) => {
      calls.push(opts);
      return { data: EmailExtraction.parse(extraction(calls.length === 1 ? ["m1"] : ["m1", "m2"])), costUsd: 0, durationMs: 0 };
    }) as unknown as LlmFn;
    const src = emailSource(spec);
    const ctx = { db, llm, now: new Date("2026-12-15T13:00:00Z"), log: () => {} };

    const b1 = await src.fetch(ctx);
    expect(calls[0]).toMatchObject({ tools: "connectors" });
    expect(calls[0]!.allowedTools!.every((t) => /__(search_threads|get_thread|get_message)$/.test(t))).toBe(true);
    expect(calls[0]!.prompt).toContain("from:jobalerts-noreply@linkedin.com newer_than:2d");
    expect(calls[0]!.prompt).toContain("jobs@example.com");
    expect(b1.postings).toEqual([
      expect.objectContaining({ source: SOURCE_ID, externalId: "4000010", url: "https://www.linkedin.com/jobs/view/4000010/" }),
    ]);
    b1.commit();
    expect(db.select().from(ingestedMessages).all()).toMatchObject([{ source: SOURCE_ID, messageId: "m1", postings: 2 }]);

    const b2 = await src.fetch(ctx);
    expect(calls[1]!.prompt).toContain("Skip these message ids (already processed): m1");
    // model ignored the skip list and returned m1 again: still dropped
    expect(b2.postings).toHaveLength(1);
  });
});

describe("emailSource without Gmail", () => {
  it("throws instead of reporting an empty inbox", async () => {
    const llm = (async () => ({ data: { gmailAvailable: false, messages: [] }, costUsd: 0, durationMs: 0 })) as unknown as LlmFn;
    const src = emailSource({ id: "x", query: "q", instructions: "", normalize: normalizeLinkedIn });
    await expect(src.fetch({ db: openDb(":memory:"), llm, now: new Date(), log: () => {} })).rejects.toThrow(/Gmail connector/);
  });
});

describe("recheckRejects", () => {
  const narrow = DiscoveryConfigSchema.parse({ titleInclude: ["\\bsoftware\\b"] });
  const seed = async () => {
    const db = openDb(":memory:");
    const source = fakeSource([
      post({ externalId: "1", company: "Widgets", title: "Founding Engineer" }),
      post({ externalId: "2", company: "AdCo", title: "Senior Engineer", url: "u2" }),
      post({ externalId: "3", company: "Bridges", title: "Structural Engineer", url: "u3" }),
      post({ externalId: "4", company: "Faraway", title: "Founding Engineer", location: "Austin, TX", url: "u4" }),
    ]);
    await runDiscovery({ db, sources: [source], cfg: narrow, llm: triageLlm() });
    return db;
  };
  const byCompany = (db: ReturnType<typeof openDb>) => Object.fromEntries(db.select().from(jobs).all().map((r) => [r.companyName, r]));

  it("revives rule rejects that pass the current rules and triages them", async () => {
    const db = await seed();
    expect(Object.values(byCompany(db)).every((r) => r.triage === "rejected")).toBe(true);
    const s = await runDiscovery({ db, sources: [fakeSource([])], cfg, llm: triageLlm(["AdCo"]), recheckRejects: true });
    expect(s.sources[0]).toMatchObject({ rechecked: 4, revived: 2, passed: 1, rejected: 1, pending: 0 });
    expect(s.newMatches.map((j) => j.companyName)).toEqual(["Widgets"]);
    const rows = byCompany(db);
    expect(rows.Widgets).toMatchObject({ triage: "passed" });
    expect(rows.AdCo).toMatchObject({ triage: "rejected", triageReason: expect.stringMatching(/^triage: adtech/) });
    expect(rows.Bridges).toMatchObject({ triage: "rejected", triageReason: "rules: title: not a target role" });
    expect(rows.Faraway).toMatchObject({ triage: "rejected", triageReason: expect.stringMatching(/^rules: location/) }); // reason refreshed
  });

  it("writes nothing on a dry run, and only rechecks rule rejects", async () => {
    const db = await seed();
    const before = JSON.stringify(db.select().from(jobs).all());
    expect(recheckRuleRejects(db, "fake", cfg, true)).toMatchObject({ rechecked: 4, revived: [{ companyName: "Widgets" }, { companyName: "AdCo" }] });
    expect(JSON.stringify(db.select().from(jobs).all())).toBe(before);
    db.update(jobs).set({ triageReason: "triage: adtech — x" }).where(eq(jobs.companyName, "AdCo")).run();
    expect(recheckRuleRejects(db, "fake", cfg, true).rechecked).toBe(3);
    expect(recheckRuleRejects(db, "other", cfg, true).rechecked).toBe(0);
  });
});

describe("linkedin normalization", () => {
  it("canonicalizes job URLs and extracts the id", () => {
    expect(canonicalLinkedInJob("https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=x&refId=y")).toEqual({
      id: "4012345678",
      url: "https://www.linkedin.com/jobs/view/4012345678/",
    });
    expect(canonicalLinkedInJob("https://www.linkedin.com/jobs/view/senior-software-engineer-at-acme-4012345678?x=1")!.id).toBe("4012345678");
    expect(canonicalLinkedInJob("https://www.linkedin.com/jobs/search/?keywords=swe")).toBeNull();
  });

  it("drops postings without a job link", () => {
    expect(normalizeLinkedIn({ title: "Ad", company: "X", location: null, url: "https://www.linkedin.com/premium", salary: null })).toBeNull();
  });
});

describe("notificationText", () => {
  it("summarizes matches or errors", () => {
    expect(notificationText([], [])).toBeNull();
    expect(notificationText([], ["linkedin_email: timeout"])!.title).toBe("Job discovery failed");
    const j = { companyName: "Widgets", title: "SWE" } as never;
    expect(notificationText([j, j], [])).toEqual({ title: "2 new job matches", body: "Widgets – SWE +1 more. Review at localhost:4517/queue" });
  });
});
