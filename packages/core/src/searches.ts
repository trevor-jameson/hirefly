import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import YAML from "yaml";
import { DATA_DIR } from "./db.js";

/**
 * Saved searches: board search pages the user opens from the queue page, so a push source's
 * collector can read them. Defaults live here; a `savedSearches` key in `data/discovery.yaml`
 * replaces the whole list. Discovery owns the rest of that file (`discovery/src/config.ts`); this
 * loader reads only its own key, so the service doesn't depend on discovery.
 */

export const DISCOVERY_CONFIG_PATH = path.join(DATA_DIR, "discovery.yaml");

export const SavedSearch = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/),
  /** Discovery source id, e.g. `jobanni`. */
  board: z.string().min(1),
  label: z.string().min(1),
  metro: z.enum(["nyc", "dc"]),
  url: z.string().url().refine((u) => /^https?:/.test(u), "http(s) only"),
});
export type SavedSearch = z.infer<typeof SavedSearch>;

const jobanni = (location: string) =>
  `https://jobanni.com/search?q=software+engineer&location=${location}&type=hybrid,onsite&from=0`;

export const DEFAULT_SAVED_SEARCHES: SavedSearch[] = [
  { id: "jobanni-nyc", board: "jobanni", label: "Software engineer, NYC (hybrid/onsite)", metro: "nyc", url: jobanni("New+York+City,+United+States") },
  { id: "jobanni-dc", board: "jobanni", label: "Software engineer, DC (hybrid/onsite)", metro: "dc", url: jobanni("Washington,+District+of+Columbia,+United+States") },
];

export function loadSavedSearches(file = DISCOVERY_CONFIG_PATH): SavedSearch[] {
  const raw = fs.existsSync(file) ? (YAML.parse(fs.readFileSync(file, "utf8")) ?? {}) : {};
  const list = z.object({ savedSearches: z.array(SavedSearch).optional() }).parse(raw).savedSearches ?? DEFAULT_SAVED_SEARCHES;
  const ids = new Set<string>();
  for (const s of list) {
    if (ids.has(s.id)) throw new Error(`duplicate saved search id: ${s.id}`);
    ids.add(s.id);
  }
  return list;
}
