# claude_job_search

A personal job-application pipeline. Discover postings, fill ATS forms (Greenhouse/Lever/Ashby) from a local profile, draft free-text answers from a story bank via headless Claude, and track applications. The user reviews and submits every application; nothing auto-submits.

Full plan: `~/.claude/plans/hi-claude-i-m-having-crispy-seal-*.md` (phases 0–8).

## Layout (pnpm monorepo, TypeScript, Node 22)
- `packages/core`: drizzle/SQLite schema (`src/schema.ts`), migrations (`drizzle/`), `openDb()`, normalization/dedupe, `profile.ts` (zod schema for `data/profile.yaml`, NYC/DC variant selection), `searches.ts` (saved searches: Jobanni NYC/DC defaults, overridden by the `savedSearches` key in `data/discovery.yaml`; core owns this loader so the service needn't depend on discovery).
- `packages/service`: Fastify on `127.0.0.1:4517`. CORS allows only `chrome-extension://` and localhost.
  - `llm.ts` is the **only** Claude entrypoint. It spawns `claude -p` with `--json-schema` structured output, no tools, `--strict-mcp-config`, a concurrency cap, and retries. It runs on the user's subscription, not an API key. Pass `tools: "connectors"` for Gmail.
  - `answer.ts`: drafts answers from resume + `data/stories/*.md` + approved past answers. Exact reuse happens only for the same question at the same company.
  - `context.ts`: read-only access to `data/`. Resume text comes from `.docx` via macOS `textutil`.
  - Routes: `/health`, `/profile`, `/resume/:variant`, `/jobs/upsert`, `/answer`, `/answer/approve`, `/applications`, `/llm/ping`, `/queue` + `/jobs/queue` + `POST /jobs/:id/status`, `POST /discovery/inbox`, `GET /discovery/searches` (saved searches grouped by board, with unconsumed inbox count and last received time).
  - `applications.ts`: application tracking (Phase 8 pipeline). A posting is matched to a stored job by `jobId`, then `atsJobKey` (core `normalize.ts`: the Greenhouse/Lever/Ashby/Workday job id in the URL, so board vs ATS company names don't matter), then `dedupeKey`; both `POST /applications` (extension submit) and `POST /jobs/upsert` (side panel) use it. Routes: `POST /jobs/:id/apply` (manual "Mark applied"), `POST /applications/:id/status`, `POST /applications/:id/undo` (a false submit record; job back to `queued`), `GET /pipeline/data` (dates as epoch ms). Every status change writes an `events` row (`status_change`, payload `{from, to, …}`) for funnel history; Phase 5 should write the same events.
  - `pipeline.ts`: `/pipeline` board (Queued → Applied → Screen → Interview → Offer, plus Closed), same no-build HTML style as `/queue`; status changes are manual until Phase 5. Scraped URLs pass through `href()` (http(s) only).
- `packages/extension`: MV3 extension bundled with esbuild (`build.mjs`, `public/manifest.json`), output to `dist/` (gitignored).
  - Shared by every ATS:
    - `fields.ts`: label-based scanner and classifier.
    - `fill.ts`: value choice per field, fill passes, resume upload via `DataTransfer`.
    - `match.ts`: option matching (`Want`, `matchOption`).
    - `dom.ts`: React-safe setters, `waitFor`.
  - `adapters/`: **everything that differs per job board.** One `AtsAdapter` per board (`greenhouse.ts`, `lever.ts`, `ashby.ts`, plus a `generic.ts` fallback), selected by hostname in `content.ts`. An adapter holds:
    - question container and label selectors
    - widget internals to ignore
    - `WidgetDriver`s that detect, read and fill custom controls of any kind (a combobox, or a text input with a custom autocomplete); unmatched comboboxes fall back to the generic driver
    - `scanHidden`: real controls a widget library hides (select2's `<select>`, Ashby's yes/no checkbox), scanned anyway
    - `choiceGroup`: the element holding one radio/checkbox question, when options don't share a `name` (Ashby)
    - `combobox.ts`: the shared searchable-select algorithm (`searchSelect`), parameterized by `SelectOps` (how a widget opens, where its options live, how it shows a value).
  - **Board-specific behavior goes in that board's adapter, never in the shared files,** so a fix for one board can't break another. Greenhouse, Lever and Ashby are all verified live.
  - `ats.ts`: ATS public-API job metadata.
  - `content.ts`, `background.ts`, `sidepanel.ts`.
- `packages/discovery`: the discovery cron (`pnpm discovery`). Pluggable `Source`s (`types.ts`) feed one pipeline (`run.ts`): dedupe (`dedupeKey` = company | title | metro, or source + `externalId`) → `rules.ts` (title, metro, remote, comp floor, clearance text, blocklist; config in `config.ts`, overridable by `data/discovery.yaml`) → Haiku triage (`triage.ts`: defense/adtech by company name) → macOS notification. Rule rejects are stored as `rejected`, so repeat alerts aren't re-evaluated (after a rule change, `--recheck-rejects` re-applies the rules to them); a posting the model skips stays `pending` and is retried next run.
  - Email sources: `sources/email.ts` (`emailSource(spec)`) has headless Claude search Gmail with the read-only connector tools and extract postings to a schema. Processed message ids go in `ingested_messages`; the mailbox is never modified. A new alert email only needs a spec (query, format notes, `normalize`).
  - v1 source: LinkedIn job-alert emails only (`sources/linkedinEmail.ts`). Greenhouse, Lever and Ashby boards are deliberately **not** polled.
  - Web job-board sources (Phase 4b in the plan) come in two kinds behind the same `Source` interface:
    - **Pull**: boards that answer a plain request (planned: stillhiring.today; Welcome to the Jungle if its data is reachable). The cron fetches them.
    - **Push**: boards behind bot protection (Jobanni done; planned: YC Work at a Startup, levels.fyi). The collector extension posts raw records to `POST /discovery/inbox` (`service/src/inbox.ts`, `discovery_inbox` table). The board's source is `inboxSource(id, parse)` (`sources/inbox.ts`): it parses unconsumed rows, and `commit` marks them consumed (never on `--dry-run`). Consumed rows stay, so the inbox can tell the collector which jobs it already has.
    - `sources/jobanni.ts`: recon notes, saved searches, and the record → posting mapping (target-metro workplaces only; `workMode` from `workplaceTypes`; salary ranges read from JD text by `salaryFromText` in `html.ts`, ignoring placeholders like "$0.01").
  - Dedupe keys on the **metro** (`locationKey` in `core/src/normalize.ts`), because sources spell one location many ways. `METRO_PATTERNS` there is shared with the rules' defaults. Changing `dedupeKey` means bumping `DEDUPE_KEY_VERSION`: `openDb` then rekeys stored jobs once (newer collisions get `#<id>`).
  - `RawPosting.workMode`, when a board states it, overrides the rules' guess from location text.
  - `disabledSources` in `data/discovery.yaml` skips sources in a full run; `--source <id>` still runs one.
  - **Never circumvent bot protection**: no headless Chrome against a challenge, no borrowed cookies, no spoofed browsers. Such boards are push sources.
  - Review UI: `/queue` in the service (`service/src/queue.ts`), a small Phase 8 slice. Its "Searches" section lists saved searches per board as new-tab links, with how many inbox rows wait for `pnpm discovery` and when the collector last posted. Routine: open `/queue` → click a search → click the collector's toolbar button → `pnpm discovery` → review.
  - Schedule: `scripts/discovery-launchd.sh install [HH:MM ...]` (LaunchAgent; log at `data/logs/discovery.log`).
- `packages/collector`: a separate MV3 extension that only collects jobs from push boards. **Kept apart from `packages/extension`**: no shared code or UI between finding jobs and filling them.
  - **Runs only when the user clicks the toolbar button** (never on page load). Permissions are `activeTab` + `scripting` + `contextMenus`, so it has no standing access to any board. The button's right-click menu has **Backfill this search**, which collects a whole search. `background.ts` checks the tab against `collectors/index.ts`, injects `page.ts`, forwards each page's records to the service, and shows progress and the result on the badge (tooltip has details).
  - `collect.ts`: the shared paging loop. It fetches pages same-origin from the user's tab, one at a time, 1.5 s apart, pushing each page before the next. A normal click: max 10 pages, stops at the first page with a job the inbox already has (boards list newest first). Backfill (`mode: "backfill"`): max 50 pages, pages past known jobs. Both stop at an empty page or at the board's stated total (`Collector.total`, optional). Tests assert these limits.
  - One `Collector` per board in `collectors/<board>.ts` (`matches`, `pageUrl`, `extract`); its `id` must match the board's `inboxSource` id.
  - `flight.ts`: reads a Next.js RSC ("flight") payload from server-rendered HTML. Rows can span `__next_f.push` chunks; `T<hex>,` text rows are measured in UTF-8 **bytes**; `"$<id>"` strings reference rows.
  - Jobanni (`collectors/jobanni.ts`): the payload holds `{"total","jobs":[…]}` (`total` read by `jobanniTotal`); `description`/`footer` are `$<id>` refs to JD HTML. 10 per page, newest first; `from` is the result **offset** (the collector always starts at 0).
  - Fixtures: `test/fixtures/jobanni-search-nyc.html` is a real search page with JD text trimmed (row byte lengths recomputed); `jobanni-records-nyc.json` is what the collector extracts from it, and discovery's tests reuse it. The browser pane can't reach local servers, so capture fixtures by building them in the page and returning them through the JS tool.
- Service origin check (`allowedOrigin` in `service/src/server.ts`): requests with no Origin, from localhost pages, or from **our two extension IDs** only; anything else gets 403 before routing. Both manifests carry a `key`, so the IDs are fixed: autofill `bfkckgjnepjmlhmfabhhcdlkcdljkkhc`, collector `lkljepoclaadfiaegehijbhjecelmbhg` (`CJS_EXTENSION_IDS` overrides). The private keys aren't kept; unpacked loading only needs the public `key`.
- `data/` (**gitignored, personal**): `profile.yaml`, `resume_nyc/`, `resume_dc/`, `stories/`, `jobsearch.db`.

## Commands
```sh
pnpm install
pnpm test                                # vitest, all packages (also runs in the husky pre-push hook)
pnpm typecheck
pnpm service                             # dev server (tsx watch) on :4517
pnpm --filter @cjs/extension build       # then reload the unpacked extension from packages/extension/dist
pnpm --filter @cjs/collector build       # then reload the unpacked collector from packages/collector/dist
pnpm db:generate                         # after editing core/src/schema.ts
pnpm discovery [--dry-run] [--skip-triage] [--source <id>] [--no-notify] [--recheck-rejects]
```

## Rules
- Headless connector calls need `MCP_CONNECTION_NONBLOCKING=false` (`buildEnv` in `llm.ts`). Without it, claude.ai connectors connect asynchronously, and the model answers before Gmail's tools exist: it returns an empty result with no error. Email sources also return `gmailAvailable`, and the run fails when it's false.
- **Never edit the resume files** (`data/resume_*`). Suggest changes as text; the user applies them.
- Never commit anything under `data/`. Test fixtures live in `packages/*/test/fixtures`.
- Written answers never mention defense, government, clearance, or intelligence. This is enforced in `SYSTEM_PROMPT` in `service/src/answer.ts`.
- Never auto-submit applications or auto-send email. Gmail work creates drafts only.
- LinkedIn is read-only: alert emails plus the Connections.csv export. No scraping or browser automation on LinkedIn.

## Extension conventions (learned the hard way)
- Profile answers can be a string, a boolean, or a priority-ordered list (`Want` in `fill.ts`). `matchOption` tries tiers in order: exact, decline-equivalence, prefix, then whole-word containment ("Male" must never match "Female"). Curly apostrophes are normalized.
- Greenhouse controls react-select's `menuIsOpen` and opens menus on **mouseup / ArrowDown keyup**, not mousedown/keydown. The Greenhouse driver's `open` sends full press/release pairs.
- Never search the whole document for `[role=option]`. Greenhouse's phone dial-code picker (intl-tel-input) keeps about 244 hidden options in the page ("Isle of Man+44"). `widgetOptions` scopes to `aria-controls` (set only while a menu is open), else the adapter's widget root.
- `phone` classifies text inputs only, because the dial-code search combobox inherits the "Phone" label. Adapters also `ignore` intl-tel-input internals.
- A react-select input only holds search text. Filled state comes from the driver's `valueSelector` (`.select__single-value` on Greenhouse).
- `fillForm` rescans after filling and fills newly revealed fields, such as Greenhouse's race question after Hispanic/Latino = No.
- react-select: **never fire `blur` while typing a filter** (`setNativeValue(..., { blur: false })`). Blur closes the menu and clears the search.
- Combobox timing is deliberately tight, because the user rejected a slow version:
  - menu open: 300 ms
  - short lists (≤15 options): match what's visible, never type
  - long local lists: 300 ms per query
  - remote search (menu empty until typing): one query, 3 s
  - Tests assert these limits. Don't add per-candidate network waits.
- jsdom lacks `CSS.escape` and `DataTransfer`; they're polyfilled in `packages/extension/test/setup.ts`. The combobox mocks in `fill.test.ts` model react-select blur and remote (geocoder) mode, and, for Greenhouse, opening on mouseup with the dial-code decoys present.
- Lever quirks (`adapters/lever.ts`):
  - "Current location" is a jQuery autocomplete: search fires on keydown (not input), a row is chosen on mousedown, and blur while the dropdown shows clears the text and the hidden `selectedLocation`. Filled = `selectedLocation` has a value. Query with the profile's "City, ST"; rows read "City, ST, USA".
  - The university picker is select2: the real `<select>` is `aria-hidden`; set it natively and select2 follows.
  - Lever parses an uploaded resume and fills only empty fields (e.g. current company).
- Ashby quirks (`adapters/ashby.ts`):
  - Radio/checkbox option `<label for>`s are the option text; the question title is `.ashby-application-form-question-title`. Option labels are never used as the question label.
  - Checkbox-group options each have their own `name`; grouped by `.ashby-application-form-input-checkbox-group`.
  - Yes/no questions are two `<button aria-pressed>` over a `display:none` checkbox; a click selects.
  - The "Autofill from resume" uploader is ignored: it is not the application's resume field, and an upload there starts Ashby's resume parse (whether that overwrites filled fields is untested).
- Fixtures: `greenhouse.html` and `lever.html` are pre-hydration HTML, so they lack client-rendered widgets. `greenhouse-hydrated-oddball.html`, `lever-hydrated-wealthfront.html` and `ashby-hydrated-method.html` are the rendered DOM, captured with `"Google Chrome" --headless=new --user-data-dir=<tmp> --virtual-time-budget=8000 --dump-dom <url>`, and its scan output is snapshotted in `fields.test.ts`. Capture hydrated fixtures this way, one per job board (not per company: every company on lever.co shares Lever's markup). Company-specific questions get small behavior tests instead.

## Workflow for extension changes
How a board fix gets made and verified (the user expects this loop):
1. Reproduce on the live form in the built-in browser. Probe widgets with small scripts: what event opens, selects, clears.
2. Board-specific fixes go in that board's adapter; shared classification (`fields.ts` RULES) and values (`fill.ts` `valueFor`) are shared.
3. Tests: behavior mocks that copy the live widget's real event handling (a lenient mock once let a broken fix pass), plus the board's hydrated-fixture snapshot. Confirm new tests fail on the old code: `git stash push -- <src files>`, run, `git stash pop`.
4. Live check: bundle the sources (`packages/extension/node_modules/.bin/esbuild <entry exporting scanFields, fillForm, the adapter> --bundle --format=iife --global-name=CJS --minify`), paste into the page via the browser's JS tool, and run `fillForm` with a **placeholder profile** (Ada Lovelace, ada@example.com, 555-0100, "Boston, MA"). Never the user's real details on third-party pages. Never submit; reload the page afterwards.
5. `pnpm test`, `pnpm typecheck`, `pnpm --filter @cjs/extension build`. The user then reloads the extension, restarts `pnpm service` if `data/profile.yaml` changed, and tests by hand.
6. Commit only when the user says so. Known-good states are tagged per board: `greenhouse-working`, `lever-working`.

## Status (2026-12-20)
Ashby was verified by hand and tagged `ashby-working`.

Phase 4 (discovery) is committed (`5ede18c`) and **shelved** as of 2026-12-16. LinkedIn won't reliably send daily alerts, and the only real sample was one alert on 2026-12-14 (6 postings, 5 passed, LiveRamp rejected as adtech). Resume it once daily alerts arrive. `launchd` is not installed. Phase 4b (web job boards), branch `discovery-collector`, 2026-12-16: recon found Jobanni, YC Work at a Startup and levels.fyi block plain requests, so they're push sources fed by `packages/collector`; stillhiring.today (and maybe WTTJ) are pull sources. **Jobanni is built**: metro-based dedupe, inbox, collector, `jobanni` source. **Hand-tested end to end 2026-12-20** (`/queue` saved search → collector click → inbox → `pnpm discovery`): a normal click hit the 10-page cap (100 new), then a backfill of NYC + DC collected 397 more (posted Dec 13–18). After the title-rule broadening and `--recheck-rejects`, the DB holds 131 passed / 446 rejected Jobanni jobs; about 40% of matches link to Workday. Saved searches (PR #2), backfill + title rules + recheck (PR #3) and the husky pre-push hook running `pnpm test` (PR #4) are merged. No application has been recorded yet (`applications` is empty), so the extension's submit → `POST /applications` path is untested live. Next: Phase 8 pipeline board (application tracking), then the remaining boards. Register each new `Source` in `packages/discovery/src/sources/index.ts`. Gmail and Calendar access for Claude is revoked for now, so the LinkedIn email source fails; put `linkedin_email` in `disabledSources` until it's restored.

Done:
- Phase 0: scaffold
- Phase 2: answer engine
- Phase 3: extension

Live-tested by the user on Greenhouse (Oddball board, 2026-12-10):
- Every field fills in under 2 s, including Location (City), Degree, the EEO lists and the race question revealed after Hispanic/Latino = No. See the "Extension conventions" section above.
- Discipline wasn't on that form, so it hasn't been tested live.

Ashby (Method Senior Software Engineer, 2026-12-14): checked by Claude with a placeholder profile; every profile-backed question fills in under 0.3 s, including the relocation checkbox group, work authorization, sponsorship and EEO radios. The yes/no buttons were verified by hand on the live page and in tests.

Lever (Wealthfront Backend Engineer, 2026-12-14): checked by Claude with a placeholder profile; 11 fields in under 1 s, including location, the select2 university picker, degree and major. Smoke-tested by the user on Ro. "Which location are you applying for?" is auto-picked from the variant (`officeLocation`); when the posting has no office for that variant, it is left for the user.

Open items:
- Phase 1 story-bank interview is paused; see `data/stories/_interview-log.md`. Drafts are thin until it's finished.
- `data/profile.yaml` TODOs: DC salary, DC start date, howDidYouHear. Salary is `{ range, single }` per variant: free-text fields get the range, number-only fields the single figure.
- Workday: many discovered postings link to Workday, which the extension doesn't fill yet (planned Phase 3b; recon first).
- Not started:
  - Phase 5: Gmail status tracking (blocked: Gmail/Calendar access for Claude revoked pending the user's security review)
  - Phase 6: LinkedIn connections
  - Phase 7: interview prep
  - Phase 8 beyond the queue + saved searches: pipeline board, funnel metrics
- Prioritized next steps: "Next up" section in the plan file.
