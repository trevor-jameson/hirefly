import { describe, expect, it } from "vitest";
import { DiscoveryConfigSchema } from "./config.js";
import { applyRules, parseSalary, workModeOf } from "./rules.js";
import type { RawPosting } from "./types.js";

const cfg = DiscoveryConfigSchema.parse({ blockCompanies: { "acme defense": "defense" } });
const post = (o: Partial<RawPosting>): RawPosting => ({
  source: "test",
  title: "Senior Software Engineer",
  company: "Widgets",
  location: "New York, NY (Hybrid)",
  url: "https://example.com/1",
  ...o,
});
const run = (o: Partial<RawPosting>) => applyRules(post(o), cfg);

describe("parseSalary", () => {
  it.each([
    ["$150K/yr - $190K/yr", { min: 150_000, max: 190_000 }],
    ["$150,000 - $190,000", { min: 150_000, max: 190_000 }],
    ["$85/hr - $95/hr", { min: 176_800, max: 197_600 }],
    ["$1.2M", { min: 1_200_000, max: 1_200_000 }],
    ["$200K/yr", { min: 200_000, max: 200_000 }],
  ])("%s", (text, want) => expect(parseSalary(text)).toEqual(want));

  it("returns null without a dollar figure", () => {
    expect(parseSalary("Competitive")).toBeNull();
    expect(parseSalary(null)).toBeNull();
  });
});

describe("workModeOf", () => {
  it("reads LinkedIn's parenthesized mode", () => {
    expect(workModeOf("New York, NY (Hybrid)")).toBe("hybrid");
    expect(workModeOf("New York, NY (On-site)")).toBe("onsite");
    expect(workModeOf("United States (Remote)")).toBe("remote");
    expect(workModeOf("New York, NY")).toBe("unknown");
  });
});

describe("applyRules", () => {
  it("passes a target role in NYC and DC metro", () => {
    expect(run({})).toMatchObject({ pass: true, metro: "nyc", workMode: "hybrid" });
    expect(run({ location: "McLean, VA (On-site)" })).toMatchObject({ pass: true, metro: "dc" });
    expect(run({ title: "Forward Deployed Engineer", location: "Washington, DC" })).toMatchObject({ pass: true, metro: "dc" });
    expect(run({ title: "Product Engineer" }).pass).toBe(true);
  });

  it("rejects non-target and excluded titles", () => {
    expect(run({ title: "Product Designer" }).reason).toMatch(/not a target role/);
    expect(run({ title: "Staff Software Engineer" }).reason).toMatch(/excluded/);
    expect(run({ title: "Engineering Manager, Software" }).reason).toMatch(/excluded/);
    expect(run({ title: "Software Engineer Intern" }).reason).toMatch(/excluded/);
    expect(run({ title: "Software Engineer (TS/SCI)" }).reason).toMatch(/excluded/);
  });

  it("passes engineering titles without \"software\"", () => {
    for (const title of [
      "Engineer",
      "Senior Engineer",
      "Engineer II",
      "Founding Engineer, AI",
      "Senior Engineer, Platform Infrastructure",
      "Senior Engineer - Java Platform & Applied AI",
      "Senior Applied AI Engineer, Agent Platform",
      "Infrastructure Engineer",
      "Senior Rust Engineer - Digital Assets",
      "Mobile Engineer 4",
    ])
      expect(run({ title }), title).toMatchObject({ pass: true });
  });

  it("still rejects non-software or excluded engineering titles", () => {
    for (const title of ["Engineer II, Systems Test (R5038)", "Senior Engineer, Offensive Security", "Structural Engineer", "Test Engineer"])
      expect(run({ title }).reason, title).toMatch(/not a target role/);
    for (const title of ["Staff Applied AI Engineer, Agent Platform", "Principal Applied AI Engineer", "Applied AI Engineer Intern", "Lead Developer Advocate"])
      expect(run({ title }).reason, title).toMatch(/excluded/);
  });

  it("rejects remote-only, even when tied to a target city", () => {
    expect(run({ location: "United States (Remote)" }).reason).toBe("remote-only");
    expect(run({ location: "New York, NY (Remote)" }).reason).toBe("remote-only");
  });

  it("rejects other metros", () => {
    expect(run({ location: "San Francisco, CA (Hybrid)" }).reason).toMatch(/outside target metros/);
  });

  it("rejects clearance and defense language in the JD", () => {
    expect(run({ jdText: "Must hold an active Secret security clearance." }).pass).toBe(false);
    expect(run({ jdText: "Support DoD customers." }).pass).toBe(false);
  });

  it("applies the comp floor per metro, on the stated maximum", () => {
    expect(run({ salary: "$140K/yr - $170K/yr" }).reason).toMatch(/comp/);
    expect(run({ salary: "$150K/yr - $185K/yr" }).pass).toBe(true);
    expect(run({ salary: "$140K/yr - $165K/yr", location: "Rockville, MD" }).pass).toBe(true);
    expect(run({ salary: null }).pass).toBe(true);
  });

  it("rejects blocked companies by normalized name", () => {
    expect(run({ company: "Acme Defense, Inc." }).reason).toBe("blocked company: defense");
  });

  it("lets a posting without location through for triage", () => {
    expect(run({ location: null })).toMatchObject({ pass: true, metro: null });
  });
});
