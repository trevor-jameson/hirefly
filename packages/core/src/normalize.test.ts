import { describe, expect, it } from "vitest";
import { dedupeKey, normCompany, normQuestion, normTitle } from "./normalize.js";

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
  it("normalizes question text", () => {
    expect(normQuestion("Why do you want to work at Acme? *")).toBe("why do you want to work at acme");
  });
});
