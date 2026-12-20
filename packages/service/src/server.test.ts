import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.hoisted(() => {
  process.env.CJS_DATA_DIR = new URL("../test/fixtures/data", import.meta.url).pathname;
});

const llmMock = vi.hoisted(() => vi.fn());
vi.mock("./llm.js", async (orig) => ({ ...(await orig<typeof import("./llm.js")>()), llm: llmMock }));

const { openDb } = await import("@cjs/core");
const { buildServer } = await import("./server.js");
const { loadStories } = await import("./context.js");

function setup() {
  const app = buildServer(openDb(":memory:"));
  return app;
}

beforeEach(() => {
  llmMock.mockReset();
  llmMock.mockResolvedValue({ data: { answer: "Drafted answer.", confidence: 0.8, storyIds: ["s1"], gaps: [] }, costUsd: 0, durationMs: 1 });
});

describe("context", () => {
  it("loads stories, skipping underscore files", () => {
    const s = loadStories();
    expect(s.map((x) => x.id)).toEqual(["s1"]);
    expect(s[0]!.body).toBe("Built a thing.");
  });
});

describe("routes", () => {
  it("serves the variant-merged profile chosen by location", async () => {
    const app = setup();
    const r = await app.inject({ url: "/profile?location=McLean, VA" });
    expect(r.json()).toMatchObject({ variant: "dc", profile: { location: "Rockville, MD", email: "test@example.com" } });
    const n = await app.inject({ url: "/profile?location=Brooklyn, NY" });
    expect(n.json().variant).toBe("nyc");
  });

  it("serves the resume file", async () => {
    const r = await setup().inject({ url: "/resume/nyc" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("NYC resume");
    expect(decodeURIComponent(r.headers["x-filename"] as string)).toBe("resume.md");
  });

  it("drafts, then reuses an approved answer for the same company only", async () => {
    const app = setup();
    const body = { question: "Why do you want to work here? *", company: "Acme Inc", jdText: "JD" };
    const d = (await app.inject({ method: "POST", url: "/answer", payload: body })).json();
    expect(d).toMatchObject({ answer: "Drafted answer.", cached: false });
    expect(llmMock).toHaveBeenCalledTimes(1);

    await app.inject({ method: "POST", url: "/answer/approve", payload: { id: d.id, answer: "My edited answer." } });

    const again = (await app.inject({ method: "POST", url: "/answer", payload: { ...body, company: "Acme" } })).json();
    expect(again).toMatchObject({ answer: "My edited answer.", cached: true });
    expect(llmMock).toHaveBeenCalledTimes(1);

    await app.inject({ method: "POST", url: "/answer", payload: { ...body, company: "Globex" } });
    expect(llmMock).toHaveBeenCalledTimes(2);
    const prompt = llmMock.mock.calls[1]![0].prompt as string;
    expect(prompt).toContain("My edited answer."); // approved answer used as an example
  });

  it("truncates over-limit drafts at a sentence and flags them", async () => {
    llmMock.mockResolvedValueOnce({ data: { answer: "First sentence here. Second sentence is long.", confidence: 0.95, storyIds: [], gaps: [] }, costUsd: 0, durationMs: 1 });
    const r = (await setup().inject({ method: "POST", url: "/answer", payload: { question: "q", company: "c", charLimit: 30 } })).json();
    expect(r.answer).toBe("First sentence here.");
    expect(r.confidence).toBeLessThanOrEqual(0.6);
    expect(r.gaps[0]).toMatch(/truncated/);
  });

  it("records applications idempotently", async () => {
    const app = setup();
    const payload = { url: "https://jobs.lever.co/acme/1/apply", company: "Acme", title: "Sr. Software Engineer", location: "New York, NY", ats: "lever" };
    const a = (await app.inject({ method: "POST", url: "/applications", payload })).json();
    const b = (await app.inject({ method: "POST", url: "/applications", payload: { ...payload, title: "Senior Software Engineer" } })).json();
    expect(a.duplicate).toBe(false);
    expect(b).toMatchObject({ duplicate: true, applicationId: a.applicationId });
  });

  it("rejects malformed bodies with 400", async () => {
    const r = await setup().inject({ method: "POST", url: "/answer", payload: { company: "x" } });
    expect(r.statusCode).toBe(400);
  });
});

describe("queue", () => {
  it("lists triage-passed jobs not dismissed/applied, and updates status", async () => {
    const { jobs } = await import("@cjs/core");
    const db = openDb(":memory:");
    const app = buildServer(db);
    const row = (o: Record<string, unknown>) => ({ source: "linkedin_email", companyName: "W", title: "SWE", url: "u", dedupeKey: String(Math.random()), ...o });
    db.insert(jobs).values([
      row({ title: "keep", triage: "passed", status: "new" }),
      row({ title: "queued", triage: "passed", status: "queued" }),
      row({ title: "rejected", triage: "rejected", status: "new" }),
      row({ title: "dismissed", triage: "passed", status: "dismissed" }),
      row({ title: "pending", triage: "pending", status: "new" }),
    ]).run();

    const list = (await app.inject({ url: "/jobs/queue" })).json() as { id: number; title: string }[];
    expect(list.map((j) => j.title).sort()).toEqual(["keep", "queued"]);

    const keep = list.find((j) => j.title === "keep")!;
    const r = await app.inject({ method: "POST", url: `/jobs/${keep.id}/status`, payload: { status: "dismissed" } });
    expect(r.json()).toEqual({ id: keep.id, status: "dismissed" });
    expect(((await app.inject({ url: "/jobs/queue" })).json() as unknown[]).length).toBe(1);

    const dismissed = (await app.inject({ url: "/jobs/queue?view=dismissed" })).json() as { title: string }[];
    expect(dismissed.map((j) => j.title).sort()).toEqual(["dismissed", "keep"]);
    await app.inject({ method: "POST", url: `/jobs/${keep.id}/status`, payload: { status: "new" } }); // Restore
    expect(((await app.inject({ url: "/jobs/queue?view=dismissed" })).json() as unknown[]).length).toBe(1);
    expect((await app.inject({ url: "/jobs/queue?view=bogus" })).statusCode).toBe(400);
    const html = (await app.inject({ url: "/queue" })).body;
    expect(html).toContain('id="showDismissed"');
    expect(html).toContain("Restore");

    expect((await app.inject({ method: "POST", url: `/jobs/${keep.id}/status`, payload: { status: "applied" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/jobs/99999/status", payload: { status: "queued" } })).statusCode).toBe(404);
    expect((await app.inject({ url: "/queue" })).headers["content-type"]).toMatch(/text\/html/);
  });
});

describe("saved searches", () => {
  const tmpYaml = (body: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cjs-searches-"));
    const file = path.join(dir, "discovery.yaml");
    fs.writeFileSync(file, body);
    return file;
  };
  const missing = path.join(os.tmpdir(), "cjs-no-such-dir", "discovery.yaml");

  it("serves the default searches by board, with waiting (unconsumed) count and last collected time", async () => {
    const { discoveryInbox } = await import("@cjs/core");
    const db = openDb(":memory:");
    const app = buildServer(db, { discoveryConfig: missing });

    const empty = (await app.inject({ url: "/discovery/searches" })).json();
    expect(empty).toEqual({
      boards: [
        {
          board: "jobanni",
          waiting: 0,
          lastReceivedAt: null,
          searches: [
            {
              id: "jobanni-nyc",
              board: "jobanni",
              label: expect.any(String),
              metro: "nyc",
              url: "https://jobanni.com/search?q=software+engineer&location=New+York+City,+United+States&type=hybrid,onsite&from=0",
            },
            {
              id: "jobanni-dc",
              board: "jobanni",
              label: expect.any(String),
              metro: "dc",
              url: "https://jobanni.com/search?q=software+engineer&location=Washington,+District+of+Columbia,+United+States&type=hybrid,onsite&from=0",
            },
          ],
        },
      ],
    });

    const t = (iso: string) => new Date(iso);
    db.insert(discoveryInbox).values([
      { source: "jobanni", externalId: "a", payload: {}, receivedAt: t("2026-12-15T10:00:00Z"), consumedAt: t("2026-12-15T11:00:00Z") },
      { source: "jobanni", externalId: "b", payload: {}, receivedAt: t("2026-12-16T10:00:00Z") },
      { source: "jobanni", externalId: "c", payload: {}, receivedAt: t("2026-12-17T09:00:00Z") },
      { source: "otherboard", externalId: "x", payload: {}, receivedAt: t("2026-12-14T09:00:00Z"), consumedAt: t("2026-12-14T10:00:00Z") },
    ]).run();

    const { boards } = (await app.inject({ url: "/discovery/searches" })).json();
    expect(boards.map((b: { board: string; waiting: number; lastReceivedAt: string; searches: unknown[] }) => [b.board, b.waiting, b.lastReceivedAt, b.searches.length])).toEqual([
      ["jobanni", 2, "2026-12-17T09:00:00.000Z", 2],
      ["otherboard", 0, "2026-12-14T09:00:00.000Z", 0],
    ]);
  });

  it("uses savedSearches from discovery.yaml, ignoring discovery's other keys", async () => {
    const file = tmpYaml(`compFloor: { nyc: 1 }
savedSearches:
  - { id: yc-nyc, board: yc, label: YC NYC, metro: nyc, url: "https://example.com/yc?l=nyc" }
`);
    const { boards } = (await buildServer(openDb(":memory:"), { discoveryConfig: file }).inject({ url: "/discovery/searches" })).json();
    expect(boards).toEqual([
      { board: "yc", waiting: 0, lastReceivedAt: null, searches: [{ id: "yc-nyc", board: "yc", label: "YC NYC", metro: "nyc", url: "https://example.com/yc?l=nyc" }] },
    ]);
  });

  it("falls back to defaults without the key, and rejects a bad entry", async () => {
    const { loadSavedSearches, DEFAULT_SAVED_SEARCHES } = await import("@cjs/core");
    expect(loadSavedSearches(tmpYaml("disabledSources: []\n"))).toEqual(DEFAULT_SAVED_SEARCHES);
    expect(() => loadSavedSearches(tmpYaml("savedSearches:\n  - { id: a, board: b, label: c, metro: sf, url: 'https://x' }\n"))).toThrow();
    expect(() => loadSavedSearches(tmpYaml("savedSearches:\n  - { id: a, board: b, label: c, metro: nyc, url: 'javascript:alert(1)' }\n"))).toThrow();
  });

  it("/queue serves HTML with the searches section", async () => {
    const r = await buildServer(openDb(":memory:"), { discoveryConfig: missing }).inject({ url: "/queue" });
    expect(r.headers["content-type"]).toMatch(/text\/html/);
    expect(r.body).toContain('<section id="searches">');
    expect(r.body).toContain('fetch("/discovery/searches")');
    expect(r.body).toContain('target="_blank" rel="noopener"');
    expect(r.body).toContain("pnpm discovery");
  });
});

describe("origin check", () => {
  it("allows no origin, our extensions and localhost; refuses other extensions and sites", async () => {
    const app = setup();
    const get = (origin?: string) => app.inject({ url: "/health", headers: origin ? { origin } : {} }).then((r) => r.statusCode);
    expect(await get()).toBe(200);
    expect(await get("chrome-extension://bfkckgjnepjmlhmfabhhcdlkcdljkkhc")).toBe(200);
    expect(await get("chrome-extension://lkljepoclaadfiaegehijbhjecelmbhg")).toBe(200);
    expect(await get("http://127.0.0.1:4517")).toBe(200);
    expect(await get("chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toBe(403);
    expect(await get("https://jobanni.com")).toBe(403);
    const post = await app.inject({ method: "POST", url: "/discovery/inbox", headers: { origin: "https://evil.example" }, payload: { source: "jobanni", items: [] } });
    expect(post.statusCode).toBe(403);
  });
});

describe("discovery inbox", () => {
  it("stores new items and reports ones it already had", async () => {
    const { discoveryInbox } = await import("@cjs/core");
    const db = openDb(":memory:");
    const app = buildServer(db);
    const push = (ids: string[]) =>
      app.inject({ method: "POST", url: "/discovery/inbox", payload: { source: "jobanni", items: ids.map((externalId) => ({ externalId, payload: { id: externalId } })) } });

    expect((await push(["a", "b"])).json()).toEqual({ received: 2, inserted: 2, known: [] });
    expect((await push(["b", "c", "c"])).json()).toEqual({ received: 3, inserted: 1, known: ["b"] });
    expect(db.select().from(discoveryInbox).all().map((r) => [r.externalId, r.payload, r.consumedAt])).toEqual([
      ["a", { id: "a" }, null],
      ["b", { id: "b" }, null],
      ["c", { id: "c" }, null],
    ]);
    expect((await app.inject({ method: "POST", url: "/discovery/inbox", payload: { source: "Bad Source!", items: [] } })).statusCode).toBe(400);
  });
});
