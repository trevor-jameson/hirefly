import { execFile } from "node:child_process";
import type { Job } from "@cjs/core";

/** macOS notification text for new matches; null when there's nothing to say. */
export function notificationText(matches: Job[], errors: string[]): { title: string; body: string } | null {
  if (!matches.length && !errors.length) return null;
  if (!matches.length) return { title: "Job discovery failed", body: errors.join("; ").slice(0, 200) };
  const top = matches[0]!;
  const more = matches.length > 1 ? ` +${matches.length - 1} more` : "";
  return {
    title: `${matches.length} new job match${matches.length === 1 ? "" : "es"}`,
    body: `${top.companyName} – ${top.title}${more}. Review at localhost:4517/queue`,
  };
}

/** AppleScript string literal. */
const as = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

export function notify(n: { title: string; body: string }): Promise<void> {
  return new Promise((resolve) => {
    execFile("osascript", ["-e", `display notification ${as(n.body)} with title ${as(n.title)}`], () => resolve());
  });
}
