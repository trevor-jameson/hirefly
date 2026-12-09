// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { scanFields } from "./fields.js";
import { candidates, degreeCandidates, fillFields, locationCandidates, matchOption, searchQueries, setCombobox } from "./fill.js";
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
  it("matches whole words only, so male never matches female", () => {
    expect(matchOption(["Female", "Decline"], "Male")).toBe(-1);
    expect(matchOption(["Female", "Male (he/him)"], "Male")).toBe(1);
    expect(matchOption(["Woman", "Man"], "Man")).toBe(1);
  });
  it("tries list candidates in priority order", () => {
    // Greenhouse wording vs Lever/Ashby wording
    expect(matchOption(["Male", "Female", "Decline To Self Identify"], ["Male", "Man"])).toBe(0);
    expect(matchOption(["Woman", "Man", "Non-binary"], ["Male", "Man"])).toBe(1);
    expect(matchOption(["Yes", "No", "Prefer not to disclose"], ["I am not a protected veteran", "No"])).toBe(1);
    expect(matchOption(["I am not a protected veteran", "No"], ["I am not a protected veteran", "No"])).toBe(0);
    expect(matchOption(["A", "B"], ["x", "y"])).toBe(-1);
  });
});

describe("apostrophes", () => {
  it("treats curly and straight apostrophes alike", () => {
    expect(matchOption(["Associate\u2019s Degree", "Bachelor\u2019s Degree"], "Bachelor's Degree")).toBe(1);
  });
});

describe("locationCandidates", () => {
  it.each([
    ["Rockville, MD", ["Rockville, Maryland, United States", "Rockville, Maryland", "Rockville, MD"]],
    ["New York, NY", ["New York, New York, United States", "New York, New York", "New York, NY"]],
    ["Washington, DC", ["Washington, District of Columbia, United States", "Washington, District of Columbia", "Washington, DC"]],
    ["McLean, VA, USA", ["McLean, Virginia, United States", "McLean, Virginia", "McLean, VA, USA"]],
    ["Rockville, Maryland", ["Rockville, Maryland, United States", "Rockville, Maryland"]],
    ["Remote", ["Remote"]],
  ])("%s", (loc, want) => expect(locationCandidates(loc)).toEqual(want));

  it("matches Greenhouse geocoder options without picking another state's city", () => {
    const opts = ["Rockville, Connecticut, United States", "Rockville, Maryland, United States", "Rockville Centre, New York, United States"];
    expect(matchOption(opts, locationCandidates("Rockville, MD"))).toBe(1);
    expect(matchOption(["New York, New York, United States", "New York Mills, Minnesota, United States"], locationCandidates("New York, NY"))).toBe(0);
  });
});

describe("degreeCandidates", () => {
  it("adds generic level names", () => {
    expect(degreeCandidates("Bachelor of Arts")).toEqual(["Bachelor of Arts", "Bachelor's Degree", "Bachelor's", "Bachelors", "Bachelor"]);
    expect(degreeCandidates("MS")).toContain("Master's Degree");
    expect(degreeCandidates("Ph.D.")).toContain("PhD");
    expect(degreeCandidates(null)).toBeNull();
  });
  it("matches Greenhouse's degree list", () => {
    const gh = ["High School", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Master of Business Administration (M.B.A.)", "Doctor of Philosophy (Ph.D.)", "Other"];
    expect(gh[matchOption(gh, degreeCandidates("Bachelor of Arts")!)]).toBe("Bachelor's Degree");
  });
});

describe("searchQueries", () => {
  it("orders queries broadest first and dedupes", () => {
    expect(searchQueries(["United States +1", "United States", "United States of America"])).toEqual(["United States", "United States +1", "United States of America"]);
    expect(searchQueries([true as unknown as string, "No", "No"])).toEqual(["No"]);
  });
});

describe("candidates", () => {
  it("normalizes single values and lists, dropping blanks", () => {
    expect(candidates("No")).toEqual(["No"]);
    expect(candidates(["Male", " ", "Man"])).toEqual(["Male", "Man"]);
    expect(candidates(false)).toEqual([false]);
  });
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
  eeo: {
    gender: ["Male", "Man"],
    race: null,
    hispanicLatino: null,
    veteran: ["I am not a protected veteran", "Prefer not to disclose"],
    disability: [], // schema forbids this; the extension must still treat it as "don't fill"
  },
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
        <fieldset><legend>Gender</legend>
          <label><input type="radio" name="g" value="w">Woman</label><label><input type="radio" name="g" value="m">Man</label></fieldset>
        <label for="dis">Disability status</label>
        <select id="dis"><option value="">Select...</option><option value="n">No</option></select>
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
    // veteran: 1st candidate absent, 2nd matches
    expect((document.querySelector("input[name=vet][value='3']") as HTMLInputElement).checked).toBe(true);
    // gender: "Male" absent (and must not match "Woman"), "Man" matches
    expect((document.querySelector("input[name=g][value=m]") as HTMLInputElement).checked).toBe(true);
    expect((document.querySelector("input[name=g][value=w]") as HTMLInputElement).checked).toBe(false);
    expect((document.getElementById("dis") as HTMLSelectElement).value).toBe("");
    expect((document.getElementById("why") as HTMLTextAreaElement).value).toBe("");
    expect((document.getElementById("res") as HTMLInputElement).files?.[0]?.name).toBe("resume.docx");

    const reasons = Object.fromEntries(report.skipped.map((s) => [s.key, s.reason]));
    expect(reasons.github).toBe("no value in profile");
    expect(reasons.email).toBe("already filled");
    expect(reasons.eeoDisability).toBe("no value in profile");
  });

  it("reports every candidate when none match", async () => {
    document.body.innerHTML = `<form><label for="g">Gender</label>
      <select id="g"><option>Select...</option><option>Female</option><option>Non-binary</option></select></form>`;
    const report = await fillFields(scanFields(document.body, document), profile, "nyc", null);
    expect(report.skipped.find((s) => s.key === "eeoGender")?.reason).toBe('no option matches "Male / Man"');
    expect((document.getElementById("g") as HTMLSelectElement).selectedIndex).toBe(0);
  });
});

describe("setCombobox", () => {
  /** Minimal react-select stand-in: options render on mousedown and filter on input; clicking one sets data-picked. */
  /** remote: like a geocoder, the menu is empty until you type and results arrive after searchDelayMs. */
  function combobox(options: string[], { searchDelayMs = 0, staleFirst = false, remote = false } = {}) {
    document.body.innerHTML = `<div class="select__control"><input role="combobox" aria-controls="lb" id="cb"></div><div id="lb"></div>`;
    const input = document.getElementById("cb") as HTMLInputElement;
    const lb = document.getElementById("lb")!;
    const render = (filter: string) =>
      lb.replaceChildren(
        ...options
          .filter((o) => o.toLowerCase().includes(filter.toLowerCase()))
          .map((o) => {
            const d = document.createElement("div");
            d.setAttribute("role", "option");
            d.textContent = o;
            d.onclick = () => input.setAttribute("data-picked", o);
            return d;
          }),
      );
    document.querySelector(".select__control")!.addEventListener("mousedown", () => (remote ? lb.replaceChildren() : render("")));
    input.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key !== "ArrowDown") return;
      if (remote && !input.value) lb.replaceChildren(); // remote menus are empty until you type
      else if (!remote) render(input.value);
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.addEventListener("input", () => {
      if (!searchDelayMs) return render(input.value);
      // Async search: optionally show stale (unfiltered) results immediately, real results after a delay.
      if (staleFirst) render("");
      else lb.replaceChildren();
      clearTimeout(timer);
      const q = input.value;
      timer = setTimeout(() => render(q), searchDelayMs);
    });
    // Like react-select: blur closes the menu and clears the search text.
    input.addEventListener("blur", () => {
      lb.replaceChildren();
      input.value = "";
    });
    return input;
  }

  it("picks the first candidate present in a short list", async () => {
    const input = combobox(["Woman", "Man", "Decline to self-identify"]);
    expect(await setCombobox(input, ["Male", "Man"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Man");
  });

  it("types each candidate to filter long lists, in order", async () => {
    const many = Array.from({ length: 30 }, (_, i) => `Option ${i}`).concat(["I am not a protected veteran"]);
    const input = combobox(many);
    expect(await setCombobox(input, ["Not listed anywhere", "I am not a protected veteran"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("I am not a protected veteran");
  });

  it("selects a country from a long, dial-code-suffixed list (Greenhouse phone country)", async () => {
    const countries = ["Afghanistan +93", "Albania +355", ...Array.from({ length: 200 }, (_, i) => `Country${i} +${i}`), "United States +1", "United States Minor Outlying Islands +1", "Uruguay +598"];
    const input = combobox(countries);
    expect(await setCombobox(input, ["United States +1", "United States"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("United States +1");
  });

  it("waits for async search results (Greenhouse Location (City) geocoder)", async () => {
    const cities = ["Rockville, Connecticut, United States", "Rockville, Maryland, United States", "New York, New York, United States"];
    const input = combobox(cities, { searchDelayMs: 600, remote: true });
    expect(await setCombobox(input, locationCandidates("Rockville, MD"))).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Rockville, Maryland, United States");
  });

  it("ignores stale results shown while a search is loading", async () => {
    const cities = ["Rockville, Connecticut, United States", "Aardvark, Maryland, United States", "Rockville, Maryland, United States"];
    const input = combobox(cities, { searchDelayMs: 400, remote: true, staleFirst: true });
    expect(await setCombobox(input, ["Rockville, Maryland, United States"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Rockville, Maryland, United States");
  });

  it("fails fast on a short list with no match (no typing, no long waits)", async () => {
    const input = combobox(["Yes", "No"]);
    const t0 = Date.now();
    expect(await setCombobox(input, ["Maybe", "Perhaps", "Unsure"])).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("fails fast on a long local list with no match", async () => {
    const input = combobox(Array.from({ length: 40 }, (_, i) => `Option ${i}`));
    const t0 = Date.now();
    expect(await setCombobox(input, ["Nope", "Nada", "Zilch"])).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500); // 300ms open + 3 × 300ms local searches
  });

  it("makes a single remote search, not one per candidate", async () => {
    const input = combobox(["Somewhere, Else, United States"], { searchDelayMs: 100, remote: true });
    let searches = 0;
    input.addEventListener("input", () => input.value && searches++);
    expect(await setCombobox(input, locationCandidates("Rockville, MD"))).toBe(false);
    expect(searches).toBe(1);
  });

  it("returns false when no candidate matches", async () => {
    const input = combobox(["Yes", "No"]);
    expect(await setCombobox(input, ["Maybe", "Perhaps"])).toBe(false);
    expect(input.hasAttribute("data-picked")).toBe(false);
  });
});
