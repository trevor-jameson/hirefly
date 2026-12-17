import fs from "node:fs";
import path from "node:path";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import {
  applications,
  dedupeKey,
  jobs,
  loadProfile,
  openDb,
  variantForLocation,
  type DB,
  type VariantKey,
} from "@cjs/core";
import { llm, MODELS } from "./llm.js";
import { AnswerRequest, ApproveRequest, approveAnswer, draftAnswer } from "./answer.js";
import { resumePath } from "./context.js";
import { registerInbox } from "./inbox.js";
import { registerQueue } from "./queue.js";

export const PORT = Number(process.env.CJS_PORT ?? 4517);

/**
 * Fixed IDs of our unpacked extensions (each manifest carries a `key`, so the ID doesn't depend on
 * the folder it's loaded from): the autofill extension and the job collector.
 * `CJS_EXTENSION_IDS` (comma-separated) replaces the list.
 */
export const EXTENSION_IDS = (process.env.CJS_EXTENSION_IDS ?? "bfkckgjnepjmlhmfabhhcdlkcdljkkhc,lkljepoclaadfiaegehijbhjecelmbhg")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

/** No Origin (curl, the CLI, same-origin GETs), one of our extensions, or a localhost page. */
export function allowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  if (origin.startsWith("chrome-extension://")) return EXTENSION_IDS.includes(origin.slice("chrome-extension://".length));
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

const Variant = z.enum(["nyc", "dc"]);
const SOURCES_FROM_ATS = { greenhouse: "greenhouse", lever: "lever", ashby: "ashby" } as const;

export const JobUpsert = z.object({
  url: z.string().url(),
  company: z.string().min(1),
  title: z.string().min(1),
  location: z.string().nullish(),
  ats: z.enum(["greenhouse", "lever", "ashby", "other"]).default("other"),
  jdText: z.string().nullish(),
});

export function upsertJob(db: DB, j: z.infer<typeof JobUpsert>): number {
  const key = dedupeKey(j.company, j.title, j.location);
  const existing = db.select({ id: jobs.id }).from(jobs).where(eq(jobs.dedupeKey, key)).get();
  if (existing) {
    if (j.jdText) db.update(jobs).set({ jdText: j.jdText }).where(eq(jobs.id, existing.id)).run();
    return existing.id;
  }
  const row = db
    .insert(jobs)
    .values({
      source: j.ats === "other" ? "manual" : SOURCES_FROM_ATS[j.ats],
      companyName: j.company,
      title: j.title,
      location: j.location ?? null,
      url: j.url,
      applyUrl: j.url,
      jdText: j.jdText ?? null,
      dedupeKey: key,
      triage: "passed",
      status: "queued",
    })
    .returning({ id: jobs.id })
    .get();
  return row.id;
}

/** `discoveryConfig`: path to `discovery.yaml` (saved searches); defaults to `data/discovery.yaml`. */
export function buildServer(db: DB = openDb(), opts: { discoveryConfig?: string } = {}) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 2 * 1024 * 1024 });

  // Only our extensions and the local dashboard may call us. CORS alone only hides responses, so a
  // request from any other origin is refused before it reaches a route.
  app.register(cors, { origin: (origin, cb) => cb(null, allowedOrigin(origin)) });
  app.addHook("onRequest", async (req, reply) => {
    if (!allowedOrigin(req.headers.origin)) return reply.status(403).send({ error: "origin not allowed" });
  });

  app.setErrorHandler((err: Error & { statusCode?: number; issues?: unknown }, _req, reply) => {
    if (err instanceof z.ZodError) return reply.status(400).send({ error: "invalid request", issues: err.issues });
    app.log.error(err);
    return reply.status(err.statusCode ?? 500).send({ error: err.message });
  });

  app.get("/health", async () => ({ ok: true }));

  app.get("/profile", async (req) => {
    const q = z.object({ location: z.string().optional(), variant: Variant.optional() }).parse(req.query);
    const variant: VariantKey = q.variant ?? variantForLocation(q.location);
    const p = loadProfile();
    const { variants, ...base } = p;
    return { variant, profile: { ...base, ...variants[variant] } };
  });

  app.get("/resume/:variant", async (req, reply) => {
    const { variant } = z.object({ variant: Variant }).parse(req.params);
    const file = resumePath(loadProfile(), variant);
    const name = path.basename(file);
    const type = name.endsWith(".pdf")
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    return reply
      .header("content-type", type)
      .header("x-filename", encodeURIComponent(name))
      .header("access-control-expose-headers", "x-filename")
      .send(fs.createReadStream(file));
  });

  app.post("/jobs/upsert", async (req) => ({ jobId: upsertJob(db, JobUpsert.parse(req.body)) }));

  app.post("/answer", async (req) => draftAnswer(db, AnswerRequest.parse(req.body)));

  app.post("/answer/approve", async (req) => approveAnswer(db, ApproveRequest.parse(req.body)));

  app.post("/applications", async (req) => {
    const body = JobUpsert.extend({ jobId: z.number().int().optional() }).parse(req.body);
    const jobId = body.jobId ?? upsertJob(db, body);
    const dup = db
      .select({ id: applications.id })
      .from(applications)
      .where(and(eq(applications.jobId, jobId)))
      .orderBy(desc(applications.appliedAt))
      .get();
    if (dup) return { applicationId: dup.id, jobId, duplicate: true };
    const row = db.insert(applications).values({ jobId }).returning({ id: applications.id }).get();
    db.update(jobs).set({ status: "applied" }).where(eq(jobs.id, jobId)).run();
    return { applicationId: row.id, jobId, duplicate: false };
  });

  registerQueue(app, db, opts);
  registerInbox(app, db);

  app.post("/llm/ping", async () =>
    llm({
      model: MODELS.triage,
      system: "Respond only via the structured output.",
      prompt: "Return pong=true.",
      schema: z.object({ pong: z.boolean() }),
      retries: 0,
      timeoutMs: 60_000,
    }),
  );

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = buildServer();
  app.listen({ port: PORT, host: "127.0.0.1" }).catch((e) => {
    app.log.error(e);
    process.exit(1);
  });
}
