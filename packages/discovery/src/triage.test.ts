import { describe, expect, it, vi } from "vitest";
import { triage } from "./triage.js";
import type { LlmFn, RawPosting } from "./types.js";

const post = (i: number): RawPosting => ({ source: "t", title: `SWE ${i}`, company: `Co ${i}`, location: "New York, NY", url: `u${i}` });

describe("triage", () => {
  it("batches by 25 with global ids and keeps only in-range verdicts", async () => {
    const prompts: string[] = [];
    const llm = vi.fn(async (opts: { prompt: string }) => {
      prompts.push(opts.prompt);
      const ids = [...opts.prompt.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]));
      // model also returns a bogus out-of-range id, and skips the last id of each batch
      const results = [...ids.slice(0, -1), 999].map((id) => ({ id, reject: id === 3, flags: id === 3 ? ["adtech"] : [], reason: "r" }));
      return { data: { results }, costUsd: 0, durationMs: 0 };
    }) as unknown as LlmFn;

    const v = await triage(Array.from({ length: 30 }, (_, i) => post(i)), llm);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toMatch(/^\[25\] SWE 25 — Co 25$/m);
    expect(v.get(3)).toMatchObject({ reject: true, flags: ["adtech"] });
    expect(v.has(24)).toBe(false); // skipped → stays pending
    expect(v.has(999)).toBe(false);
    expect(v.size).toBe(28);
  });

  it("makes no call for an empty list", async () => {
    const llm = vi.fn() as unknown as LlmFn;
    expect((await triage([], llm)).size).toBe(0);
    expect(llm).not.toHaveBeenCalled();
  });
});
