// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { ashby, greenhouse, lever, type AtsAdapter } from "./adapters/index.js";
import { classify, needsYou, scanFields } from "./fields.js";
import type { ScannedField } from "./types.js";


const FIX = path.resolve(process.cwd(), "packages/extension/test/fixtures");
function scanFixture(name: string, adapter: AtsAdapter): ScannedField[] {
  document.documentElement.innerHTML = fs.readFileSync(path.join(FIX, `${name}.html`), "utf8");
  return scanFields(document.body, document, adapter);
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
    ["Highest Education Completed?", "select", "degree"],
    ["What is your highest level of education?", "select", "degree"],
    ["What was your major field of study?", "text", "discipline"],
    ["Major", "text", "discipline"],
    ["Which location are you applying for?", "select", "officeLocation"],
    ["This position is based in NYC. Are you located in the tri-state area and able to commute into the NYC office 2x a week?", "radio", "commute"],
    ["Are you able to commute to our Arlington, VA office?", "select", "commute"],
    ["This role is based in Austin. Would you be able to work from the office 3 days a week?", "radio", "commute"],
    ["Where are you based?", "text", "location"], // not a commute question
    ["Will you require relocation assistance?", "radio", "unknown"],
    ["Have you ever worked at a Series A-C / early-stage company?", "checkbox", "earlyStage"],
    ["Have you worked at a startup company before?", "radio", "earlyStage"],
    ["Which office are you applying to?", "radio", "officeLocation"],
    ["Location", "combobox", "location"],
    ["Describe a major project you led and the trade-offs you made", "textarea", "question"],
    ["Pronouns", "checkbox", "unknown"],
  ] as const)("%s (%s) → %s", (label, kind, key) => expect(classify(label, kind)).toBe(key));
});

describe("greenhouse fixture (job-boards, react)", () => {
  const f = scanFixture("greenhouse", greenhouse);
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
  const f = scanFixture("lever", lever);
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

describe("Greenhouse widgets (markup from the live board, 2026-12-10)", () => {
  it("scans the phone as one text field and skips intl-tel-input's dial-code search box", () => {
    document.body.innerHTML = `<div class="field-wrapper"><label for="phone">Phone*</label>
      <div class="phone-input__phone"><div class="iti iti--allow-dropdown"><div class="iti__country-container">
        <div class="iti__dropdown-content iti__hide"><div class="iti__search-input-wrapper">
          <input role="combobox" type="search" aria-label="Search" id="iti-0__search-input" class="iti__search-input"></div></div></div>
      <input id="phone" type="tel" aria-label="Phone"></div></div></div>`;
    const fields = scanFields(document.body, document, greenhouse);
    expect(fields.map((f) => [f.key, f.kind])).toEqual([["phone", "text"]]);
  });

  it("treats a react-select with a selected value as filled (its input only holds search text)", () => {
    const select = (id: string, label: string, value: string | null) => `
      <div class="select__container"><label id="${id}-label" for="${id}">${label}*</label>
        <div class="select-shell remix-css-b62m3t-container"><div class="select__control"><div class="select__value-container">
          ${value ? `<div class="select__single-value">${value}</div>` : `<div class="select__placeholder">Select...</div>`}
          <div class="select__input-container remix-css-19bb58m"><input role="combobox" id="${id}" aria-labelledby="${id}-label" aria-required="true" value=""></div>
        </div></div></div></div>`;
    document.body.innerHTML = select("country", "Country", "+1") + select("candidate-location", "Location (City)", "Rockville, Maryland, United States") + select("gender", "Gender", null);
    const filled = Object.fromEntries(scanFields(document.body, document, greenhouse).map((f) => [f.key, f.filled]));
    expect(filled).toEqual({ country: true, location: true, eeoGender: false });
  });
});

describe("greenhouse hydrated fixture (Oddball, captured live 2026-12-10)", () => {
  // Baseline for the per-ATS adapter refactor: scan output must not change.
  it("scans every question with the expected key, kind and required flag", () => {
    const rows = scanFixture("greenhouse-hydrated-oddball", greenhouse).map((f) => `${f.key} | ${f.kind} | ${f.required ? "req" : "opt"} | ${f.label}`);
    expect(rows).toMatchInlineSnapshot(`
      [
        "firstName | text | req | First Name",
        "lastName | text | req | Last Name",
        "preferredName | text | opt | Preferred First Name",
        "email | text | req | Email",
        "country | combobox | req | Country",
        "phone | text | req | Phone",
        "location | combobox | req | Location (City)",
        "resume | file | req | Attach",
        "coverLetter | file | opt | Attach",
        "degree | combobox | opt | Degree",
        "linkedin | text | opt | LinkedIn Profile",
        "website | text | opt | Website",
        "eeoGender | combobox | opt | Gender",
        "eeoHispanic | combobox | opt | Are you Hispanic/Latino?",
        "eeoVeteran | combobox | opt | Veteran Status",
      ]
    `);
  });
});

describe("lever hydrated fixture (Wealthfront, captured live 2026-12-14)", () => {
  it("scans every question with the expected key, kind and required flag", () => {
    const rows = scanFixture("lever-hydrated-wealthfront", lever).map((f) => `${f.key} | ${f.kind} | ${f.required ? "req" : "opt"} | ${f.label}`);
    expect(rows).toMatchInlineSnapshot(`
      [
        "officeLocation | select | opt | Which location are you applying for?",
        "resume | file | req | Resume/CV",
        "fullName | text | req | Full name",
        "email | text | req | Email",
        "phone | text | req | Phone",
        "location | text | opt | Current location",
        "currentCompany | text | opt | Current company",
        "linkedin | text | opt | LinkedIn URL",
        "website | text | opt | Portfolio URL",
        "website | text | opt | Other website",
        "unknown | select | req | Are you currently a Wealthfront client?",
        "question | textarea | req | Why are you interested in Wealthfront?",
        "howHeard | radio | req | How did you hear about us?",
        "unknown | text | opt | If other, please specify:",
        "sponsorship | radio | req | Do you now, or will you in the future, require sponsorship for employment visa status (e.g., H-1B visa status, etc.) to work legally for Wealthfront in the United States?",
        "degree | select | req | Highest Education Completed?",
        "unknown | text | opt | If other, please specify:",
        "discipline | text | req | What was your major field of study?",
        "school | select | req | What university did you attend?",
        "unknown | radio | req | Would you be able to interview in Java?",
        "relocate | checkbox | opt | While we support remote work, many of our team members enjoy the option to collaborate in person in Palo Alto, San Francisco, New York or Seattle. Would you be open to relocating to any of these locations?",
        "eeoGender | select | opt | Gender",
        "eeoRace | select | opt | Race",
        "eeoVeteran | select | opt | Veteran status",
      ]
    `);
  });
});

describe("needsYou", () => {
  const f = (over: Partial<ScannedField>): ScannedField => ({ id: "x", key: "unknown", kind: "text", label: "L", required: false, filled: false, ...over });
  it("lists unknowns and required choice questions left empty, nothing else", () => {
    const fields = [
      f({ label: "unknown text", key: "unknown" }),
      f({ label: "required commute radio", key: "commute", kind: "radio", required: true }),
      f({ label: "required howHeard select", key: "howHeard", kind: "select", required: true }),
      f({ label: "required combobox", key: "location", kind: "combobox", required: true }),
      f({ label: "optional radio", key: "eeoRace", kind: "radio" }),
      f({ label: "filled required radio", key: "sponsorship", kind: "radio", required: true, filled: true }),
      f({ label: "required free-text question", key: "question", kind: "textarea", required: true }),
      f({ label: "required text", key: "phone", kind: "text", required: true }),
    ];
    expect(needsYou(fields).map((x) => x.label)).toEqual(["unknown text", "required commute radio", "required howHeard select", "required combobox"]);
  });
});

describe("ashby hydrated fixture (Method, captured live 2026-12-14)", () => {
  it("scans every question with the expected key, kind and required flag", () => {
    const rows = scanFixture("ashby-hydrated-method", ashby).map((f) => `${f.key} | ${f.kind} | ${f.required ? "req" : "opt"} | ${f.label.slice(0, 80)}`);
    expect(rows).toMatchInlineSnapshot(`
      [
        "fullName | text | req | Name",
        "email | text | req | Email",
        "phone | text | req | Phone Number",
        "resume | file | req | Resume",
        "relocate | checkbox | req | For most of our roles, we are not open to full-time remote. We expect this role ",
        "earlyStage | checkbox | req | Have you ever worked at a Series A-C / early-stage company?",
        "howHeard | text | opt | How did you hear about us?",
        "linkedin | text | req | LinkedIn URL",
        "website | text | opt | Website or Portfolio URL",
        "github | text | opt | Github URL",
        "workAuth | radio | req | Are you legally authorized to work in the United States?",
        "sponsorship | radio | req | Will you now or in the future require sponsorship for employment visa status (e.",
        "question | textarea | opt | Anything else you'd like us to know?",
        "eeoGender | radio | opt | Gender",
        "eeoRace | radio | opt | Race",
        "eeoVeteran | radio | opt | Veteran Status",
        "unknown | checkbox | opt | I agree",
      ]
    `);
  });
});
