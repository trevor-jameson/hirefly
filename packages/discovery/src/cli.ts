import { parseArgs } from "node:util";
import { openDb } from "@cjs/core";
import { llm } from "@cjs/service/llm";
import { loadConfig } from "./config.js";
import { notificationText, notify } from "./notify.js";
import { runDiscovery } from "./run.js";
import { allSources } from "./sources/index.js";

const USAGE = `pnpm discovery [--dry-run] [--skip-triage] [--source <id>] [--no-notify] [--recheck-rejects]

  --dry-run      fetch, rule and triage, print results; write nothing (emails stay unprocessed)
  --skip-triage  rules only, no Haiku triage (postings stay pending)
  --source <id>  run one source, even if disabled (default: all not in disabledSources)
  --no-notify    no macOS notification
  --recheck-rejects  re-apply the current rules to stored rule rejects (after a rule change);
                 ones that now pass are triaged like new postings`;

const { values } = parseArgs({
  options: {
    "dry-run": { type: "boolean", default: false },
    "skip-triage": { type: "boolean", default: false },
    "no-notify": { type: "boolean", default: false },
    "recheck-rejects": { type: "boolean", default: false },
    source: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

const log = (m: string) => console.log(`[${new Date().toISOString()}] ${m}`);
const cfg = loadConfig();
// --source runs the named source even if disabled; otherwise `disabledSources` in data/discovery.yaml is honored.
const sources = allSources().filter((s) => (values.source ? s.id === values.source : !cfg.disabledSources.includes(s.id)));
if (!sources.length) {
  console.error(`unknown source: ${values.source}. Known: ${allSources().map((s) => s.id).join(", ")}`);
  process.exit(2);
}

const summary = await runDiscovery({
  db: openDb(),
  sources,
  cfg,
  llm,
  dryRun: values["dry-run"],
  skipTriage: values["skip-triage"],
  recheckRejects: values["recheck-rejects"],
  log,
});

for (const s of summary.sources) {
  log(`${s.source}: fetched ${s.fetched}, new ${s.inserted}, passed ${s.passed}, rejected ${s.rejected}, pending ${s.pending}${s.rechecked !== undefined ? `, rechecked ${s.rechecked} rule rejects (${s.revived} now pass rules)` : ""}${s.error ? `, ERROR ${s.error}` : ""}`);
  for (const e of s.evaluated ?? []) {
    const verdict = !e.rules.pass ? `REJECT ${e.rules.reason}` : e.triage ? `${e.triage.reject ? "REJECT" : "PASS  "} ${e.triage.reason}` : "PASS   (rules; not triaged)";
    console.log(`  ${verdict.padEnd(60)} | ${e.posting.company} – ${e.posting.title} – ${e.posting.location ?? "?"}`);
  }
}
for (const j of summary.newMatches) console.log(`  MATCH  ${j.companyName} – ${j.title} – ${j.location ?? "?"}  ${j.url}`);

const errors = summary.sources.flatMap((s) => (s.error ? [`${s.source}: ${s.error}`] : []));
const n = notificationText(summary.newMatches, errors);
if (n && !values["dry-run"] && !values["no-notify"]) await notify(n);
process.exit(errors.length ? 1 : 0);
