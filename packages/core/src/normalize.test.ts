import { describe, expect, it } from "vitest";
import { asc } from "drizzle-orm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb } from "./db.js";
import { DEDUPE_KEY_VERSION, dedupeKey, locationKey, normCompany, normQuestion, normTitle } from "./normalize.js";
import { jobs } from "./schema.js";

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
