import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import YAML from "yaml";
import { DATA_DIR } from "./db.js";

/**
 * Deterministic applicant data used to fill standard ATS fields.
 * `null` means "unknown / don't fill": the extension leaves the field for the user.
 */

const Variant = z.object({
  location: z.string(),
  /** Path relative to data/ */
  resumeFile: z.string(),
  willingToRelocate: z.boolean().nullable(),
  relocationNote: z.string().nullable(),
  startDate: z.string().nullable(),
});

const EeoAnswer = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]).nullable();
export type EeoAnswer = z.infer<typeof EeoAnswer>;

const Comp = z.object({ range: z.string(), single: z.number() }).nullable();

export const ProfileSchema = z.object({
  name: z.object({ first: z.string(), last: z.string(), preferred: z.string().nullable(), middleInitial: z.string().nullable() }),
  email: z.string(),
  phone: z.string(),
  links: z.object({
    linkedin: z.string().nullable(),
    github: z.string().nullable(),
    website: z.string().nullable(),
  }),
  currentCompany: z.string().nullable(),
  currentTitle: z.string().nullable(),
  yearsExperience: z.number().nullable(),
  /** "Have you worked at a Series A-C / early-stage company?" */
  earlyStageExperience: z.boolean().nullable(),
  education: z.object({ school: z.string(), degree: z.string(), field: z.string(), year: z.string() }).nullable(),
  workAuth: z.object({
    authorizedUS: z.boolean().nullable(),
    requiresSponsorship: z.boolean().nullable(),
  }),
  /** Desired pay per variant. `range` goes into fields that take free text, `single` into number-only fields. */
  compExpectation: z.object({ nyc: Comp, dc: Comp }),
  /**
   * EEO answers. null => leave untouched for the user. A string, or a priority-ordered list of
   * acceptable option texts (boards word options differently, e.g. ["Male", "Man"]).
   */
  eeo: z.object({
    gender: EeoAnswer,
    race: EeoAnswer,
    hispanicLatino: EeoAnswer,
    veteran: EeoAnswer,
    disability: EeoAnswer,
  }),
  howDidYouHear: z.string().nullable(),
  variants: z.object({ nyc: Variant, dc: Variant }),
});

export type Profile = z.infer<typeof ProfileSchema>;
export type VariantKey = keyof Profile["variants"];

export const PROFILE_PATH = path.join(DATA_DIR, "profile.yaml");

export function loadProfile(file = PROFILE_PATH): Profile {
  return ProfileSchema.parse(YAML.parse(fs.readFileSync(file, "utf8")));
}

const DC_HINTS = /\b(washington|d\.?c\.?|mclean|tysons|rockville|arlington|reston|bethesda|virginia|\bva\b|maryland|\bmd\b)\b/i;
const NYC_HINTS = /\b(new york|nyc|manhattan|brooklyn|ny\b)/i;

/** NYC is the default (user preference); DC only when the posting is clearly DC-area. */
export function variantForLocation(location: string | null | undefined): VariantKey {
  if (!location) return "nyc";
  if (NYC_HINTS.test(location)) return "nyc";
  return DC_HINTS.test(location) ? "dc" : "nyc";
}
