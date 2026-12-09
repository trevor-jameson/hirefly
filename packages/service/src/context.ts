import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import YAML from "yaml";
import { DATA_DIR, loadProfile, type Profile, type VariantKey } from "@cjs/core";

/** Read-only access to the user's personal material under data/. Never writes. */

export interface Story {
  id: string;
  type: string;
  tags: string[];
  body: string;
}

const FRONTMATTER = /^---\n([\s\S]*?)\n---\n?/;

export function parseStory(file: string, raw: string): Story {
  const m = raw.match(FRONTMATTER);
  const meta = (m ? YAML.parse(m[1]!) : {}) as Record<string, unknown>;
  return {
    id: String(meta.id ?? path.basename(file, ".md")),
    type: String(meta.type ?? "story"),
    tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    body: m ? raw.slice(m[0].length).trim() : raw.trim(),
  };
}

export function loadStories(dir = path.join(DATA_DIR, "stories")): Story[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    .sort()
    .map((f) => parseStory(f, fs.readFileSync(path.join(dir, f), "utf8")));
}

const resumeTextCache = new Map<string, { mtime: number; text: string }>();

export function resumePath(profile: Profile, variant: VariantKey): string {
  return path.join(DATA_DIR, profile.variants[variant].resumeFile);
}

/** Plain text of the resume (.docx via macOS textutil, .md/.txt as-is). */
export function resumeText(file: string): string {
  const mtime = fs.statSync(file).mtimeMs;
  const hit = resumeTextCache.get(file);
  if (hit && hit.mtime === mtime) return hit.text;
  const text = /\.(md|txt)$/i.test(file)
    ? fs.readFileSync(file, "utf8")
    : execFileSync("textutil", ["-convert", "txt", "-stdout", file], { encoding: "utf8" });
  resumeTextCache.set(file, { mtime, text });
  return text;
}

export function loadContext(variant: VariantKey) {
  const profile = loadProfile();
  return { profile, resume: resumeText(resumePath(profile, variant)), stories: loadStories() };
}
