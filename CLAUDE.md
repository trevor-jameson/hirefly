# claude_job_search

A personal job-application pipeline. Discover postings, fill ATS forms (Greenhouse/Lever/Ashby) from a local profile, draft free-text answers from a story bank via headless Claude, and track applications. The user reviews and submits every application; nothing auto-submits.

Full plan: `~/.claude/plans/hi-claude-i-m-having-crispy-seal-*.md` (phases 0–8).

## Layout (pnpm monorepo, TypeScript, Node 22)
- `packages/core`: drizzle/SQLite schema (`src/schema.ts`), migrations (`drizzle/`), `openDb()`, normalization/dedupe, `profile.ts` (zod schema for `data/profile.yaml`, NYC/DC variant selection).
- `packages/service`: Fastify on `127.0.0.1:4517`. CORS allows only `chrome-extension://` and localhost.
  - `llm.ts` is the **only** Claude entrypoint. It spawns `claude -p` with `--json-schema` structured output, no tools, `--strict-mcp-config`, a concurrency cap, and retries. It runs on the user's subscription, not an API key. Pass `tools: "connectors"` for Gmail.
  - `answer.ts`: drafts answers from resume + `data/stories/*.md` + approved past answers. Exact reuse happens only for the same question at the same company.
  - `context.ts`: read-only access to `data/`. Resume text comes from `.docx` via macOS `textutil`.
  - Routes: `/health`, `/profile`, `/resume/:variant`, `/jobs/upsert`, `/answer`, `/answer/approve`, `/applications`, `/llm/ping`.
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
    - `scanHidden`: real controls a widget library hides (select2's `<select>`), scanned anyway
    - `combobox.ts`: the shared searchable-select algorithm (`searchSelect`), parameterized by `SelectOps` (how a widget opens, where its options live, how it shows a value).
  - **Board-specific behavior goes in that board's adapter, never in the shared files,** so a fix for one board can't break another. Greenhouse and Lever are verified live; Ashby uses the generic driver, unverified.
  - `ats.ts`: ATS public-API job metadata.
  - `content.ts`, `background.ts`, `sidepanel.ts`.
- `data/` (**gitignored, personal**): `profile.yaml`, `resume_nyc/`, `resume_dc/`, `stories/`, `jobsearch.db`.

## Commands
```sh
pnpm install
pnpm test                                # vitest, all packages
pnpm typecheck
pnpm service                             # dev server (tsx watch) on :4517
pnpm --filter @cjs/extension build       # then reload the unpacked extension from packages/extension/dist
pnpm db:generate                         # after editing core/src/schema.ts
```

## Rules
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
- Fixtures: `greenhouse.html` and `lever.html` are pre-hydration HTML, so they lack client-rendered widgets. `greenhouse-hydrated-oddball.html` and `lever-hydrated-wealthfront.html` are the rendered DOM, captured with `"Google Chrome" --headless=new --user-data-dir=<tmp> --virtual-time-budget=8000 --dump-dom <url>`, and its scan output is snapshotted in `fields.test.ts`. Capture hydrated fixtures this way, one per job board (not per company: every company on lever.co shares Lever's markup). Company-specific questions get small behavior tests instead.

## Status (2026-12-10)
Done:
- Phase 0: scaffold
- Phase 2: answer engine
- Phase 3: extension

Live-tested by the user on Greenhouse (Oddball board, 2026-12-10):
- Every field fills in under 2 s, including Location (City), Degree, the EEO lists and the race question revealed after Hispanic/Latino = No. See the "Extension conventions" section above.
- Discipline wasn't on that form, so it hasn't been tested live.

Lever (Wealthfront Backend Engineer, 2026-12-14): checked by Claude with a placeholder profile; 11 fields in under 1 s, including location, the select2 university picker, degree and major. Not yet manually tested by the user. "Which location are you applying for?" is auto-picked from the variant (`officeLocation`); when the posting has no office for that variant, it is left for the user.

Open items:
- Ashby has not been live-tested; its yes/no button questions are unsupported.
- Phase 1 story-bank interview is paused; see `data/stories/_interview-log.md`. Drafts are thin until it's finished.
- `data/profile.yaml` TODOs: DC salary, DC start date, howDidYouHear. Salary is `{ range, single }` per variant: free-text fields get the range, number-only fields the single figure.
- Not started:
  - Phase 4: discovery cron
  - Phase 5: Gmail status tracking (Google Calendar connector not yet authorized)
  - Phase 6: LinkedIn connections
  - Phase 7: interview prep
  - Phase 8: dashboard
