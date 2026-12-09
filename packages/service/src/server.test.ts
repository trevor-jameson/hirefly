import { beforeEach, describe, expect, it, vi } from "vitest";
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
