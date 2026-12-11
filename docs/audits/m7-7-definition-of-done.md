# M7.7 final definition-of-done review — 2026-12-11

Dated record of the final gate (§25 criteria, §26 deliverables). Every result
below comes from a real run in this development sandbox on 2026-12-11 (Node
v22.23.4); where the environment could not produce or observe something, that
is stated instead of claimed. Prior audits are cited as evidence but nothing
here is carried over unverified.

## Verification run (fresh, for this record)

- `npm ci` — exit 0.
- `npm run check` — exit 0: Prettier clean across the repo; Vite 8.4.1 built
  185 modules to `dist/index.html` plus
  `dist/assets/index-BRB3mmUb.js` (827.11 kB, 214.97 kB gzip) in 192 ms, the
  only warning being the informational > 500 kB chunk notice; html-validate
  passed on `dist/index.html`; ESLint clean over `src/`.
- `npm test` (vitest) — **79 files, 644 tests passed** in 71.8 s, zero
  failures.
- `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run test:e2e`
  (Chromium 156.0.8078.129) — **7 passed** in 3.7 min against the **built**
  bundle served by `vite preview` at
  `http://127.0.0.1:4173/demo-website-repo/`: bounded JS-heap growth while
  running at speed (51.3 s), bidirectional view navigation preserving world
  params (44.5 s), save/load/reset round-trip (1.7 min), and four smoke checks
  — live-city, citizen-observatory, economic-observatory, scenarios — each
  returning HTTP 200 at pathname `/demo-website-repo/` and mounting without a
  console error, pageerror, or unhandled rejection.
- The e2e run wrote fresh captures of all four view states into gitignored
  `tests/e2e/screenshots/`; the Live City capture ships alongside this card as
  delivery evidence.

## §25 criterion review

1. **The city is navigable — verified.** Pedestrians walk the generated road
   graph (`src/nav`, `src/world/generation`); travelers stay inside the map
   and either arrive or end the trip through bounded recovery:
   `tests/integration/traveler-bounds.test.ts`, `tests/sim/travel.test.ts`.
   Deterministic layout rebuilds from a seed: `tests/world/generation.test.ts`.
2. **Citizens behave autonomously — verified.** Needs accumulate per tick, a
   utility-AI decision picks the activity with human-readable reasons, and the
   activity executes end to end: `tests/sim/needs.test.ts`,
   `tests/sim/decision.test.ts`, the eat/sleep/shop/work/leisure/relationship
   suites under `tests/sim`, and the full lifecycle in
   `tests/integration/citizen-lifecycle.test.ts`. Decisions and journeys are
   observable live at `?view=observatory` (`tests/ui/citizen-observatory.test.ts`).
3. **Buildings are functional — verified.** Virtual occupancy enters, occupies,
   and exits buildings (`tests/sim/occupancy.test.ts`); district operating
   schedules gate destinations open or closed (`tests/world/districts.test.ts`);
   utility availability gates operation (`tests/sim/utilities.test.ts`); the
   twelve generated kinds and their inventories are exercised in
   `tests/views/buildings-districts.test.ts`.
4. **Economy, resources, and municipal services interact — verified.**
   `tests/integration/economy-chain.test.ts` ties wages to purchases to stock
   to restocking exactly once; `tests/integration/waste-services.test.ts` ties
   generation to storage to collection to processing to cleanliness, including
   what happens when service fails; units cover budget
   (`tests/sim/budget.test.ts`) and disruption consequences
   (`tests/sim/service-disruption.test.ts`).
5. **Multiple views expose the sim — verified for the shipped entry points,
   with the gap declared.** `src/main.ts` wires four view states — Live City
   (default), `?view=observatory`, `?view=economic`, `?view=scenarios` — and
   this run's smoke checks proved each returns 200 at the Pages subpath and
   mounts cleanly. The five remaining observer panels (transportation, municipal
   services, buildings/districts, chronicle, laboratory) exist as tested modules
   over the shared world but have no URL entry point yet; state-hand-off
   navigation is the separate M5.14 card, still in progress. This is recorded
   honestly in `docs/limitations.md` ("Entry points not yet wired") and is not
   claimed here as finished navigation.
6. **Inspection works — verified.** Click-to-select with highlight ring and a
   contextual panel showing who/where/what/why/needs/history:
   `tests/render/selection.test.ts`, `tests/ui/inspection.test.ts`. Per-system
   inspectable snapshots back the deeper reads across `tests/sim`.
7. **Pause, accelerate, save, load, and regenerate work — verified in a real
   browser this run.** The e2e save/load/reset spec switches to a different
   seeded world, restores the saved snapshot, resets to the seeded default, and
   asserts the address bar reflects seed and population throughout; the
   navigation spec asserts `paused` and `seed` survive view links and reload.
   Units: `tests/ui/controls.test.ts` (pause/resume, speed presets, step,
   jump-to-time) and `tests/ui/persistence.test.ts` (snapshot schema,
   versioning, localStorage, URL state).
8. **The app is visually impressive — verified to the extent observable here.**
   The fresh Live City capture from this run shows generated districts, varied
   building kinds with rooftop and signage dressing, vegetation and street
   furniture, pedestrians on the roads, overlay toggles, the control bar, and
   the persistence panel. Craft was reviewed in the dated
   [m6-5-visual-qa.md](m6-5-visual-qa.md) record and its refinements landed
   (CHANGELOG Unreleased entries); deterministic variation is pinned by
   `tests/render/building-variation.test.ts` and neighbours. Real-hardware
   frame rate remains **unverified** in this sandbox (`docs/limitations.md`,
   [m7-3-performance-verification.md](m7-3-performance-verification.md)) and is
   not claimed here.
9. **Tests cover the interactions — verified.** This run: 79 vitest files /
   644 tests spanning sim (44), render (13), views (6), integration (5), ui
   (4), world (4), scenarios (1), perf (1), plus the reference slice; plus 2
   Playwright specs / 7 browser checks driving the built bundle. Determinism
   is proven in `tests/sim/determinism.test.ts`; failure paths (refused
   overflow, disruption consequences, unreachable destinations) are asserted in
   the corresponding `tests/sim` suites.
10. **The build succeeds — verified.** `npm run build` exited 0 in this run
    (figures above); CI runs the same build before its checks.
11. **Pages works — deploy path configured; live status not verifiable from
    here.** `.github/workflows/ci.yml` carries the `pages` job: on a push to
    `main`, after the checks job passes, it uploads `dist/` and deploys via
    `actions/deploy-pages@v5`. This run proved the exact artifact set serves
    correctly under `/demo-website-repo/` in Chromium. The live Pages URL could
    not be observed from this sandbox — no git remote is configured and network
    access reaches package registries only — so **no deployment is claimed**;
    see [m7-6-deployment-verification.md](m7-6-deployment-verification.md).
    Two external gates remain: Settings → Pages → Build and deployment =
    GitHub Actions, and a merge to `main`.
12. **Docs are sufficient — verified.** `README.md` covers local preview, the
    checks, and deployment; `docs/README.md` indexes every document;
    `architecture.md` maps subsystems and boundaries; `simulation-model.md`,
    `shared-interfaces.md`, `nav-graph-format.md`, `persistence-format.md`,
    `renderer-contract.md`, and `art-direction.md` own their topics;
    `CONTRIBUTING.md` and `AGENTS.md` govern contribution and automation.
13. **Limitations are honest — verified.** `docs/limitations.md` enumerates the
    scope exclusions (no power-grid topology, no tax policy, no deep transit
    scheduling), the live-tick depth caveat for the library-level economy and
    waste subsystems, the unwired view entry points, the unverified
    real-hardware FPS claim, bounded-journal history loss, and platform limits;
    every item traces to source or a dated audit. Nothing in this review
    contradicts it.
14. **No critical defects remain — verified for the checked surface.** Zero
    failures across 644 unit/integration tests and 7 e2e specs in this run;
    every e2e spec additionally asserts a clean console (no errors, pageerrors,
    or unhandled rejections). The M7.4 defect-resolution card closed, and no
    known open critical defect exists as of this record.

## §26 deliverables checklist

Each deliverable mapped to where it lives, or to an explicit unverifiable
status:

- **Source** — `src/`: 285 TypeScript modules across `core`, `nav`, `world`,
  `buildings`, `sim`, `render`, `ui`, `views`, `scenarios`, `persist`,
  `inspect`.
- **Runnable app** — `index.html` entry plus the Vite build to `dist/` (never
  committed, per repository rules); run locally with `npm run dev` or
  `npm run preview` (README.md).
- **Documentation** — the `docs/` tree (architecture, simulation model, shared
  interfaces, nav-graph and persistence formats, renderer contract, art
  direction, limitations) plus `README.md`, `CONTRIBUTING.md`, `AGENTS.md`.
- **Tests** — `tests/`: 79 vitest files (644 tests) and 2 Playwright specs
  (7 browser checks); CI runs both on every push and pull request.
- **Change history** — `CHANGELOG.md` (Keep a Changelog; the Unreleased section
  describes the shipped capabilities) and `VERSION` at 0.1.0.
- **CI and deployment configuration** — `.github/workflows/ci.yml` (checks job
  and Pages deploy job).
- **Dated verification records** — `docs/audits/`: m4-8 scale measurement,
  m6-1 atmosphere perf, m6-5 visual QA, m7-3 performance verification, m7-6
  deployment verification, and this record.
- **Live demo URL** — not verifiable from this environment; see criterion 11.
  No claim is made that the site is currently deployed.

## Verdict

All fourteen §25 criteria hold on the evidence above, and every §26 deliverable
is present except the live Pages URL, which this sandbox cannot observe and
which therefore stays recorded as unverified rather than claimed — consistent
with `docs/limitations.md` and the prior audits. The final gate is closed.
