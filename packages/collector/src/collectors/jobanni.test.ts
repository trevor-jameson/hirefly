import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { collect, type Collector, type InboxItem } from "../collect.js";
import { flightRows, flightStream } from "../flight.js";
import { collectorFor } from "./index.js";
import { extractJobanniJobs, jobanniCollector, jobanniTotal } from "./jobanni.js";

const fixture = (name: string) => fs.readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");

describe("flight stream", () => {
  it("reads rows split across chunks and text rows measured in UTF-8 bytes", () => {
    const text = "Pay — $1"; // the dash is 3 bytes
    const len = new TextEncoder().encode(text).length.toString(16);
    const stream = `1:"$Sreact.fragment"\n2:T${len},${text}3:{"a":"$2"}\n`;
    const html = [stream.slice(0, 7), stream.slice(7, 20), stream.slice(20)]
      .map((c) => `<script>self.__next_f.push(${JSON.stringify([1, c])})</script>`)
      .join("");
    const rows = flightRows(flightStream(`<script>(self.__next_f=self.__next_f||[]).push([0])</script>${html}`));
    expect(rows.get("2")).toBe(text);
    expect(rows.get("3")).toBe('{"a":"$2"}');
  });
});

describe("jobanni collector", () => {
  it("extracts every job on a search page with descriptions resolved", () => {
    const jobs = extractJobanniJobs(fixture("jobanni-search-nyc.html"));
    expect(jobs).toEqual(JSON.parse(fixture("jobanni-records-nyc.json")));
    expect(jobs).toHaveLength(10);
    expect(jobs.every((j) => j.description?.startsWith("<"))).toBe(true);
    expect(jobs.find((j) => j.companyName === "Gusto, Inc.")).toMatchObject({
      url: "https://job-boards.greenhouse.io/gusto/jobs/8417534",
      workplaceTypes: ["hybrid"],
      footer: expect.stringContaining("At Gusto, we don't use titles"),
    });
    expect(jobs.find((j) => j.companyName === "MongoDB")?.footer).toBeNull(); // "" footer
  });

  it("returns nothing for a page without job records", () => {
    expect(extractJobanniJobs("<html><body>Just a moment...</body></html>")).toEqual([]);
    expect(jobanniTotal("<html><body>Just a moment...</body></html>")).toBeNull();
  });

  it("reads the search's total result count", () => {
    expect(jobanniTotal(fixture("jobanni-search-nyc.html"))).toBe(1716);
  });

  it("matches search pages only and pages by result offset, keeping the search", () => {
    const start = new URL("https://jobanni.com/search?q=software+engineer&location=New+York+City,+United+States&type=hybrid,onsite&from=180");
    expect(collectorFor(start)).toBe(jobanniCollector);
    expect(collectorFor("https://jobanni.com/jobs/01a2")).toBeNull();
    expect(collectorFor("https://example.com/search")).toBeNull();
    const next = new URL(jobanniCollector.pageUrl(start, 20));
    expect(Object.fromEntries(next.searchParams)).toEqual({ q: "software engineer", location: "New York City, United States", type: "hybrid,onsite", from: "20" });
  });
});

describe("collect", () => {
  const items = (ids: string[]): InboxItem[] => ids.map((externalId) => ({ externalId, payload: {} }));
  /** A board whose page at offset N lists `pages[N / 2]`. */
  const board = (pages: string[][]): Collector => ({
    id: "fake",
    matches: () => true,
    pageUrl: (_s, offset) => String(offset),
    extract: (html) => items(pages[Number(html) / 2] ?? []),
  });
  const deps = (known: Set<string>) => ({
    fetchText: vi.fn(async (url: string) => url),
    push: vi.fn(async (_source: string, its: InboxItem[]) => {
      const k = its.filter((i) => known.has(i.externalId)).map((i) => i.externalId);
      return { received: its.length, inserted: its.length - k.length, known: k };
    }),
    sleep: vi.fn(async (_ms: number) => {}),
  });
  const start = new URL("https://x/");

  it("pushes page by page and stops at the first page with a known job", async () => {
    const d = deps(new Set(["d"]));
    const r = await collect(board([["a", "b"], ["c", "d"], ["e", "f"]]), start, d, { delayMs: 1500 });
    expect(r).toEqual({ pages: 2, received: 4, inserted: 3, stopped: "known" });
    expect(d.fetchText.mock.calls.map((c) => c[0])).toEqual(["0", "2"]);
    expect(d.sleep.mock.calls).toEqual([[1500]]); // between pages, never before the first
  });

  it("stops on an empty page or the page cap", async () => {
    expect(await collect(board([["a", "b"]]), start, deps(new Set()))).toMatchObject({ pages: 2, inserted: 2, stopped: "empty" });
    const many = Array.from({ length: 20 }, (_, i) => [`x${i}`, `y${i}`]);
    const d = deps(new Set());
    expect(await collect(board(many), start, d, { maxPages: 3 })).toMatchObject({ pages: 3, inserted: 6, stopped: "max-pages" });
    expect(d.fetchText).toHaveBeenCalledTimes(3);
  });

  it("backfill pages past known jobs and stops at the stated total", async () => {
    const d = deps(new Set(["a", "b", "c"]));
    const pages = [["a", "b"], ["c", "d"], ["e", "f"], ["g", "h"]];
    const r = await collect({ ...board(pages), total: () => 6 }, start, d, { mode: "backfill" });
    expect(r).toEqual({ pages: 3, received: 6, inserted: 3, stopped: "end" });
    expect(d.fetchText.mock.calls.map((c) => c[0])).toEqual(["0", "2", "4"]);
    expect(d.sleep.mock.calls).toEqual([[1500], [1500]]);
  });

  it("a normal run also stops at the stated total", async () => {
    const r = await collect({ ...board([["a", "b"], ["c", "d"]]), total: () => 2 }, start, deps(new Set()));
    expect(r).toMatchObject({ pages: 1, stopped: "end" });
  });

  it("caps a backfill at 50 pages with a pause between requests by default", async () => {
    const d = deps(new Set(["x0"]));
    const many = Array.from({ length: 80 }, (_, i) => [`x${i}`]);
    const r = await collect({ ...board(many), pageUrl: (_s, o) => String(o * 2) }, start, d, { mode: "backfill" });
    expect(r).toMatchObject({ pages: 50, inserted: 49, stopped: "max-pages" });
    expect(d.sleep).toHaveBeenCalledTimes(49);
    expect(d.sleep.mock.calls.every(([ms]) => ms >= 1000)).toBe(true);
  });

  it("caps a run at 10 pages with a pause between requests by default", async () => {
    const d = deps(new Set());
    const many = Array.from({ length: 50 }, (_, i) => [`x${i}`]);
    const r = await collect({ ...board(many), pageUrl: (_s, o) => String(o * 2) }, start, d);
    expect(r).toMatchObject({ pages: 10, stopped: "max-pages" });
    expect(d.sleep.mock.calls.every(([ms]) => ms >= 1000)).toBe(true);
  });
});
