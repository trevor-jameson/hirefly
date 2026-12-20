// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";

vi.hoisted(() => {
  process.env.CJS_DATA_DIR = new URL("../test/fixtures/data", import.meta.url).pathname;
});

const { openDb } = await import("@cjs/core");
const { registerPipeline } = await import("./pipeline.js");
const { registerQueue } = await import("./queue.js");

function setup() {
  const db = openDb(":memory:");
  const app = Fastify();
  registerPipeline(app, db);
  registerQueue(app, db);
  return app;
}

const EVIL = `<img src=x onerror="window.pwned=1">`;
const data = {
  leads: [
    { jobId: 7, company: EVIL, title: `Engineer ${EVIL}`, location: "New York, NY", url: `javascript:"><b>x</b>`, source: "jobanni", workMode: "hybrid", discoveredAt: Date.now() - 3 * 864e5 },
  ],
  applications: [
    { applicationId: 1, jobId: 8, company: "Acme", title: "SWE", location: "DC", url: "https://example.com/1", source: "jobanni", status: "applied", appliedAt: new Date(Date.now() - 2 * 864e5).toISOString(), updatedAt: Date.now(), notes: EVIL, lastEventAt: null, events: [{ summary: EVIL, occurredAt: Date.now() }] },
    { applicationId: 2, jobId: 9, company: "Beta", title: "SRE", location: "DC", url: "https://example.com/2", source: "jobanni", status: "interview", appliedAt: Date.now(), updatedAt: Date.now(), notes: null, lastEventAt: Date.now() - 864e5, events: [] },
    { applicationId: 3, jobId: 10, company: "Gamma", title: "Dev", location: "DC", url: "https://example.com/3", source: "jobanni", status: "ghosted", appliedAt: Date.now(), updatedAt: Date.now(), notes: null, lastEventAt: null, events: [] },
  ],
};

/** Loads the page into jsdom and runs its inline script against a stubbed `fetch`. */
async function renderPage(html: string) {
  document.open();
  document.write(html.replace(/<script>[\s\S]*<\/script>/, ""));
  document.close();
  const calls: { url: string; body?: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const body = url === "/pipeline/data" ? data : url.endsWith("/apply") ? { applicationId: 4, jobId: 7, duplicate: false, matchedBy: null } : {};
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("prompt", () => "");
  vi.stubGlobal("alert", vi.fn());
  const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]!;
  new Function(script)();
  await vi.waitFor(() => expect(document.querySelector(".card")).not.toBeNull());
  return calls;
}

describe("pipeline page", () => {
  it("serves the board HTML, which loads /pipeline/data", async () => {
    const r = await setup().inject({ url: "/pipeline" });
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toMatch(/^text\/html/);
    for (const c of ["Queued", "Applied", "Screen", "Interview", "Offer", "Closed"]) expect(r.body).toContain(c);
    expect(r.body).toContain('fetch("/pipeline/data")');
    expect(r.body).toContain('href="/queue"');
  });

  it("renders columns and escapes scraped strings", async () => {
    const html = (await setup().inject({ url: "/pipeline" })).body;
    await renderPage(html);
    expect(document.querySelector("img")).toBeNull();
    expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
    const cols = [...document.querySelectorAll(".col h2")].map((h) => h.textContent);
    expect(cols).toEqual(["Queued (1)", "Applied (1)", "Screen (0)", "Interview (1)", "Offer (0)"]);
    expect(document.querySelector("#closed summary")!.textContent).toBe("Closed (1)");
    const lead = document.querySelector('[data-job="7"]')!;
    expect(lead.textContent).toContain(EVIL);
    expect(lead.textContent).toContain("found 3d ago");
    expect(lead.querySelector("a")!.getAttribute("target")).toBe("_blank");
    expect(lead.querySelector("a")!.getAttribute("rel")).toBe("noopener");
    expect(lead.querySelector("a")!.getAttribute("href")).toBe("#"); // javascript: URL dropped
    expect(document.querySelector('[data-app="1"]')!.textContent).toContain("applied 2d ago");
    expect(document.querySelector('[data-app="2"]')!.textContent).toContain("updated 1d ago");
    // Undo only while applied.
    expect(document.querySelector('[data-app="1"] button[data-a=undo]')).not.toBeNull();
    expect(document.querySelector('[data-app="2"] button[data-a=undo]')).toBeNull();
    expect(document.querySelectorAll('[data-app="1"] option')).toHaveLength(7);
  });

  it("posts actions to the backend routes and refetches", async () => {
    const html = (await setup().inject({ url: "/pipeline" })).body;
    const calls = await renderPage(html);
    const click = (sel: string) => (document.querySelector(sel) as HTMLButtonElement).click();

    click('[data-job="7"] button[data-a=apply]');
    await vi.waitFor(() => expect(calls.filter((c) => c.url === "/pipeline/data")).toHaveLength(2));
    expect(calls).toContainEqual({ url: "/jobs/7/apply", body: {} });

    click('[data-app="1"] button[data-a=undo]');
    await vi.waitFor(() => expect(calls).toContainEqual({ url: "/applications/1/undo", body: {} }));

    const sel = document.querySelector('[data-app="2"] select') as HTMLSelectElement;
    sel.value = "offer";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(calls).toContainEqual({ url: "/applications/2/status", body: { status: "offer" } }));

    click('[data-job="7"] button[data-a=dismiss]');
    await vi.waitFor(() => expect(calls).toContainEqual({ url: "/jobs/7/status", body: { status: "dismissed" } }));
  });
});

describe("queue page", () => {
  it("has a Mark applied control that posts /jobs/:id/apply, and links to /pipeline", async () => {
    const r = await setup().inject({ url: "/queue" });
    expect(r.statusCode).toBe(200);
    expect(r.body).toContain("Mark applied");
    expect(r.body).toContain('"/jobs/" + id + "/apply"');
    expect(r.body).toContain('href="/pipeline"');
  });
});
