import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import { discoveryInbox, jobs, openDb, type DB } from "@cjs/core";
import { DiscoveryConfigSchema } from "../config.js";
import { htmlToText, salaryFromText } from "../html.js";
import { parseSalary } from "../rules.js";
import { runDiscovery } from "../run.js";
import type { LlmFn } from "../types.js";
import { jobanni, jobanniLocation, parseJobanni } from "./jobanni.js";

/** What the collector extracts from the captured search page (asserted in packages/collector). */
const records = JSON.parse(
  fs.readFileSync(new URL("../../../collector/test/fixtures/jobanni-records-nyc.json", import.meta.url), "utf8"),
) as { id: string; companyName: string }[];

const cfg = DiscoveryConfigSchema.parse({});
const noLlm = (async () => {
  throw new Error("triage not expected");
}) as unknown as LlmFn;

function inbox(db: DB, payloads: { id: string }[]) {
  db.insert(discoveryInbox)
    .values(payloads.map((p) => ({ source: "jobanni", externalId: p.id, payload: p })))
    .run();
}

describe("salaryFromText", () => {
  it("reads annual ranges in the forms JDs use", () => {
    expect(parseSalary(salaryFromText("targeted at $175,000–$221,000 in Denver, and $205,000–$260,000 for New York"))).toEqual({ min: 175_000, max: 260_000 });
    expect(salaryFromText("between $155,000 and $215,000 per year")).toBe("$155000 - $215000");
    expect(salaryFromText("($160,500.00 - $238,700.00 Annually)")).toBe("$160500 - $238700");
    expect(salaryFromText("$150K - $190K")).toBe("$150000 - $190000");
  });
  it("ignores placeholders, hourly rates and single figures", () => {
    expect(salaryFromText("range in the U.S. is: $0.01 — $0.01 USD")).toBeNull();
    expect(salaryFromText("$45 - $60 per hour")).toBeNull();
    expect(salaryFromText("raised more than $200M, valued at $1B")).toBeNull();
  });
});

describe("htmlToText", () => {
  it("keeps paragraph breaks and decodes entities", () => {
    expect(htmlToText("<p>Pay&nbsp;&amp; equity</p><ul><li>A</li><li>B&#39;s</li></ul>")).toBe("Pay & equity\n- A\n- B's");
  });
});

describe("parseJobanni", () => {
  it("maps collected records to postings", () => {
    const byCompany = Object.fromEntries(records.map((r) => [r.companyName, parseJobanni(r)]));
    expect(byCompany["Gusto, Inc."]).toMatchObject({
      source: "jobanni",
      externalId: "01a27c4e-4b4f-7a9c-ba90-3972fb6361a3",
      company: "Gusto, Inc.",
      location: "New York, NY - Hybrid",
      workMode: "hybrid",
      url: "https://job-boards.greenhouse.io/gusto/jobs/8417534",
      salary: "$175000 - $221000; $205000 - $260000",
      postedAt: new Date("2026-12-16T00:43:55.483Z"),
    });
    expect(byCompany["Gusto, Inc."]!.jdText).toContain("At Gusto, we don't use titles"); // footer included
    expect(byCompany["PayPal"]).toMatchObject({ location: "New York City, New York, United States of America", workMode: "onsite" });
    expect(byCompany["Impiricus"]).toMatchObject({ workMode: "onsite", salary: "$100000 - $115000" });
    expect(byCompany["MongoDB"]).toMatchObject({ salary: null, location: "New York City" });
  });

  it("keeps all workplaces when none is in a target metro", () => {
    expect(jobanniLocation(["Austin, TX", "Denver, CO - Hybrid; Seattle, WA"])).toBe("Austin, TX; Denver, CO - Hybrid; Seattle, WA");
    expect(jobanniLocation([])).toBeNull();
  });
});

describe("jobanni push source", () => {
  it("turns inbox rows into stored jobs through the rules, and consumes them", async () => {
    const db = openDb(":memory:");
    inbox(db, records);
    const s = await runDiscovery({ db, sources: [jobanni()], cfg, llm: noLlm, skipTriage: true });

    // Snap and "Snap Inc." list the same job (two Workday requisitions): one dedupe key, one row.
    expect(s.sources[0]).toMatchObject({ source: "jobanni", fetched: 10, inserted: 9 });
    expect(s.sources[0]!.error).toBeUndefined();
    const stored = db.select().from(jobs).orderBy(asc(jobs.id)).all();
    const verdict = Object.fromEntries(stored.map((j) => [`${j.companyName} | ${j.title}`, j.triage === "pending" ? "pass" : j.triageReason]));
    expect(verdict).toEqual({
      "Fidelity Investments | Senior Software Engineer/Developer": "pass",
      "Gusto, Inc. | Senior Software Engineer, AI Security (Enterprise Security)": "pass",
      "Impiricus | Software Engineer": "rules: comp: max $115,000 < floor $180,000",
      "PayPal | Staff Software Engineer (iOS)": "rules: title: excluded (\\bstaff\\b)",
      "Snap | Staff Software Engineer, iOS, Client Platforms": "rules: title: excluded (\\bstaff\\b)",
      "Rillet | Senior Software Engineer, Finance Automation": "pass",
      "Rillet | Staff Software Engineer, Finance Automation": "rules: title: excluded (\\bstaff\\b)",
      "Morgan Stanley | Senior Software Engineer – Network Observability - Vice President": "rules: title: excluded (vice president)",
      "MongoDB | Software Engineer 2, Atlas Growth Partner Integrations": "pass",
    });
    expect(stored.find((j) => j.companyName === "Gusto, Inc.")).toMatchObject({ workMode: "hybrid", compMin: 175_000, compMax: 260_000, dedupeKey: "gusto|senior software engineer ai security|nyc" });
    expect(db.select().from(discoveryInbox).all().every((r) => r.consumedAt)).toBe(true);

    // A second run has nothing new.
    const again = await runDiscovery({ db, sources: [jobanni()], cfg, llm: noLlm, skipTriage: true });
    expect(again.sources[0]).toMatchObject({ fetched: 0, inserted: 0 });
  });

  it("leaves inbox rows unconsumed on a dry run", async () => {
    const db = openDb(":memory:");
    inbox(db, records.slice(0, 2));
    const s = await runDiscovery({ db, sources: [jobanni()], cfg, llm: noLlm, dryRun: true, skipTriage: true });
    expect(s.sources[0]).toMatchObject({ fetched: 2, inserted: 2 });
    expect(db.select().from(jobs).all()).toHaveLength(0);
    expect(db.select().from(discoveryInbox).all().every((r) => r.consumedAt === null)).toBe(true);
  });

  it("dedupes against the same posting from a LinkedIn alert", async () => {
    const db = openDb(":memory:");
    const linkedin = { source: "linkedin_email", company: "Gusto", title: "Senior Software Engineer, AI Security", location: "New York, NY (Hybrid)", url: "https://www.linkedin.com/jobs/view/1" };
    await runDiscovery({ db, sources: [{ id: "linkedin_email", fetch: async () => ({ postings: [linkedin], commit() {} }) }], cfg, llm: noLlm, skipTriage: true });
    inbox(db, records.filter((r) => r.companyName === "Gusto, Inc."));
    const s = await runDiscovery({ db, sources: [jobanni()], cfg, llm: noLlm, skipTriage: true });
    expect(s.sources[0]).toMatchObject({ fetched: 1, inserted: 0 });
    expect(db.select().from(jobs).all()).toHaveLength(1);
  });
});
