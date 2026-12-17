import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import { asc, eq } from "drizzle-orm";
import * as schema from "./schema.js";
import { DEDUPE_KEY_VERSION, dedupeKey } from "./normalize.js";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
export const DATA_DIR = process.env.CJS_DATA_DIR ?? path.join(REPO_ROOT, "data");
const MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../drizzle");

export type DB = ReturnType<typeof openDb>;

export function openDb(file = process.env.CJS_DB ?? path.join(DATA_DIR, "jobsearch.db")) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS });
  if ((sqlite.pragma("user_version", { simple: true }) as number) < DEDUPE_KEY_VERSION) {
    sqlite.transaction(() => {
      rekeyJobs(db);
      sqlite.pragma(`user_version = ${DEDUPE_KEY_VERSION}`);
    })();
  }
  return db;
}

/**
 * Recompute every job's `dedupeKey` after the key function changed. Oldest first; when two stored
 * jobs now share a key, the newer one gets `<key>#<id>` so the unique index holds and nothing is lost.
 */
export function rekeyJobs(db: ReturnType<typeof drizzle<typeof schema>>): number {
  const { jobs } = schema;
  const rows = db.select({ id: jobs.id, c: jobs.companyName, t: jobs.title, l: jobs.location, k: jobs.dedupeKey }).from(jobs).orderBy(asc(jobs.id)).all();
  // Move every key out of the way first, so a new key can't collide with a stale one.
  for (const r of rows) db.update(jobs).set({ dedupeKey: `__rekey#${r.id}` }).where(eq(jobs.id, r.id)).run();
  const taken = new Set<string>();
  let changed = 0;
  for (const r of rows) {
    let key = dedupeKey(r.c, r.t, r.l);
    if (taken.has(key)) key = `${key}#${r.id}`;
    taken.add(key);
    if (key !== r.k) changed++;
    db.update(jobs).set({ dedupeKey: key }).where(eq(jobs.id, r.id)).run();
  }
  return changed;
}
