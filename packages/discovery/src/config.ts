import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import YAML from "yaml";
import { DATA_DIR } from "@cjs/core";

/**
 * Search criteria for the rules pass. Defaults encode the target profile; `data/discovery.yaml`
 * (optional, personal) overrides any key. Patterns are case-insensitive regex sources.
 */
export const DiscoveryConfigSchema = z.object({
  /** A title must match one of these to pass. */
  titleInclude: z.array(z.string()).default([
    "\\bsoftware\\b",
    "\\bswe\\b",
    "forward[- ]deployed",
    "product engineer",
    "full[- ]?stack",
    "back[- ]?end",
    "front[- ]?end",
    "platform engineer",
    "application(s)? engineer",
    "\\bdeveloper\\b",
  ]),
  titleExclude: z.array(z.string()).default([
    "\\bstaff\\b",
    "\\bprincipal\\b",
    "\\bdistinguished\\b",
    "\\bmanager\\b",
    "\\bdirector\\b",
    "\\bhead of\\b",
    "\\bvp\\b",
    "vice president",
    "\\bintern(ship)?\\b",
    "new grad",
    "entry[- ]level",
    "\\bjunior\\b",
    "\\bjr\\.?\\b",
    "\\bsdet\\b",
    "\\bqa\\b",
    "firmware",
    "\\bembedded\\b",
    "salesforce",
    "\\bsap\\b",
    "\\bclearance\\b",
    "ts/sci",
  ]),
  /** Metro → location patterns. A posting must be in one of these metros. */
  metros: z
    .record(z.string(), z.array(z.string()))
    .default({
      nyc: ["new york", "\\bnyc\\b", "manhattan", "brooklyn", "queens", "jersey city", "hoboken"],
      dc: [
        "washington,? d\\.?c",
        "\\bdc\\b",
        "mclean",
        "tysons",
        "rockville",
        "arlington,? va",
        "reston",
        "herndon",
        "bethesda",
        "alexandria,? va",
        "chantilly",
        "vienna,? va",
        "falls church",
        "gaithersburg",
        "silver spring",
      ],
    }),
  /** Annual pay floor per metro. A posting whose stated maximum is below it is rejected. */
  compFloor: z.record(z.string(), z.number()).default({ nyc: 180_000, dc: 160_000 }),
  /** Companies never to show (matched after `normCompany`), with a reason. */
  blockCompanies: z.record(z.string(), z.string()).default({}),
  /** Text in the title or JD that rejects a posting outright. */
  textReject: z.array(z.string()).default([
    "security clearance",
    "active clearance",
    "ts/sci",
    "top secret",
    "public trust",
    "polygraph",
    "\\bdod\\b",
    "department of defense",
    "intelligence community",
  ]),
});

export type DiscoveryConfig = z.infer<typeof DiscoveryConfigSchema>;

export const CONFIG_PATH = path.join(DATA_DIR, "discovery.yaml");

export function loadConfig(file = CONFIG_PATH): DiscoveryConfig {
  const raw = fs.existsSync(file) ? (YAML.parse(fs.readFileSync(file, "utf8")) ?? {}) : {};
  return DiscoveryConfigSchema.parse(raw);
}
