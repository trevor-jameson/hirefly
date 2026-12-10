// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { classify, scanFields } from "./fields.js";
import type { ScannedField } from "./types.js";


const FIX = path.resolve(process.cwd(), "packages/extension/test/fixtures");
function scanFixture(name: string): ScannedField[] {
  document.documentElement.innerHTML = fs.readFileSync(path.join(FIX, `${name}.html`), "utf8");
  return scanFields(document.body, document);
}
const byLabel = (fs: ScannedField[], re: RegExp) => fs.find((f) => re.test(f.label));

describe("classify", () => {
  it.each([
    ["First Name *", "text", "firstName"],
    ["Full name✱", "text", "fullName"],
    ["Will you now or in the future require sponsorship for employment visa status?", "radio", "sponsorship"],
    ["Are you legally authorized to work in the United States?", "select", "workAuth"],
    ["What is the address from which you plan on working? If you would need to relocate, please share the address you would relocate to.", "text", "question"],
    ["Are you open to relocation for this role?", "combobox", "relocate"],
    ["Why do you want to work here?", "textarea", "question"],
    ["Tell us about a project you're proud of", "text", "question"],
    ["Gender", "text", "unknown"], // EEO rules only apply to choice controls
    ["Gender", "select", "eeoGender"],
    ["Attach resume", "file", "resume"],
    ["cover letter", "file", "coverLetter"],
    ["Country", "combobox", "country"],
    ["Location (City)", "combobox", "location"],
    ["Degree", "combobox", "degree"],
    ["Discipline", "combobox", "discipline"],
    ["Pronouns", "checkbox", "unknown"],
  ] as const)("%s (%s) → %s", (label, kind, key) => expect(classify(label, kind)).toBe(key));
});

describe("greenhouse fixture (job-boards, react)", () => {
  const f = scanFixture("greenhouse");
  it("finds standard fields", () => {
    for (const k of ["firstName", "lastName", "email", "phone", "resume", "linkedin", "website", "country"] as const)
      expect(f.some((x) => x.key === k), k).toBe(true);
  });
  it("treats react-select dropdowns as comboboxes and classifies them", () => {
    expect(byLabel(f, /require visa sponsorship\?/)).toMatchObject({ key: "sponsorship", kind: "combobox", required: true });
    expect(byLabel(f, /open to relocation/)).toMatchObject({ key: "relocate", kind: "combobox" });
    expect(byLabel(f, /^Gender$/)).toMatchObject({ key: "eeoGender", kind: "combobox" });
  });
  it("routes custom long-form prompts to the answer engine", () => {
    expect(byLabel(f, /^Why Anthropic\?$/)).toMatchObject({ key: "question", kind: "textarea", required: true });
    expect(byLabel(f, /address from which you plan/)?.key).toBe("question");
  });
});

describe("lever fixture", () => {
  const f = scanFixture("lever");
  it("extracts clean labels from .application-label", () => {
    expect(byLabel(f, /^Full name$/)).toMatchObject({ key: "fullName", required: true });
    expect(byLabel(f, /^Current location$/)?.key).toBe("location");
    expect(byLabel(f, /^Resume\/CV$/)).toMatchObject({ key: "resume", kind: "file" });
  });
  it("groups radios and keeps option labels", () => {
    const g = byLabel(f, /veteran/i)!;
    expect(g).toMatchObject({ key: "eeoVeteran", kind: "radio" });
    expect(g.options).toEqual(["Yes", "No", "Prefer not to disclose"]);
  });
  it("classifies links", () => {
    expect(byLabel(f, /^GitHub URL$/)?.key).toBe("github");
    expect(byLabel(f, /^LinkedIn URL$/)?.key).toBe("linkedin");
  });
}, 60_000);

describe("phone widget", () => {
  it("classifies the tel input as phone and ignores the dial-code search combobox", () => {
    document.body.innerHTML = `<div class="field-wrapper"><label for="phone">Phone*</label>
      <div class="phone-input__phone"><input role="combobox" type="search" aria-label="Search" id="iti-0__search-input">
      <input id="phone" type="tel" aria-label="Phone"></div></div>`;
    const fields = scanFields(document.body, document);
    const phones = fields.filter((f) => f.key === "phone");
    expect(phones.map((f) => f.kind)).toEqual(["text"]);
  });
});
