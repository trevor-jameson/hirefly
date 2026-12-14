// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { scanFields } from "./fields.js";
import { searchQueries } from "./adapters/combobox.js";
import { genericSelect } from "./adapters/generic.js";
import { greenhouseSelect } from "./adapters/greenhouse.js";
import { lever } from "./adapters/lever.js";
import { ashby } from "./adapters/ashby.js";
import { OFFICE, candidates, salaryFor, degreeCandidates, fillFields, fillForm, locationCandidates, matchOption } from "./fill.js";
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
  earlyStageExperience: true,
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

describe("generic searchable select", () => {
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
    expect(await genericSelect.fill(input, ["Male", "Man"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Man");
  });

  it("types each candidate to filter long lists, in order", async () => {
    const many = Array.from({ length: 30 }, (_, i) => `Option ${i}`).concat(["I am not a protected veteran"]);
    const input = combobox(many);
    expect(await genericSelect.fill(input, ["Not listed anywhere", "I am not a protected veteran"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("I am not a protected veteran");
  });

  it("selects a country from a long, dial-code-suffixed list (Greenhouse phone country)", async () => {
    const countries = ["Afghanistan +93", "Albania +355", ...Array.from({ length: 200 }, (_, i) => `Country${i} +${i}`), "United States +1", "United States Minor Outlying Islands +1", "Uruguay +598"];
    const input = combobox(countries);
    expect(await genericSelect.fill(input, ["United States +1", "United States"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("United States +1");
  });

  it("waits for async search results (Greenhouse Location (City) geocoder)", async () => {
    const cities = ["Rockville, Connecticut, United States", "Rockville, Maryland, United States", "New York, New York, United States"];
    const input = combobox(cities, { searchDelayMs: 600, remote: true });
    expect(await genericSelect.fill(input, locationCandidates("Rockville, MD"))).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Rockville, Maryland, United States");
  });

  it("ignores stale results shown while a search is loading", async () => {
    const cities = ["Rockville, Connecticut, United States", "Aardvark, Maryland, United States", "Rockville, Maryland, United States"];
    const input = combobox(cities, { searchDelayMs: 400, remote: true, staleFirst: true });
    expect(await genericSelect.fill(input, ["Rockville, Maryland, United States"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Rockville, Maryland, United States");
  });

  it("fails fast on a short list with no match (no typing, no long waits)", async () => {
    const input = combobox(["Yes", "No"]);
    const t0 = Date.now();
    expect(await genericSelect.fill(input, ["Maybe", "Perhaps", "Unsure"])).toBe(false);
    expect(Date.now() - t0).toBeLessThan(500);
  });

  it("fails fast on a long local list with no match", async () => {
    const input = combobox(Array.from({ length: 40 }, (_, i) => `Option ${i}`));
    const t0 = Date.now();
    expect(await genericSelect.fill(input, ["Nope", "Nada", "Zilch"])).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1500); // 300ms open + 3 × 300ms local searches
  });

  it("makes a single remote search, not one per candidate", async () => {
    const input = combobox(["Somewhere, Else, United States"], { searchDelayMs: 100, remote: true });
    let searches = 0;
    input.addEventListener("input", () => input.value && searches++);
    expect(await genericSelect.fill(input, locationCandidates("Rockville, MD"))).toBe(false);
    expect(searches).toBe(1);
  });

  it("returns false when no candidate matches", async () => {
    const input = combobox(["Yes", "No"]);
    expect(await genericSelect.fill(input, ["Maybe", "Perhaps"])).toBe(false);
    expect(input.hasAttribute("data-picked")).toBe(false);
  });
});

/**
 * Faithful to the live Greenhouse board (verified 2026-12-10):
 * - the app controls menuIsOpen: the menu opens on mouseup / ArrowDown keyup (or typing), never on
 *   mousedown/keydown alone;
 * - aria-controls is set only while the menu is open, and the menu renders inside .select__container;
 * - the page also holds the phone dial-code picker's ~244 role=option nodes ("Isle of Man+44", "Norway+47").
 */
describe("greenhouse select on a Greenhouse-shaped page", () => {
  const DIAL_CODES = ["Afghanistan+93", "Isle of Man+44", "Norway+47", "Norfolk Island+672", ...Array.from({ length: 240 }, (_, i) => `Country${i}+${i}`)];

  function ghSelect(options: string[], { remote = false, searchDelayMs = 0 } = {}) {
    document.body.innerHTML = `
      <div class="phone-input__phone"><input role="combobox" type="search" aria-label="Search">
        <ul class="iti__country-list">${DIAL_CODES.map((c) => `<li role="option">${c}</li>`).join("")}</ul></div>
      <div class="select__container"><div class="select-shell remix-css-b62m3t-container"><div class="wrap">
        <div class="select__control"><div class="select__value-container"><div class="select__input-container remix-css-19bb58m"><input role="combobox" id="cb" aria-expanded="false"></div></div></div>
      </div></div></div>`;
    const input = document.getElementById("cb") as HTMLInputElement;
    const shell = document.querySelector(".select-shell")!;
    let menu: HTMLElement | null = null;
    const render = (filter: string) => {
      if (!menu) {
        menu = document.createElement("div");
        menu.className = "select__menu";
        menu.id = "react-select-cb-listbox";
        shell.appendChild(menu);
        input.setAttribute("aria-controls", menu.id);
        input.setAttribute("aria-expanded", "true");
      }
      const shown = remote && !filter ? [] : options.filter((o) => o.toLowerCase().includes(filter.toLowerCase()));
      menu.replaceChildren(
        ...shown.map((o) => {
          const d = document.createElement("div");
          d.setAttribute("role", "option");
          d.textContent = o;
          d.onclick = () => input.setAttribute("data-picked", o);
          return d;
        }),
      );
    };
    const wrap = document.querySelector(".wrap")!;
    wrap.addEventListener("mouseup", () => render(input.value));
    wrap.addEventListener("keyup", (e) => (e as KeyboardEvent).key === "ArrowDown" && render(input.value));
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.addEventListener("input", () => {
      clearTimeout(timer);
      const q = input.value;
      if (!searchDelayMs) render(q);
      else timer = setTimeout(() => render(q), searchDelayMs);
    });
    return input;
  }

  it("never matches the phone picker's hidden dial codes (Gender ended up as typed 'Man' → Isle of Man)", async () => {
    const input = ghSelect(["Male", "Female", "Decline To Self Identify"]);
    expect(await greenhouseSelect.fill(input, ["Male", "Man"])).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Male");
    expect(input.value).toBe("");
  });

  it("picks No for Hispanic/Latino instead of Norway+47", async () => {
    const input = ghSelect(["Yes", "No", "Decline To Self Identify"]);
    expect(await greenhouseSelect.fill(input, "No")).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("No");
  });

  it("picks Bachelor's Degree from the short degree list without typing", async () => {
    const degrees = ["Associate's Degree", "Bachelor's Degree", "Doctor of Medicine (M.D.)", "Doctor of Philosophy (Ph.D.)", "Engineer's Degree", "High School", "Juris Doctor (J.D.)", "Master of Business Administration (M.B.A.)", "Master's Degree", "Other"];
    const input = ghSelect(degrees);
    expect(await greenhouseSelect.fill(input, degreeCandidates("Bachelor of Arts")!)).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Bachelor's Degree");
  });

  it("treats Location (City) as a remote search despite the dial-code options elsewhere", async () => {
    const input = ghSelect(["Rockville, Connecticut, United States", "Rockville, Maryland, United States"], { remote: true, searchDelayMs: 400 });
    let searches = 0;
    input.addEventListener("input", () => input.value && searches++);
    expect(await greenhouseSelect.fill(input, locationCandidates("Rockville, MD"))).toBe(true);
    expect(input.getAttribute("data-picked")).toBe("Rockville, Maryland, United States");
    expect(searches).toBe(1);
  });
});

describe("officeLocation", () => {
  // Options from Lever's Wealthfront posting (2026-12-14)
  const OPTS = ["Select...", "Palo Alto, CA", "New York City, NY", "Seattle, WA", "San Francisco, CA"];
  it("picks the variant's office", async () => {
    document.body.innerHTML = `<form><label for="o">Which location are you applying for?</label>
      <select id="o">${OPTS.map((o, i) => `<option value="${i ? i : ""}">${o}</option>`).join("")}</select></form>`;
    await fillFields(scanFields(document.body, document), profile, "nyc", null);
    expect((document.getElementById("o") as HTMLSelectElement).value).toBe("2");
  });
  it("leaves it for the user when the posting has no office for the variant (never Seattle, WA for DC)", async () => {
    document.body.innerHTML = `<form><label for="o">Which location are you applying for?</label>
      <select id="o">${OPTS.map((o, i) => `<option value="${i ? i : ""}">${o}</option>`).join("")}</select></form>`;
    const report = await fillFields(scanFields(document.body, document), profile, "dc", null);
    expect((document.getElementById("o") as HTMLSelectElement).value).toBe("");
    expect(report.skipped.find((s) => s.key === "officeLocation")?.reason).toMatch(/no option matches/);
  });
  it("matches the DC office however it is written", () => {
    expect(matchOption(["Seattle, Washington", "Washington, D.C.", "Remote"], OFFICE.dc)).toBe(1);
    expect(matchOption(["Seattle, Washington", "Washington DC Metro Area"], OFFICE.dc)).toBe(1);
  });
});

describe("commute", () => {
  const COMMUTE = "This position is based in NYC. Are you located in the tri-state area and able to commute into the NYC office 2x a week?";
  const mount = (label: string) =>
    (document.body.innerHTML = `<form><fieldset><legend>${label}</legend>
      <label><input type="radio" name="c" value="y">Yes</label><label><input type="radio" name="c" value="n">No</label></fieldset></form>`);
  const yes = () => (document.querySelector("input[value=y]") as HTMLInputElement).checked;

  it("answers Yes when the question names the variant's office (Ro, 2026-12-14)", async () => {
    mount(COMMUTE);
    await fillFields(scanFields(document.body, document), profile, "nyc", null);
    expect(yes()).toBe(true);
  });
  it("leaves another city's office to the user", async () => {
    mount(COMMUTE);
    const report = await fillFields(scanFields(document.body, document), profile, "dc", null);
    expect(yes()).toBe(false);
    expect(report.skipped[0]?.reason).toBe("not about the DC office: answer it yourself");
    mount("This role is based in Austin. Are you able to commute to the office 3 days a week?");
    await fillFields(scanFields(document.body, document), profile, "nyc", null);
    expect(yes()).toBe(false);
  });
});

describe("website", () => {
  const withSite = { ...profile, links: { ...profile.links, website: "https://ada.example.com" } };
  const mount = (portfolio = "") =>
    (document.body.innerHTML = `<form>
      <label for="p">Portfolio URL</label><input id="p" value="${portfolio}">
      <label for="o">Other website</label><input id="o"></form>`);
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement).value;

  it("is entered once per form (Portfolio URL, not also Other website)", async () => {
    mount();
    const report = await fillFields(scanFields(document.body, document), withSite, "nyc", null);
    expect([val("p"), val("o")]).toEqual(["https://ada.example.com", ""]);
    expect(report.skipped.find((s) => s.label === "Other website")?.reason).toBe("already given in another field");
  });
  it("isn't repeated when the user already entered it", async () => {
    mount("https://mine.example.com");
    await fillFields(scanFields(document.body, document), withSite, "nyc", null);
    expect(val("o")).toBe("");
  });
});

describe("text boxes asking yes/no and pay (Lever, 2026-12-14)", () => {
  const p = { ...profile, compExpectation: { nyc: { range: "180000 - 220000", single: 200000 }, dc: null } };
  const val = (id: string) => (document.getElementById(id) as HTMLInputElement).value;

  it("types No for sponsorship and the range for expected compensation", async () => {
    document.body.innerHTML = `<form>
      <label for="s">Do you now or in the future require sponsorship to work in the United States?</label><input id="s">
      <label for="c">What is your expected compensation range?</label><input id="c">
      <label for="r">Are you willing to relocate?</label><input id="r">
      <label for="n">Desired salary</label><input id="n" type="number"></form>`;
    await fillFields(scanFields(document.body, document), p, "nyc", null);
    expect([val("s"), val("c"), val("r"), val("n")]).toEqual(["No", "180000 - 220000", "Yes", "200000"]);
  });
  it("leaves pay blank when the variant has none", async () => {
    document.body.innerHTML = `<form><label for="c">Expected salary</label><input id="c"></form>`;
    const report = await fillFields(scanFields(document.body, document), p, "dc", null);
    expect(val("c")).toBe("");
    expect(report.skipped[0]?.reason).toBe("no value in profile");
  });
  it("uses the single figure only where the field takes just a number", () => {
    const comp = { range: "180000 - 220000", single: 200000 };
    const input = (attrs: string) => {
      document.body.innerHTML = `<input ${attrs}>`;
      return document.querySelector("input")!;
    };
    expect(salaryFor(comp, "Desired salary (numbers only)")).toBe("200000");
    expect(salaryFor(comp, "Expected salary, no ranges please")).toBe("200000");
    expect(salaryFor(comp, "Salary", input('inputmode="numeric"'))).toBe("200000");
    expect(salaryFor(comp, "Salary", input('pattern="[0-9]*"'))).toBe("200000");
    expect(salaryFor(comp, "What is your expected compensation range?", input(""))).toBe("180000 - 220000");
    expect(salaryFor(null, "Salary")).toBeNull();
  });
});

/** Ashby markup and behavior from the live Method form (2026-12-14). */
describe("ashby widgets on an Ashby-shaped page", () => {
  function mount() {
    document.body.innerHTML = `<form>
      <div class="ashby-application-form-autofill-uploader"><input type="file"></div>
      <div class="ashby-application-form-field-entry"><fieldset class="_fieldEntry_x ashby-application-form-input-checkbox-group">
        <label class="_required_x ashby-application-form-question-title" for="q1">We expect this role to sit at one of the listed locations. Are you currently commutable distance or interested in relocating to one of these locations?</label>
        <div><input type="checkbox" id="q1-0" name="Currently located in one of the listed cities"><label for="q1-0">Currently located in one of the listed cities</label></div>
        <div><input type="checkbox" id="q1-1" name="Open to relocating to a city on the job description"><label for="q1-1">Open to relocating to a city on the job description</label></div>
        <div><input type="checkbox" id="q1-2" name="Only considering remote"><label for="q1-2">Only considering remote / won't consider relocation</label></div>
      </fieldset></div>
      <div class="_fieldEntry_x ashby-application-form-field-entry">
        <label class="_required_x ashby-application-form-question-title" for="q2">Have you ever worked at a Series A-C / early-stage company?</label>
        <div class="ashby-application-form-input-yesno">
          <button type="button" aria-pressed="false">Yes</button><button type="button" aria-pressed="false">No</button>
          <input type="checkbox" tabindex="-1" name="q2" style="display:none"></div></div>
      <div class="ashby-application-form-field-entry"><fieldset class="_fieldEntry_x ashby-application-form-input-radio-group">
        <label class="_required_x ashby-application-form-question-title" for="q3">Are you legally authorized to work in the United States?</label>
        <div><input type="radio" id="q3-0" name="q3"><label for="q3-0">Yes </label></div>
        <div><input type="radio" id="q3-1" name="q3"><label for="q3-1">No</label></div></fieldset></div>
      <div class="ashby-application-form-field-entry"><fieldset class="_fieldEntry_x ashby-application-form-input-radio-group">
        <label class="ashby-application-form-question-title" for="g">Gender</label>
        <div><input type="radio" id="g-0" name="g"><label for="g-0">Male</label></div>
        <div><input type="radio" id="g-1" name="g"><label for="g-1">Female</label></div></fieldset></div>
    </form>`;
    const box = document.querySelector(".ashby-application-form-input-yesno")!;
    box.querySelectorAll("button").forEach((b, i, all) =>
      b.addEventListener("click", () => {
        all.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        box.querySelector("input")!.checked = i === 0;
      }),
    );
  }
  const checked = (id: string) => (document.getElementById(id) as HTMLInputElement).checked;

  it("labels option groups by the question title and skips the autofill uploader", () => {
    mount();
    const rows = scanFields(document.body, document, ashby).map((f) => `${f.key} | ${f.kind} | ${f.required ? "req" : "opt"} | ${f.options?.length}`);
    expect(rows).toEqual(["relocate | checkbox | req | 3", "earlyStage | checkbox | req | 1", "workAuth | radio | req | 2", "eeoGender | radio | opt | 2"]);
  });

  it("answers relocation, the yes/no buttons, work authorization and gender", async () => {
    mount();
    const report = await fillFields(scanFields(document.body, document, ashby), profile, "nyc", null, document, ashby);
    expect([checked("q1-0"), checked("q1-1"), checked("q1-2")]).toEqual([false, true, false]);
    expect(Array.from(document.querySelectorAll("button")).map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(checked("q3-0")).toBe(true);
    expect(checked("g-0")).toBe(true);
    expect(report.filled.map((f) => f.key)).toEqual(["relocate", "earlyStage", "workAuth", "eeoGender"]);
    // A pressed button counts as answered, so a second fill leaves it alone.
    expect(scanFields(document.body, document, ashby)[1]!.filled).toBe(true);
  });

  it("picks the variant's city from a relocation city list (Lever, Wealthfront)", async () => {
    document.body.innerHTML = `<form><fieldset><legend>Many of our team members collaborate in person in Palo Alto, New York or Seattle. Would you be open to relocating to any of these locations?</legend>
      ${["Palo Alto", "New York", "Seattle", "Not Interested"].map((o, i) => `<label><input type="checkbox" name="r" value="${i}">${o}</label>`).join("")}</fieldset></form>`;
    await fillFields(scanFields(document.body, document), profile, "nyc", null);
    expect(Array.from(document.querySelectorAll<HTMLInputElement>("input")).map((x) => x.checked)).toEqual([false, true, false, false]);
  });

  it("presses No when the profile says no", async () => {
    mount();
    await fillFields(scanFields(document.body, document, ashby), { ...profile, earlyStageExperience: false }, "nyc", null, document, ashby);
    expect(Array.from(document.querySelectorAll("button")).map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
  });
});

describe("fillForm", () => {
  it("fills fields revealed by an earlier answer (race appears after Hispanic/Latino = No)", async () => {
    document.body.innerHTML = `<form>
      <label for="hl">Are you Hispanic/Latino?</label>
      <select id="hl"><option value="">Select...</option><option value="y">Yes</option><option value="n">No</option></select></form>`;
    document.getElementById("hl")!.addEventListener("change", (e) => {
      if ((e.target as HTMLSelectElement).value !== "n" || document.getElementById("race")) return;
      setTimeout(() => {
        document.querySelector("form")!.insertAdjacentHTML(
          "beforeend",
          `<label for="race">Please identify your race</label>
           <select id="race"><option value="">Select...</option><option value="a">Asian</option><option value="w">White</option></select>`,
        );
      }, 20);
    });
    const p = { ...profile, eeo: { ...profile.eeo, hispanicLatino: "No", race: "White" } };
    const report = await fillForm(() => scanFields(document.body, document), p, "nyc", null);
    expect((document.getElementById("hl") as HTMLSelectElement).value).toBe("n");
    expect((document.getElementById("race") as HTMLSelectElement).value).toBe("w");
    expect(report.filled.map((f) => f.key)).toEqual(["eeoHispanic", "eeoRace"]);
  });
});

/**
 * Lever-shaped widgets, behavior copied from the live Wealthfront form (2026-12-14):
 * the location search runs on keydown (debounced), a row is chosen on mousedown, and blur while
 * the dropdown is showing clears the input and the hidden selectedLocation.
 */
describe("lever widgets on a Lever-shaped page", () => {
  const ROWS: Record<string, string[]> = {
    "New York, NY": ["New York, NY, USA", "New York Mills, MN, USA"],
    "Boston, MA": ["Boston, MA, USA", "South Boston, VA, USA"],
  };
  let searches: string[] = [];
  function mount() {
    searches = [];
    document.body.innerHTML = `<form><ul>
      <li class="application-question"><label><div class="application-label">Current location </div>
        <div class="application-field"><input class="location-input" id="location-input" type="text" name="location">
          <input id="selected-location" type="hidden" name="selectedLocation">
          <div class="dropdown-container" style="display:none"><div class="dropdown-results"></div></div></div></label></li>
      <li class="application-question"><div class="application-label">What university did you attend?<span class="required">✱</span></div>
        <div class="application-field"><select id="uni" class="select2-hidden-accessible" aria-hidden="true" tabindex="-1" required>
          <option value="">Select a university or college</option><option value="1">Boston College</option><option value="2">Boston University</option></select>
          <span class="select2 select2-container"><span class="select2-selection" role="combobox" aria-labelledby="s2r"><span id="s2r">Select a university or college</span></span></span></div></li>
      <li class="application-question"><label><div class="application-label">Highest Education Completed?</div>
        <div class="application-field"><select id="deg"><option value="">Select…</option><option value="hs">High School Diploma</option><option value="ba">Bachelor's Degree</option></select></div></label></li>
      <li class="application-question"><label><div class="application-label">What was your major field of study?</div>
        <div class="application-field"><input type="text" id="major" name="major"></div></label></li>
    </ul></form>`;
    const input = document.getElementById("location-input") as HTMLInputElement;
    const hidden = document.getElementById("selected-location") as HTMLInputElement;
    const box = document.querySelector<HTMLElement>(".dropdown-container")!;
    const results = document.querySelector(".dropdown-results")!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    input.addEventListener("input", () => (box.style.display = "block")); // input only shows the box
    input.addEventListener("keydown", (e) => {
      if (["ArrowUp", "ArrowDown", "Enter"].includes(e.key)) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        searches.push(input.value);
        results.innerHTML = (ROWS[input.value] ?? [])
          .map((r, i) => `<div class="dropdown-location" id="location-${i}">${r}</div>`)
          .join("");
        results.querySelectorAll<HTMLElement>(".dropdown-location").forEach((row) =>
          row.addEventListener("mousedown", () => {
            input.value = row.textContent!;
            hidden.value = JSON.stringify({ name: row.textContent, id: row.id });
            box.style.display = "none";
          }),
        );
      }, 100);
    });
    input.addEventListener("blur", () => {
      if (box.style.display !== "none") {
        input.value = "";
        hidden.value = "";
      }
    });
    return { input, hidden };
  }
  const lp: FlatProfile = { ...profile, location: "Boston, MA", education: { school: "Boston University", degree: "Bachelor of Arts", field: "Mathematics", year: "2010" } };

  it("scans the select2 university picker and Lever's education wording", () => {
    mount();
    const rows = scanFields(document.body, document, lever).map((f) => `${f.key} | ${f.kind} | ${f.required ? "req" : "opt"} | ${f.filled}`);
    expect(rows).toEqual(["location | text | opt | false", "school | select | req | false", "degree | select | opt | false", "discipline | text | opt | false"]);
  });

  it("searches the location on keydown, picks the row by mousedown, and the value survives blur", async () => {
    const { input, hidden } = mount();
    const report = await fillFields(scanFields(document.body, document, lever), lp, "nyc", null, document, lever);
    input.dispatchEvent(new Event("blur"));
    expect(input.value).toBe("Boston, MA, USA");
    expect(JSON.parse(hidden.value).name).toBe("Boston, MA, USA");
    expect(searches).toEqual(["Boston, MA"]);
    expect((document.getElementById("uni") as HTMLSelectElement).value).toBe("2");
    expect((document.getElementById("deg") as HTMLSelectElement).value).toBe("ba");
    expect((document.getElementById("major") as HTMLInputElement).value).toBe("Mathematics");
    expect(report.filled.map((f) => f.key)).toEqual(["location", "school", "degree", "discipline"]);
  });

  it("counts the location as filled only once a row was picked", () => {
    const { input, hidden } = mount();
    input.value = "Boston";
    expect(scanFields(document.body, document, lever)[0]!.filled).toBe(false);
    hidden.value = '{"name":"Boston, MA, USA"}';
    expect(scanFields(document.body, document, lever)[0]!.filled).toBe(true);
  });

  it("clears the location and reports it when no row matches", async () => {
    const { input, hidden } = mount();
    const report = await fillFields(scanFields(document.body, document, lever), { ...lp, location: "Nowhere, ZZ" }, "nyc", null, document, lever);
    expect(input.value).toBe("");
    expect(hidden.value).toBe("");
    expect(report.skipped.find((s) => s.key === "location")?.reason).toMatch(/couldn't pick/);
  }, 6000);
});
