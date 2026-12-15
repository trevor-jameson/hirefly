import { spawn } from "node:child_process";
import { z } from "zod";

/** Sole Claude entrypoint. Wraps headless `claude -p` (runs on the user's subscription). */

export const MODELS = {
  triage: "claude-haiku-5-5",
  draft: "claude-sonnet-5-5",
  deep: "claude-opus-5-5",
} as const;

export interface LlmOptions<T extends z.ZodType> {
  prompt: string;
  system: string;
  schema: T;
  model?: string;
  /**
   * "none": no tools, no MCP, no user settings (fast, cheap, deterministic context).
   * "connectors": claude.ai connectors (Gmail etc.) available; built-in tools still off.
   */
  tools?: "none" | "connectors";
  allowedTools?: string[];
  timeoutMs?: number;
  retries?: number;
  maxBudgetUsd?: number;
}

export interface LlmResult<T> {
  data: T;
  costUsd: number;
  durationMs: number;
}

export class LlmError extends Error {
  constructor(message: string, readonly detail?: unknown) {
    super(message);
  }
}

const MAX_CONCURRENCY = Number(process.env.CJS_LLM_CONCURRENCY ?? 3);
let active = 0;
const waiters: Array<() => void> = [];

async function acquire() {
  if (active < MAX_CONCURRENCY) {
    active++;
    return;
  }
  await new Promise<void>((r) => waiters.push(r));
  active++;
}
function release() {
  active--;
  waiters.shift()?.();
}

/** claude's validator rejects the draft-2020-12 `$schema` URI zod emits; the body is compatible. */
export function toCliSchema(schema: z.ZodType): object {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export function buildArgs(opts: LlmOptions<z.ZodType>): string[] {
  const args = [
    "-p",
    "--output-format", "json",
    "--model", opts.model ?? MODELS.draft,
    "--system-prompt", opts.system,
    "--json-schema", JSON.stringify(toCliSchema(opts.schema)),
    "--no-session-persistence",
    "--setting-sources", "",
    "--tools", "",
  ];
  if ((opts.tools ?? "none") === "none") args.push("--strict-mcp-config");
  if (opts.allowedTools?.length) args.push("--allowedTools", ...opts.allowedTools);
  if (opts.maxBudgetUsd) args.push("--max-budget-usd", String(opts.maxBudgetUsd));
  return args;
}

/**
 * claude.ai connectors connect asynchronously by default, so a headless turn can start before
 * Gmail's tools exist and the model silently answers without them. Block until they're connected.
 */
export function buildEnv(opts: Pick<LlmOptions<z.ZodType>, "tools">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_ENTRYPOINT: "cjs-service" };
  if (opts.tools === "connectors") env.MCP_CONNECTION_NONBLOCKING = "false";
  return env;
}

const ResultEnvelope = z.object({
  is_error: z.boolean(),
  structured_output: z.unknown().optional(),
  result: z.string().optional(),
  total_cost_usd: z.number().optional(),
  duration_ms: z.number().optional(),
  subtype: z.string().optional(),
});

function runOnce(args: string[], prompt: string, timeoutMs: number, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CJS_CLAUDE_BIN ?? "claude", args, {
      stdio: ["pipe", "pipe", "pipe"],
      env,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new LlmError(`claude -p timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new LlmError(`failed to spawn claude: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out) reject(new LlmError(`claude exited ${code}: ${err.trim().slice(0, 500)}`));
      else resolve(out);
    });
    child.stdin.end(prompt);
  });
}

export async function llm<T extends z.ZodType>(opts: LlmOptions<T>): Promise<LlmResult<z.infer<T>>> {
  const args = buildArgs(opts);
  const childEnv = buildEnv(opts);
  const retries = opts.retries ?? 2;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    await acquire();
    try {
      const raw = await runOnce(args, opts.prompt, timeoutMs, childEnv);
      const env = ResultEnvelope.parse(JSON.parse(raw));
      if (env.is_error) throw new LlmError(`claude returned error (${env.subtype})`, env.result);
      const parsed = opts.schema.safeParse(env.structured_output);
      if (!parsed.success) throw new LlmError("structured output failed validation", parsed.error.issues);
      return { data: parsed.data, costUsd: env.total_cost_usd ?? 0, durationMs: env.duration_ms ?? 0 };
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    } finally {
      release();
    }
  }
  throw lastErr instanceof LlmError ? lastErr : new LlmError(String(lastErr));
}
