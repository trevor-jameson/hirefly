import { describe, expect, it, vi } from "vitest";
import { fetchJobMeta, htmlToText, parseAtsUrl } from "./ats.js";

describe("parseAtsUrl", () => {
  it.each([
    ["https://job-boards.greenhouse.io/anthropic/jobs/5456619008", { ats: "greenhouse", board: "anthropic", jobId: "5456619008", eu: false }],
    ["https://boards.greenhouse.io/embed/job_app?for=acme&token=123", { ats: "greenhouse", board: "acme", jobId: "123" }],
    ["https://job-boards.eu.greenhouse.io/acme/jobs/9", { ats: "greenhouse", eu: true }],
    ["https://jobs.lever.co/spotify/785989a6-b219/apply", { ats: "lever", company: "spotify", postingId: "785989a6-b219" }],
    ["https://jobs.ashbyhq.com/ramp/34413f8d/application", { ats: "ashby", org: "ramp", jobId: "34413f8d" }],
    ["https://example.com/careers", { ats: "other" }],
  ])("%s", (url, want) => expect(parseAtsUrl(url)).toMatchObject(want));
});

it("htmlToText decodes greenhouse double-escaped HTML", () => {
  expect(htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;TS&lt;/li&gt;&lt;/ul&gt;")).toBe("Hello & welcome\n• TS");
});

describe("fetchJobMeta", () => {
  const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  it("greenhouse: falls back to board name for company", async () => {
    const f = vi.fn((u: string) =>
      u.endsWith("/jobs/1") ? json({ title: "SWE", location: { name: "New York, NY" }, content: "&lt;p&gt;JD&lt;/p&gt;" }) : json({ name: "Acme Corp" }),
    );
    const m = await fetchJobMeta("https://job-boards.greenhouse.io/acme/jobs/1", {}, f as unknown as typeof fetch);
    expect(m).toMatchObject({ ats: "greenhouse", company: "Acme Corp", title: "SWE", location: "New York, NY", jdText: "JD" });
  });
  it("ashby: finds job in board, includes comp", async () => {
    const f = vi.fn(() => json({ jobs: [{ id: "j1", title: "Product Engineer", location: "New York", workplaceType: "Hybrid", descriptionPlain: "x", compensation: { compensationTierSummary: "$180K – $220K" } }] }));
    const m = await fetchJobMeta("https://jobs.ashbyhq.com/acme-co/j1/application", {}, f as unknown as typeof fetch);
    expect(m).toMatchObject({ company: "Acme Co", location: "New York · Hybrid", comp: "$180K – $220K" });
  });
  it("network failure → page fallback", async () => {
    const f = vi.fn(() => Promise.reject(new Error("offline")));
    const m = await fetchJobMeta("https://jobs.lever.co/acme/p1", { title: "From page", company: "Acme" }, f as unknown as typeof fetch);
    expect(m).toMatchObject({ ats: "lever", title: "From page", company: "Acme" });
  });
});
