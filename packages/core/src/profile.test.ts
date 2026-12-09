import { describe, expect, it } from "vitest";
import path from "node:path";
import YAML from "yaml";
import { loadProfile, ProfileSchema, variantForLocation } from "./profile.js";
import { REPO_ROOT } from "./db.js";
import fs from "node:fs";

describe("variantForLocation", () => {
  it.each([
    ["New York, NY", "nyc"],
    ["Hybrid - NYC", "nyc"],
    ["McLean, VA", "dc"],
    ["Washington, DC", "dc"],
    ["Rockville, Maryland", "dc"],
    ["San Francisco, CA", "nyc"],
    [null, "nyc"],
    ["New York or Washington DC", "nyc"],
  ])("%s -> %s", (loc, v) => expect(variantForLocation(loc)).toBe(v));
});

const real = path.join(REPO_ROOT, "data/profile.yaml");
describe.skipIf(!fs.existsSync(real))("data/profile.yaml", () => {
  it("parses against schema and resume files exist", () => {
    const p = loadProfile(real);
    for (const v of Object.values(p.variants)) expect(fs.existsSync(path.join(REPO_ROOT, "data", v.resumeFile))).toBe(true);
  });
});

describe("eeo answers", () => {
  const base = YAML.parse(fs.readFileSync(path.join(REPO_ROOT, "packages/service/test/fixtures/data/profile.yaml"), "utf8"));
  const withEeo = (eeo: Record<string, unknown>) => ProfileSchema.safeParse({ ...base, eeo: { ...base.eeo, ...eeo } });

  it("accepts null, a string, or a non-empty list of strings", () => {
    expect(withEeo({ gender: null }).success).toBe(true);
    expect(withEeo({ gender: "Decline to self-identify" }).success).toBe(true);
    expect(withEeo({ gender: ["Male", "Man"], veteran: ["I am not a protected veteran", "No"] }).success).toBe(true);
  });

  it("rejects empty lists, blank strings, and non-strings", () => {
    expect(withEeo({ gender: [] }).success).toBe(false);
    expect(withEeo({ gender: "" }).success).toBe(false);
    expect(withEeo({ gender: ["Male", 3] }).success).toBe(false);
    expect(withEeo({ gender: true }).success).toBe(false);
  });
});
