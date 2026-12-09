import { describe, expect, it } from "vitest";
import path from "node:path";
import { loadProfile, variantForLocation } from "./profile.js";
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
