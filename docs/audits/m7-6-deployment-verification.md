# M7.6 deployment verification — 2026-12-11

Dated record of what was actually verified for the GitHub Pages deployment
card (§26, §3): the production static build, the bundle's behaviour under the
`/demo-website-repo/` subpath, and the state of the live deployment. Every
result below comes from a real run in this development sandbox on 2026-12-11;
where the environment could not produce or observe something, that is stated
instead of claimed. Nothing is carried over from older audits.

## What was verified locally

- **Production build succeeds.** `npm ci` then `npm run build`: Vite 8.4.1
  (rolldown) transformed 185 modules and emitted `dist/index.html` plus
  `dist/assets/index-BRB3mmUb.js` in 193 ms. The only warning is the usual
  > 500 kB chunk-size notice, which is informational, not an error.
- **The built bundle is written for the subpath.** `dist/index.html` loads its
  script as `/demo-website-repo/assets/index-BRB3mmUb.js` — the base path from
  `vite.config.ts` is injected into the output, so static hosting under the
  repository subpath resolves every asset without rewrite rules.
- **All repo checks pass.** `npm run check` (Prettier `--check .`, the build
  above, `html-validate dist/index.html`, ESLint over `src/`) exited 0.
- **The site works under the subpath in a real browser.**
  `npx playwright test` with the system Chromium (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium`,
  Chromium 156.0.8078.129) ran the full suite against the **built** `dist/`
  bundle served by `vite preview` at `http://127.0.0.1:4173/demo-website-repo/`:
  **7 passed**, including the four smoke checks that each view state
  (`live-city`, `citizen-observatory`, `economic-observatory`, `scenarios`)
  returns HTTP 200 at pathname `/demo-website-repo/`, mounts without runtime
  errors, and the two health specs (bounded heap growth, bidirectional view
  navigation, save/load/reset round-trip). Total run time 3.9 min.

This is the strongest browser-level evidence available offline: the same
static files the Pages job uploads, served under the same base path Pages will
use. A plain static file server versus `vite preview` differs only in headers,
which the app does not depend on.

## The deploy path (as configured, not yet observed running)

`.github/workflows/ci.yml` contains the finalized `pages` job: on a push to
`main`, after the `ci` checks job passes, it checks out the repo, sets up Node
22, runs `npm ci` and `npm run build`, configures Pages
(`actions/configure-pages@v6`), uploads `dist/`
(`actions/upload-pages-artifact@v5`), and deploys
(`actions/deploy-pages@v5`) with `id-token: write` / `pages: write` permissions
in the `github-pages` environment. One change to this file was made while
finalizing: none — verification exposed no defect in it.

Two things outside the repository gate a real deployment, and neither can be
confirmed from this sandbox:

1. The repository setting **Settings → Pages → Build and deployment = GitHub
   Actions** must be selected (documented in `README.md`; it is account/repo
   configuration, not a file).
2. The workflow only runs on a push to `main`, and `AGENTS.md` forbids pushing
   `main` directly — so deployment happens when a branch containing this work
   merges, by someone with push access.

## Live status: not verified from this environment

**The live Pages URL could not be verified from this sandbox, and no claim is
made that the site is currently deployed.** Concretely, as observed on
2026-12-11:

- This worktree has **no git remote** configured (`git remote -v` is empty),
  so there is nothing to push to from here, and the `pages` job cannot be
  triggered by this environment.
- Sandbox networking reaches package registries through an approved proxy
  only; there is no access to GitHub or to any hosted Pages URL, and the
  repository's org/name is not recorded anywhere in the tree to construct one.

What remains true regardless: the exact artifact set that the workflow uploads
was built and exercised under the Pages subpath in a real browser on the date
above. If the Pages setting and a merge to `main` line up, the deployed site
serves those verified files at `https://<owner>.github.io/demo-website-repo/`.
Anyone with repo access can close the loop by checking the workflow run and
fetching that URL after the next push to `main`; until then, "live site
verified" is deliberately **not** asserted here.
