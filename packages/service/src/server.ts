import Fastify from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";
import { openDb, type DB } from "@cjs/core";
import { llm, MODELS } from "./llm.js";

export const PORT = Number(process.env.CJS_PORT ?? 4517);

export function buildServer(db: DB = openDb()) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

  // Only the extension and local dashboard may call us.
  app.register(cors, {
    origin: (origin, cb) =>
      cb(null, !origin || origin.startsWith("chrome-extension://") || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)),
  });

  void db; // routes added in phase 2+

  app.get("/health", async () => ({ ok: true }));

  app.post("/llm/ping", async () => {
    const r = await llm({
      model: MODELS.triage,
      system: "Respond only via the structured output.",
      prompt: "Return pong=true.",
      schema: z.object({ pong: z.boolean() }),
      retries: 0,
      timeoutMs: 60_000,
    });
    return r;
  });

  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const app = buildServer();
  app.listen({ port: PORT, host: "127.0.0.1" }).catch((e) => {
    app.log.error(e);
    process.exit(1);
  });
}
