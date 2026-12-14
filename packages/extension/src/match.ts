/** Option matching shared by every ATS: profile answers → the option a form offers. */

/** A profile answer. A list means "acceptable answers in priority order"; the first one a form offers wins. */
export type Want = string | boolean | (string | boolean)[];

/** Candidates in priority order. Empty/blank entries are dropped. */
export function candidates(want: Want): (string | boolean)[] {
  return (Array.isArray(want) ? want : [want]).filter((w) => typeof w === "boolean" || w.trim() !== "");
}

export function describeWant(want: Want): string {
  return candidates(want).map(String).join(" / ");
}

const DECLINE = /decline|prefer not|don.?t wish|do not wish|not to (answer|disclose|say)/i;

// Curly quotes/apostrophes are common in ATS option labels ("Bachelor’s Degree").
const norm = (s: string) => s.toLowerCase().replace(/[\u2018\u2019\u02bc`]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, " ").trim();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whole-word containment, so "male" doesn't match "female". */
const containsWord = (hay: string, needle: string) => new RegExp(`(^|[^a-z0-9])${escapeRe(needle)}($|[^a-z0-9])`).test(hay);

/**
 * Pick the option best matching the desired value. Booleans map to yes/no options.
 * For a list, candidates are tried in order and the first that matches any option wins.
 */
export function matchOption(options: string[], want: Want): number {
  for (const c of candidates(want)) {
    const i = matchOne(options, c);
    if (i >= 0) return i;
  }
  return -1;
}

function matchOne(options: string[], want: string | boolean): number {
  const opts = options.map(norm);
  if (typeof want === "boolean") {
    const re = want ? /^(yes|i am|i do|i will|true)\b/ : /^(no|i am not|i do not|i don.?t|i will not|false)\b/;
    return opts.findIndex((o) => re.test(o));
  }
  const w = norm(want);
  let i = opts.findIndex((o) => o === w);
  if (i >= 0) return i;
  if (DECLINE.test(w)) {
    i = opts.findIndex((o) => DECLINE.test(o));
    if (i >= 0) return i;
  }
  i = opts.findIndex((o) => o.startsWith(w));
  if (i >= 0) return i;
  return opts.findIndex((o) => o.length > 0 && (containsWord(o, w) || containsWord(w, o)));
}

