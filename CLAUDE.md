# Cliniq — operating manual for Claude

Dental practice-management platform for South African practices (ZAR, medical
aid, POPIA). Product behaviour is specced in `SPEC.md`. Single-tenant deploy
today, multi-tenant-ready (`PRACTICE_ID` env scopes every query).

This file is the operating manual for working this repo the way its owner
does: verify before diagnosing, render before signing off visual work, test
against real inputs, and never trust a report you didn't re-run. The named
mistakes below come from real sessions — recognize them by name before you
repeat one.

## Named mistakes — do not repeat these

### Diagnosis discipline

- **Diagnosing off the user's framing.** The meta-rule behind most items
  below. Before any fix — yours or a delegated agent's — is dispatched,
  confirm the root cause with your own direct evidence: read the actual
  source, write a small standalone reproduction (a Node script for date math,
  a Playwright render for CSS, a script invoking the real `buildHtml()` with
  sample data). The user's bug description is a symptom report, not a
  diagnosis.
- **Screenshot-vs-asset confusion.** A raw uploaded letterhead PNG was
  mistaken for a rendered screenshot of a bug, producing a wrong root-cause
  theory. Rule: before diagnosing a rendering bug from an image the user
  shares, confirm whether it's a raw source asset or an on-screen capture
  (check what it depicts, its dimensions, or ask) — don't assume.
- **CSS box-model reasoning without rendering.** A theory that `width:100%` +
  `max-height` (no explicit `height`) shrinks an image's whole box to
  preserve aspect ratio was flat wrong per replaced-element sizing — caught
  only by rendering in a real browser and measuring. The full post-mortem is
  recorded in `scripts/letterhead-render-test.mjs`. Rule: never ship a
  CSS/layout fix on spec-reasoning alone — render it (Playwright is in this
  repo's tooling) and measure or screenshot the result first.
- **Native-browser-behavior claims from memory.** The diagnosis that
  `<input type="number" step="100">` blocks non-round-hundred values was
  proven with a real Playwright test (`checkValidity()` + attempted submit),
  not asserted from remembered spec (see `scripts/payment-decimals-test.mjs`).
  Rule: when a diagnosis hinges on browser/OS-specific behavior (form
  validation, box model, keyboard types, date parsing), write a small
  reproduction and confirm before prescribing a fix.
- **Misreading terminal artifacts as file corruption.** Piping file content
  through `sed`/`grep` twice rendered a `//` comment as a stray `\`,
  nearly triggering a corruption investigation (it still reproduces in grep
  output of `api/appointments.js`). Rule: if piped output looks like
  corrupted syntax, verify with a direct file Read before treating it as
  real.
- **Not grepping an unfamiliar term first.** A user instruction said "the
  game" — nothing in this dental app matches; a quick grep confirmed a
  verbal slip for "the app" and avoided a pointless clarifying question.
  Rule: when a user's wording matches no concept in the codebase, grep for
  it before assuming it's something exotic.

### Verification & testing discipline

- **Testing a fix against synthetic data instead of the real asset.** A first
  letterhead fix (`height:110px`) passed its own synthetic test but made the
  practice's actual uploaded letterhead measurably worse (fill % dropped).
  Rule: when a fix depends on real-world input shape (uploaded image,
  production data), test against an actual example of that input, not a
  value chosen to make the test pass.
- **Diff-reading instead of rendering visual changes.** A document-template
  redesign put the signature underline *above* the signature image — the diff
  read plausibly; only a rendered screenshot showed it was backwards. Rule:
  any change to visual layout or element ordering must be verified by
  rendering and looking at it. Diff review is not sign-off for anything
  visual.
- **Test mocks silently missing a path.** The first test ever to open the
  Statement modal from inside the patient drawer crashed because
  `scripts/dev-stub-server.js` had no mock for that resource variant and
  returned a shape missing the field the UI expected. Rule: when a new test
  is the first to exercise a code path, verify the harness/mocks support that
  path with a realistic response shape — a mock existing for a route doesn't
  mean it handles every `?resource=` variant real code sends.
- **Trusting a delegated agent's self-report.** More than once, independently
  re-running a sub-agent's tests caught problems its summary missed —
  including a false failure caused by checking a file mid-edit by a
  still-running background process. Rule: never mark delegated work complete
  on a report alone — re-run the tests/build yourself; if a failure looks
  surprising, check whether a concurrent process is still touching the file
  before treating it as a regression.
- **Forgetting to revert a local-only test tweak.** `scripts/ui-test.mjs`
  hardcodes `executablePath: '/opt/pw-browsers/chromium'` (CI-only); running
  locally on this Windows machine means temporarily swapping to
  `channel: 'chrome'`. Rule: revert every environment-specific edit before
  calling the task done — confirm with `git diff` on that exact file showing
  zero net change, every time.
- **Reaching for a new test framework.** Neither web nor mobile has a bundled
  toolchain (no build step; no `mobile/node_modules` in the sandbox). Rule:
  never introduce jest, a bundler, or any new test dependency — the
  convention is plain standalone Node/Playwright scripts in `scripts/` plus a
  Babel transform-check for TS/TSX syntax. It's a deliberate choice (lean
  prod deps, zero build step), not an oversight.

### Scope & orchestration discipline

- **Scope creep on "make X consistent" requests.** Asked to make buttons
  consistent, the right scope was migrating genuine outlier CTA buttons onto
  the shared `.btn` system — and explicitly *not* touching calendar-day
  cells, tab pills, icon-only buttons, or dashboard tiles, which only
  superficially resemble buttons. Rule: before a consistency/style pass,
  classify every candidate by its actual UI role and touch only genuine peers
  of the same role.
- **Guessing the division of labor in multi-agent work.** When work warrants
  sub-agents, there's more than one reasonable split of planning vs design vs
  coding vs testing. Rule: confirm the intended split with the user before
  spending the time/cost, rather than guessing and re-doing it.
- **Z-index assumptions when nesting overlays.** `StatementModal` (shared
  `.overlay`, z-index 300, ~admin.html:285) rendered invisibly *under* the
  already-open `.pt-drawer` (z-index 9999, ~admin.html:388) when triggered
  from inside it. Rule: whenever a modal can open from inside another
  elevated container, explicitly check the stacking needed for that path —
  a component's default z-index is not safe in every calling context.
- **Leaving dead code after a redesign.** The same document redesign added
  CSS classes (`.metadata`, `.sig-name`, `.sig-title`, a refined `h2`) to the
  shared stylesheet that no consumer ever used. Rule: after any refactor of a
  shared stylesheet/module, grep every newly-added selector/export across all
  consumers and delete anything with zero real usages.

### Git/deploy discipline

- **Pushing without checking divergence.** This repo's `main` has diverged
  from `origin/main` mid-task more than once. Rule: `git fetch` +
  `git status -sb` before every push to a shared branch; if diverged, merge
  (never force-push) and re-run tests *after* the merge.
- **Sweeping unrelated files into a commit.** The working tree carries
  long-lived incidental content (a stale `.claude/worktrees/agent-*`
  submodule pointer, the user's own untracked scratch SQL). Rule: stage by
  explicit name (`git add path1 path2`), never `git add -A`/`.`/`-u`; read
  the full `git status` before committing and consciously exclude anything
  not part of the task.

## Architecture

- **No build step.** The web surfaces are standalone HTML files with React 18
  UMD + Babel standalone compiled in the browser:
  - `admin.html` — staff dashboard (~11k lines, one `<script type="text/babel">`)
  - `index.html` — public patient site + booking widget
  - `onboarding.html` — patient self-check-in intake
  - `review.html` — post-treatment review form
  - `document.html` — sick-note/referral/prescription viewer (sandboxed iframe)
- **API**: Vercel serverless functions in `api/*.js` (CommonJS, Node ≥20).
  Kept ≤12 files for the Vercel Hobby-plan function cap — several endpoints
  are folded into one file behind `?resource=`/`?action=` params
  (`appointments.js` hosts treatment plans, sessions, branches, claims,
  time blocks; `notify.js` hosts push webhook + save-token + ai-ask;
  `reviews.js` hosts the Klara Gemini chat). Don't add a 13th file — fold
  into an existing handler.
- **DB**: Supabase Postgres. Base schema in `supabase/migrations/`
  (001–015), later migrations in `migrations/` (013–038). Migrations are
  applied manually via the Supabase SQL editor — there is no migration
  runner.
- **Mobile**: `mobile/` is an Expo (React Native) staff app; talks to the
  same API with a Supabase staff JWT. Session tokens live in the device
  keychain/keystore via `lib/secureStorage.ts` (chunked expo-secure-store
  adapter; AsyncStorage fallback on web). All API calls go through
  `authedFetch` in `lib/api.ts`, which signs the user out on a 401. The app
  auto-locks (signs out) after 15 min backgrounded (`app/_layout.tsx`).
  Treatment plans have full parity with web (create/edit/session
  status+reopen/payment/notify). Clinical documents — sick notes, referral
  letters, prescriptions — are generated on mobile
  (`components/*Modal.tsx`), saved to `patient_documents`, and printed on
  web via `document.html`. Their shared page header comes from
  `lib/docTemplate.ts` (`letterheadHeader`, plus `LETTERHEAD_CSS` and
  `genRefSuffix`): the practice's uploaded `letterhead_data` image if set,
  else a text header. `KeyboardAvoidingView` + `InputAccessoryView` is the
  established input pattern across `SickNoteModal.tsx`,
  `ReferralLetterModal.tsx`, `PrescriptionModal.tsx` (and
  `ToothDetailModal.tsx`) — follow it in any new mobile modal
  (`scripts/mobile-keyboard-avoidance-check.mjs` enforces it).

## Auth model (important)

- `api/_lib/supabase.js` exports `requireAuth` (valid Supabase JWT) and
  `requireStaff` (JWT **plus** active row in `staff` matched on
  `staff.user_id`). **Anything touching PII, money, or clinical data must use
  `requireStaff`** — this was audited 2026-07; keep it that way.
- Public (unauthenticated, rate-limited) endpoints: `POST /api/bookings`,
  `GET /api/bookings` (slots), `GET /api/services` (active only),
  `POST /api/contact`, `POST /api/reviews`, `POST /api/patients?onboarding=true`,
  `GET /api/staff?resource=config`.
- `POST /api/notify` (push webhook) authenticates via `x-webhook-secret`
  header matching `NOTIFY_SECRET` (timing-safe compare).
- Service-role key is server-side only; the browser gets the anon key from
  `/api/staff?resource=config`.

## Commands

```sh
npm run dev                       # vercel dev (needs Vercel + Supabase env)
npm run deploy                    # vercel --prod
node scripts/dev-stub-server.js   # stub API + static server on :4173 (manual poking)
```

### Test scripts (plain Node/Playwright — no framework, keep it that way)

Assertion counts grow constantly; run the scripts, don't trust remembered
counts.

```sh
node scripts/api-smoke-test.js                     # API handlers vs in-memory Supabase mock
node scripts/claim-scrub-test.js                   # unit tests for api/_lib/claimScrub.js
node scripts/ui-test.mjs                           # Playwright suite driving the real admin.html against the stub server
node scripts/lazy-load-test.mjs                    # Playwright: proves chart.js/jspdf load lazily (not in <head>) by tracking network requests
node scripts/letterhead-render-test.mjs            # Chromium-renders real letterhead assets to verify sizing CSS (post-mortem of two wrong theories in its header)
node scripts/payment-decimals-test.mjs             # money inputs use step="0.01" not step="100" (static + Playwright checkValidity)
node scripts/sicknote-datemath-test.mjs            # sick-note date math under TZ=Africa/Johannesburg and TZ=UTC
node scripts/topbar-practicename-test.mjs          # static: topbar shows practiceName unconditionally (not `doctorName || practiceName`)
node scripts/mobile-keyboard-avoidance-check.mjs   # static: KeyboardAvoidingView/InputAccessoryView present in the 3 mobile doc modals
node scripts/appointment-payment-removal-check.mjs # static: payment UI identifiers removed from mobile appointment screen (payment lives on plans)
node scripts/plan-reminder-options-check.mjs       # Babel transform + content checks on mobile plan reminder options
```

Mobile has no bundled toolchain in the sandbox (no `mobile/node_modules`);
gate mobile edits with a Babel transform-check of the touched `.ts/.tsx`
files (`@babel/preset-typescript` + `preset-react`) — it catches syntax/JSX
errors. A real Expo build / device pass is still needed before a mobile
release.

UI test prerequisites (not in package.json to keep prod deps lean):
`npm i --no-save playwright-core chart.js @babel/standalone@7.26.10` and the
React UMD production builds copied to `node_modules/react-local/`
(`react.production.min.js`, `react-dom.production.min.js` from the
react/react-dom 18.3.1 npm tarballs). Chromium comes from
`/opt/pw-browsers/chromium` in CI/sandboxes; on this Windows machine swap to
`channel: 'chrome'` temporarily and **revert before finishing** (see the
named mistake above). NB: `npm i --no-save` prunes previously unsaved
packages — install them all in one command.

Syntax-check the dashboard after editing (it compiles in the browser, so a
typo = blank page):

```sh
node -e "const m=require('fs').readFileSync('admin.html','utf8').match(/<script type=\"text\/babel\">([\s\S]*?)<\/script>/);require('@babel/standalone').transform(m[1],{presets:['react']});console.log('JSX OK')"
```

## Conventions & gotchas

- PostgREST builders are **thenables without `.catch()`** — chain `.then()`
  first or just `await` and read `{ data, error }`. Calling `.catch()` on the
  builder throws synchronously (this bit us in staff.js).
- Soft deletes everywhere: filter `deleted_at IS NULL` in every query **and**
  in SQL functions (see migration 036 for the slot-availability fix).
- Appointment/session status changes go through explicit transition maps
  (`VALID_TRANSITIONS`, api/appointments.js ~line 69, mirrored in admin.html
  ~line 522). Terminal states (`completed`, `cancelled`) have no allowed
  moves.
- Appointment list ordering is filter-dependent (api/appointments.js
  ~1004–1015): date ascending by default, but **unscoped** `status=no_show`
  queries (no date/patient/month filter) sort most-recent-first so the
  Overview follow-up feed isn't crowded out by ancient no-shows. This is
  intentional — don't "normalize" it.
- `compute_available_slots(practice, date, duration)` is the single source of
  truth for bookable slots; the public booking POST re-validates against it.
- Buttons: use the shared `.btn` system (`.btn-primary` / `.btn-ghost` /
  `.btn-danger` / `.btn-sm`, admin.html ~lines 245–257) for CTA-style
  buttons. Calendar cells, tab pills, icon buttons, and dashboard tiles are
  *not* buttons — leave them alone.
- Overlay stacking: `.overlay` defaults to z-index 300 (~line 285);
  `.pt-drawer` (patient drawer) is z-index 9999 (~line 388). Anything opened
  from inside the drawer needs an explicit higher z-index.
- CDN scripts are lazy-loaded via `loadScript` / `loadChartJs` / `loadJsPDF`
  (admin.html ~lines 1512–1533) — never add a chart/PDF `<script>` to
  `<head>`; `scripts/lazy-load-test.mjs` guards this.
- Known dead code, intentionally unwired pending Healthbridge integration:
  the Claims page route is commented out (`// case 'claims': …`,
  admin.html ~line 11482) and `generateClaimPDF` (~line 1536) has zero call
  sites. Don't delete it and don't panic that it's unreachable.
- SA specifics: phone = 10 digits starting 0 (or +27 + 9); SA ID = 13 digits
  with embedded DOB + Luhn checksum (`saIdError()` in admin.html); passports
  = 1 letter + 8 digits; currency formatted as `R1 234.56`.
- WhatsApp links must convert local numbers: `0XX…` → `27XX…`
  (`waNumber()` in admin.html) — `wa.me/0…` silently fails.
- In admin.html, don't define components inside components and render them as
  `<JsxTags/>` — the type identity changes every render, remounting the
  subtree and swallowing clicks that race a re-render. Hoist them, or call as
  plain functions `{Foo(props)}` (see the AddPatientModal footer).
- Email HTML in API responses must escape user input (`escapeHtml` in
  bookings.js / contact.js).
- Claims: `api/_lib/claimScrub.js` validates a claim before submit (errors
  block, warnings advise); `api/_lib/claimSwitch.js` is the pluggable submit
  adapter (`manual` default; `CLAIM_SWITCH` env selects). See
  `docs/CLAIMS_SWITCH.md`. Patient debtor age-analysis + statements live in
  `api/revenue.js` (`?resource=aging` / `?resource=statement`); scheme-claim
  aging is separate (`?resource=claims_summary`) — don't merge them or you
  double-count.
- User-facing dates use `en-GB`/`en-ZA`; practice timezone is SAST (UTC+2),
  computed as `Date.now() + 2h` server-side (no DST in SA).

## Deploy checklist

1. Apply any new files in `migrations/` via the Supabase SQL editor. Latest
   is **038**. Migrations are manual, so prod can lag the code — features
   degrade gracefully until their migration runs (e.g. letterhead falls back
   to a text header; tooth/auth scrub rules just don't fire).
   - 037 — `practices.letterhead_data` + `patient_documents` `prescription` type.
   - 038 — `dental_tariff_codes.requires_tooth` / `requires_auth`.
2. `git push` → Vercel preview; merge to `main` → production.
3. Env vars (Vercel): `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, `PRACTICE_ID`, `RESEND_API_KEY`,
   `NOTIFY_SECRET`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`,
   `GOOGLE_MAPS_API_KEY` (optional), `CLAIM_SWITCH` (optional, default
   `manual` — selects the claim-switch adapter).
4. Staff accounts must have `staff.user_id` linked to their auth user or
   they'll get 403s from `requireStaff`.

## Workflow notes

- Work on a feature branch, open a PR, merge to `main` after CI (Vercel) is
  green. Recent work shipped as PRs #4–#7 (audit fixes, admin UX, mobile
  parity + prescriptions + letterhead, claims scrubbing + statements).
- A merged PR is finished — never restack new work on its branch. Branch
  fresh from `main` for follow-ups; if commits stranded on an already-merged
  branch, rebase them onto the new `main` and open a new PR.
- Before calling any task done: run the relevant scripts above yourself
  (including anything a sub-agent claims to have run), syntax-check
  admin.html if you touched it, Babel-check any mobile TS/TSX you touched,
  and `git diff` any file you temporarily tweaked to run tests locally.
- The Supabase MCP connector is often unauthenticated in these sessions —
  live DB access needs it authorized first (claude.ai connector settings).
  The GitHub MCP connector flaps; retry PR ops when it reconnects.
