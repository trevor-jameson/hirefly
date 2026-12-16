import { normCompany } from "@cjs/core";
import type { DiscoveryConfig } from "./config.js";
import type { RawPosting } from "./types.js";

/** Deterministic first pass. Cheap, testable, and removes most postings before any LLM call. */

export type WorkMode = "onsite" | "hybrid" | "remote" | "unknown";

export interface Salary {
  min: number;
  max: number;
}

export interface RuleResult {
  pass: boolean;
  reason: string;
  metro: string | null;
  workMode: WorkMode;
  salary: Salary | null;
}

const HOURS_PER_YEAR = 2080;

/**
 * Annual salary from display text: "$150K/yr - $190K/yr", "$150,000 - $190,000", "$85/hr", "$1.2M".
 * Returns null when no dollar figure is present.
 */
export function parseSalary(text: string | null | undefined): Salary | null {
  if (!text) return null;
  const nums = [...text.matchAll(/\$\s*([\d,]+(?:\.\d+)?)\s*([km])?/gi)].map((m) => {
    const n = Number(m[1]!.replace(/,/g, ""));
    const unit = m[2]?.toLowerCase();
    return unit === "k" ? n * 1_000 : unit === "m" ? n * 1_000_000 : n;
  });
  if (!nums.length) return null;
  const hourly = /\/\s*h(ou)?r|per hour|hourly/i.test(text);
  const annual = nums.map((n) => Math.round(hourly ? n * HOURS_PER_YEAR : n));
  return { min: Math.min(...annual), max: Math.max(...annual) };
}

export function workModeOf(location: string | null | undefined): WorkMode {
  const l = (location ?? "").toLowerCase();
  if (/\bhybrid\b/.test(l)) return "hybrid";
  if (/\bremote\b/.test(l)) return "remote";
  if (/\bon[- ]?site\b|in[- ]office/.test(l)) return "onsite";
  return "unknown";
}

const re = (src: string) => new RegExp(src, "i");
const anyMatch = (patterns: string[], text: string) => patterns.find((p) => re(p).test(text));

export function metroOf(location: string | null | undefined, cfg: DiscoveryConfig): string | null {
  if (!location) return null;
  for (const [metro, patterns] of Object.entries(cfg.metros)) if (anyMatch(patterns, location)) return metro;
  return null;
}

export function applyRules(p: RawPosting, cfg: DiscoveryConfig): RuleResult {
  const workMode = p.workMode ?? workModeOf(p.location);
  const metro = metroOf(p.location, cfg);
  const salary = parseSalary(p.salary);
  const base = { metro, workMode, salary };
  const reject = (reason: string): RuleResult => ({ ...base, pass: false, reason });

  const blocked = cfg.blockCompanies[normCompany(p.company)];
  if (blocked !== undefined) return reject(`blocked company: ${blocked || p.company}`);

  if (!anyMatch(cfg.titleInclude, p.title)) return reject("title: not a target role");
  const excluded = anyMatch(cfg.titleExclude, p.title);
  if (excluded) return reject(`title: excluded (${excluded})`);

  if (workMode === "remote") return reject("remote-only");
  if (p.location && !metro) return reject(`location: outside target metros (${p.location})`);

  const textHit = anyMatch(cfg.textReject, `${p.title}\n${p.jdText ?? ""}`);
  if (textHit) return reject(`text: ${textHit}`);

  const floor = metro ? cfg.compFloor[metro] : undefined;
  if (salary && floor && salary.max < floor) return reject(`comp: max $${salary.max.toLocaleString()} < floor $${floor.toLocaleString()}`);

  return { ...base, pass: true, reason: p.location ? "rules passed" : "rules passed (no location given)" };
}
