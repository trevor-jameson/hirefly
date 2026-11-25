import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildArgs } from "./llm.js";

describe("buildArgs", () => {
  const base = { prompt: "p", system: "s", schema: z.object({ a: z.string() }) };
  it("isolates context when tools=none", () => {
    const args = buildArgs(base);
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(JSON.parse(args[args.indexOf("--json-schema") + 1]!)).toMatchObject({ type: "object", required: ["a"] });
    expect(JSON.parse(args[args.indexOf("--json-schema") + 1]!)).not.toHaveProperty("$schema");
  });
  it("keeps connectors when requested", () => {
    const args = buildArgs({ ...base, tools: "connectors", allowedTools: ["mcp__claude_ai_Gmail__search_threads"] });
    expect(args).not.toContain("--strict-mcp-config");
    expect(args).toContain("mcp__claude_ai_Gmail__search_threads");
  });
});
