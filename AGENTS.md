# AGENTS.md

Rules for automated contributors working in this repository.

## What this repo is

A static website built with TypeScript, Vite, and Three.js. The source lives in
`src/`, Vite builds it to `dist/`, and GitHub Pages deploys that bundle under
the `/demo-website-repo/` subpath.

## Map

| Path                       | Purpose                                           |
| -------------------------- | ------------------------------------------------- |
| `index.html`               | Entry page; inline `<style>`, loads the TS module |
| `src/main.ts`              | Three.js scene entry point                        |
| `vite.config.ts`           | Build config with base path                       |
| `tsconfig.json`            | TypeScript compiler config                        |
| `.github/workflows/ci.yml` | Checks job + Pages deploy job                     |
| `package.json`             | Dev tooling, scripts, and engines                 |
| `package-lock.json`        | npm-generated; never hand-edit                    |
| `eslint.config.js`         | Flat ESLint config with TypeScript support        |
| `.htmlvalidate.json`       | html-validate config                              |
| `.prettierrc.json`         | Prettier config                                   |
| `.prettierignore`          | Paths Prettier skips                              |
| `README.md`                | Human-facing overview                             |
| `CONTRIBUTING.md`          | Conventions and how to add a page                 |
| `CHANGELOG.md`             | Keep a Changelog + SemVer                         |

## Commands

```sh
npm ci              # install pinned dev tooling
npm run dev         # start Vite dev server
npm run build       # build to dist/
npm run preview     # preview the built bundle
npm run check       # everything CI checks, in order
npm run format      # let Prettier fix formatting
npx prettier --check .
npx html-validate dist/index.html
npx eslint src/
```

CI and local checks need Node.js 22+. `ci.yml` pins `node-version: 22`.

## Style and accessibility

- Decorative layers get `aria-hidden="true"` and must never alter the accessible
  name or text of real content.
- Respect `prefers-reduced-motion: reduce`: offer a static equivalent and do not
  start an animation loop.
- Never introduce horizontal scroll.
- Animate with `requestAnimationFrame`, not layout properties.

## Never add

- Server code, APIs, or anything needing a process other than a static file
  server.
- Generated output committed to the repo, including `dist/`.
- A new file at a path the Pages deploy does not serve.

## Keeping CI green

- Fix the code, not the rules. Do not add rule exceptions, ignore entries or
  disable comments to make a check pass.
- The three entries in `.htmlvalidate.json` are the single exception, and they
  are not relaxations of what gets checked: Prettier and html-validate disagree
  on syntax style, so `void-style` is off, `doctype-style` is pinned to
  `lowercase`, and `no-inline-style` is off because the entry page carries an
  inline `<style>` block. Keep them as they are; do not add more.
- Every pull request adds an entry under **Unreleased** in `CHANGELOG.md`.
- Branch from `main`, open a pull request, use Conventional Commit messages, and
  do not push to `main` directly.
