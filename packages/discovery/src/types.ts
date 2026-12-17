import type { z } from "zod";
import type { DB } from "@cjs/core";
import type { LlmOptions, LlmResult } from "@cjs/service/llm";

/** A posting as a source reports it, before normalization, dedupe and triage. */
export interface RawPosting {
  source: string;
  /** Stable id within the source (e.g. LinkedIn job id). Dedupes across repeat alerts. */
  externalId?: string | null;
  title: string;
  company: string;
  location?: string | null;
  url: string;
  /** Salary as displayed, e.g. "$150K/yr - $190K/yr". Parsed by `parseSalary`. */
  salary?: string | null;
  postedAt?: Date | null;
  jdText?: string | null;
  /** Set when the board states it in structured data; otherwise the rules infer it from `location`. */
  workMode?: "onsite" | "hybrid" | "remote" | null;
}

export type LlmFn = <T extends z.ZodType>(opts: LlmOptions<T>) => Promise<LlmResult<z.infer<T>>>;

export interface SourceContext {
  db: DB;
  llm: LlmFn;
  now: Date;
  log: (msg: string) => void;
}

/**
 * What one fetch produced. `commit` runs only after the postings are stored (never on --dry-run),
 * so a crash mid-run re-fetches instead of losing postings. Email sources mark messages ingested there.
 */
export interface SourceBatch {
  postings: RawPosting[];
  commit(): void;
}

/**
 * One discovery source. Email sources are built with `emailSource` (sources/email.ts); push sources
 * (boards the collector extension feeds) with `inboxSource` (sources/inbox.ts); web or API sources
 * implement `fetch` directly.
 */
export interface Source {
  id: string;
  fetch(ctx: SourceContext): Promise<SourceBatch>;
}
