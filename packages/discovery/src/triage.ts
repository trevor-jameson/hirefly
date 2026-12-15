import { z } from "zod";
import { MODELS } from "@cjs/service/llm";
import type { LlmFn, RawPosting } from "./types.js";

export type TriageInput = Pick<RawPosting, "title" | "company" | "location" | "salary" | "jdText">;

/**
 * LLM pass over postings the rules let through: catches what keywords can't, mainly defense /
 * government-contractor and adtech companies identified by name alone (alert emails carry no JD).
 */

export const TRIAGE_SYSTEM = `You screen job postings for one candidate. Respond only via the structured output.

Reject a posting when any of these holds:
- defense: the company is a defense contractor, government/intelligence contractor, or primarily serves DoD, the intelligence community, or federal civilian agencies; or the role needs a security clearance.
- adtech: the company's main business is advertising technology (ad exchanges, DSPs/SSPs, ad networks, programmatic, marketing-attribution ad platforms).
- remote: the role is fully remote.
- location: the role is not in the New York City metro or the Washington DC metro (DC, Northern Virginia, suburban Maryland).

Judge from the company name, title, location and any description given, using what you know about the company. When you don't recognize the company and nothing in the posting signals a problem, do not reject. Keep reasons under 15 words.`;

export const TriageItem = z.object({
  id: z.number().int(),
  reject: z.boolean(),
  flags: z.array(z.enum(["defense", "adtech", "remote", "location"])),
  reason: z.string(),
});
export const TriageOutput = z.object({ results: z.array(TriageItem) });
export type TriageVerdict = z.infer<typeof TriageItem>;

const BATCH = 25;
const JD_CHARS = 1500;

function describe(p: TriageInput, id: number): string {
  const lines = [`[${id}] ${p.title} — ${p.company}`, `location: ${p.location ?? "unknown"}`];
  if (p.salary) lines.push(`salary: ${p.salary}`);
  if (p.jdText) lines.push(`description: ${p.jdText.slice(0, JD_CHARS)}`);
  return lines.join("\n");
}

/**
 * Verdicts keyed by the posting's index in `postings`. A posting the model skipped gets no verdict
 * (left `pending`, retried next run) rather than a guess.
 */
export async function triage(postings: TriageInput[], llm: LlmFn): Promise<Map<number, TriageVerdict>> {
  const out = new Map<number, TriageVerdict>();
  for (let start = 0; start < postings.length; start += BATCH) {
    const chunk = postings.slice(start, start + BATCH);
    const { data } = await llm({
      model: MODELS.triage,
      system: TRIAGE_SYSTEM,
      prompt: `Screen these ${chunk.length} postings. Return one result per [id].\n\n${chunk.map((p, i) => describe(p, start + i)).join("\n\n")}`,
      schema: TriageOutput,
      timeoutMs: 120_000,
    });
    for (const r of data.results) if (r.id >= start && r.id < start + chunk.length) out.set(r.id, r);
  }
  return out;
}
