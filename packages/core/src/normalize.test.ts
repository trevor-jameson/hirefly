import { describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "./db.js";
import { DEDUPE_KEY_VERSION, atsJobKey, dedupeKey, locationKey, normCompany, normQuestion, normTitle } from "./normalize.js";
import { jobs } from "./schema.js";

describe("atsJobKey", () => {
  it("keys Greenhouse postings by numeric id from board, custom-domain and embed URLs", () => {
    expect(atsJobKey("https://job-boards.greenhouse.io/clear/jobs/8486478")).toBe("greenhouse:8486478");
    expect(atsJobKey("https://boards.greenhouse.io/clear/jobs/8486478?t=abc")).toBe("greenhouse:8486478");
    expect(atsJobKey("http://block.xyz/careers/jobs/5515919008?gh_jid=5515919008")).toBe("greenhouse:5515919008");
    expect(atsJobKey("https://www.payoneer.com/careers/position/8488431/?gh_jid=8488431")).toBe("greenhouse:8488431");
    expect(atsJobKey("https://boards.greenhouse.io/embed/job_app?for=clear&token=8486478")).toBe("greenhouse:8486478");
  });
  it("keys Lever and Ashby postings by uuid, ignoring apply/application suffixes", () => {
    const lever = "lever:af0b5765-2772-454f-ac49-7c3dcc2bcaec";
    expect(atsJobKey("https://jobs.lever.co/ippon/af0b5765-2772-454f-ac49-7c3dcc2bcaec")).toBe(lever);
    expect(atsJobKey("https://jobs.lever.co/ippon/af0b5765-2772-454f-ac49-7c3dcc2bcaec/apply")).toBe(lever);
    const ashby = "ashby:bf3a50ca-dcf6-4628-ad23-1d48b347a148";
    expect(atsJobKey("https://jobs.ashbyhq.com/rillet/bf3a50ca-dcf6-4628-ad23-1d48b347a148")).toBe(ashby);
    expect(atsJobKey("https://jobs.ashbyhq.com/rillet/bf3a50ca-dcf6-4628-ad23-1d48b347a148/application")).toBe(ashby);
  });
  it("keys Workday postings by tenant and requisition id", () => {
    expect(atsJobKey("https://wd1.myworkdaysite.com/recruiting/wf/WellsFargoJobs/job/NEW-YORK-NY/Lead-Software-Engineer---Payments_R-593252")).toBe("workday:wf:r-593252");
    expect(atsJobKey("https://citi.wd5.myworkdayjobs.com/2/job/New-York-New-York-United-States/Low-Latency-Rust-Software-Engineer_261016849-1")).toBe("workday:citi:261016849-1");
    expect(atsJobKey("https://citi.wd5.myworkdayjobs.com/en-US/2/job/New-York-New-York-United-States/Low-Latency-Rust-Software-Engineer_261016849-1/apply")).toBe("workday:citi:261016849-1");
  });
  it("returns null for non-ATS or unparseable URLs", () => {
    expect(atsJobKey("https://example.com/careers/123")).toBeNull();
    expect(atsJobKey("https://jobs.lever.co/ippon")).toBeNull();
    expect(atsJobKey("u")).toBeNull();
  });
});

describe("normalize", () => {
  it("strips company suffixes and punctuation", () => {
    expect(normCompany("Acme, Inc.")).toBe("acme");
    expect(normCompany("Ramp Technologies")).toBe("ramp");
    expect(normCompany("AT&T")).toBe("at and t");
  });
  it("expands senior abbreviations and drops parentheticals", () => {
    expect(normTitle("Sr. Software Engineer (Backend)")).toBe("senior software engineer");
  });
  it("dedupes equivalent postings across sources", () => {
    expect(dedupeKey("Acme Inc", "Sr Software Engineer", "New York, NY")).toBe(
      dedupeKey("acme", "Senior Software Engineer", "New York NY"),
    );
  });
  it("keys target-metro locations on the metro, however a source spells them", () => {
    const k = (loc: string) => dedupeKey("Gusto, Inc.", "Senior Software Engineer", loc);
    expect(k("New York, NY - Hybrid")).toBe(dedupeKey("Gusto", "Senior Software Engineer", "New York, NY (Hybrid)"));
    expect(k("Denver, CO - Hybrid; New York, NY - Hybrid; San Francisco, CA - Hybrid")).toBe(k("New York, NY"));
    expect(locationKey("New York, NY • Austin, TX • Washington D.C.")).toBe("nyc"); // NYC preferred
    expect(locationKey("Reston, VA")).toBe("dc");
  });
  it("keeps non-target locations distinct from each other and from target metros", () => {
    expect(locationKey("San Francisco, CA")).toBe("san francisco ca");
    expect(dedupeKey("A", "SWE", "Austin, TX")).not.toBe(dedupeKey("A", "SWE", "New York, NY"));
    expect(locationKey(null)).toBe("");
  });
  it("normalizes question text", () => {
    expect(normQuestion("Why do you want to work at Acme? *")).toBe("why do you want to work at acme");
  });
});

describe("openDb rekeys stored jobs when the dedupe key changes", () => {
  it("rekeys once per version and suffixes newer duplicates", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cjs-")), "t.db");
    const db = openDb(file);
    const row = (title: string, location: string, dedupeKey: string) => ({ source: "s", companyName: "Gusto", url: "u", title, location, dedupeKey });
    db.insert(jobs)
      .values([row("SWE", "New York, NY", "old1"), row("SWE", "New York, NY - Hybrid", "old2"), row("SWE", "Austin, TX", "old3")])
      .run();
    db.$client.pragma("user_version = 0");
    db.$client.close();

    const keys = (d: ReturnType<typeof openDb>) => d.select({ k: jobs.dedupeKey }).from(jobs).orderBy(asc(jobs.id)).all().map((r) => r.k);
    const again = openDb(file);
    expect(keys(again)).toEqual(["gusto|swe|nyc", "gusto|swe|nyc#2", "gusto|swe|austin tx"]);
    expect(again.$client.pragma("user_version", { simple: true })).toBe(DEDUPE_KEY_VERSION);
    again.$client.close();
  });
});
