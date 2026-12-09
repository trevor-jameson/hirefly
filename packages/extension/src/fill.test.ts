// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { scanFields } from "./fields.js";
import { fillFields, matchOption } from "./fill.js";
import type { FlatProfile } from "./types.js";


describe("matchOption", () => {
  it("maps booleans to yes/no phrasing", () => {
    expect(matchOption(["Select...", "Yes", "No"], true)).toBe(1);
    expect(matchOption(["Yes, I will", "No, I will not"], false)).toBe(1);
    expect(matchOption(["I am authorized", "I am not authorized"], false)).toBe(1);
  });
  it("matches decline variants", () => {
    expect(matchOption(["Woman", "Man", "Choose Not to Disclose"], "Decline to self-identify")).toBe(2);
    expect(matchOption(["Yes", "No", "I don't wish to answer"], "Prefer not to say")).toBe(2);
  });
  it("prefers exact, then prefix, then substring", () => {
    expect(matchOption(["United States of America", "United States"], "United States")).toBe(1);
    expect(matchOption(["Man", "Woman"], "woman")).toBe(1);
  });
  it("returns -1 when nothing fits", () => expect(matchOption(["A", "B"], "zzz")).toBe(-1));
});

const profile: FlatProfile = {
  name: { first: "Ada", last: "Lovelace", preferred: null, middleInitial: null },
  email: "ada@example.com",
  phone: "555-0100",
  links: { linkedin: "https://linkedin.com/in/ada", github: null, website: null },
  currentCompany: "Engines Inc",
  currentTitle: "Senior Software Engineer",
  yearsExperience: 8,
  education: null,
  workAuth: { authorizedUS: true, requiresSponsorship: false },
  compExpectation: { nyc: null, dc: null },
  eeo: { gender: null, race: null, hispanicLatino: null, veteran: "Prefer not to disclose", disability: null },
  howDidYouHear: null,
  location: "New York, NY",
  resumeFile: "r.docx",
  willingToRelocate: true,
  relocationNote: null,
  startDate: null,
};

describe("fillFields", () => {
  it("fills text/select/radio/file, leaves questions and unknown values alone, never overwrites", async () => {
    document.body.innerHTML = `
      <form>
        <label for="fn">First name *</label><input id="fn" required>
        <label for="em">Email</label><input id="em" type="email" value="keep@me.com">
        <label for="li">LinkedIn</label><input id="li">
        <label for="gh">GitHub</label><input id="gh">
        <label for="au">Are you legally authorized to work in the US?</label>
        <select id="au"><option value="">Select...</option><option value="1">Yes</option><option value="0">No</option></select>
        <fieldset><legend>Will you require visa sponsorship?</legend>
          <label><input type="radio" name="sp" value="y">Yes</label><label><input type="radio" name="sp" value="n">No</label></fieldset>
        <fieldset><legend>Veteran status</legend>
          <label><input type="radio" name="vet" value="1">I am a veteran</label><label><input type="radio" name="vet" value="3">Prefer not to disclose</label></fieldset>
        <label for="why">Why us?</label><textarea id="why"></textarea>
        <label for="res">Resume</label><input id="res" type="file">
      </form>`;
    const fields = scanFields(document.body, document);
    const resume = new File(["x"], "resume.docx");
    const report = await fillFields(fields, profile, "nyc", resume);

    expect((document.getElementById("fn") as HTMLInputElement).value).toBe("Ada");
    expect((document.getElementById("em") as HTMLInputElement).value).toBe("keep@me.com");
    expect((document.getElementById("li") as HTMLInputElement).value).toBe("https://linkedin.com/in/ada");
    expect((document.getElementById("au") as HTMLSelectElement).value).toBe("1");
    expect((document.querySelector("input[name=sp][value=n]") as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector("input[name=vet][value='3']") as HTMLInputElement).checked).toBe(true);
    expect((document.getElementById("why") as HTMLTextAreaElement).value).toBe("");
    expect((document.getElementById("res") as HTMLInputElement).files?.[0]?.name).toBe("resume.docx");

    const reasons = Object.fromEntries(report.skipped.map((s) => [s.key, s.reason]));
    expect(reasons.github).toBe("no value in profile");
    expect(reasons.email).toBe("already filled");
  });
});
