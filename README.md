# demo-website-repo

This repository holds the demo website; `index.html` is the entry page.

The site is a static bundle built with TypeScript, Vite, and Three.js. The
source lives in `src/`, and `npm run build` emits the deployable bundle to
`dist/`. GitHub Pages deploys that bundle under the `/demo-website-repo/`
subpath.

## Preview it locally

Start the Vite dev server:

```sh
npm run dev
```

Then open the URL Vite prints (usually <http://localhost:5173/>).

Or preview the built bundle:

```sh
npm run build
npm run preview
```

## Run the checks

```sh
npm ci
npm run check
```

That runs all the checks the CI job runs:

```sh
npx prettier --check .
npm run build
npx html-validate dist/index.html
npx eslint src/
```

## Deployment

`.github/workflows/ci.yml` runs the checks on every push and pull request. On a
push to `main` it then runs a `pages` job that builds the bundle and uploads
`dist/` as the Pages artifact, so the site is served under the
`/demo-website-repo/` subpath. The deploy needs the repository's Pages setting
pointed at **GitHub Actions** (Settings → Pages → Build and deployment); that is
a repository setting, not a file in this repo.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the layout, the conventions and how
to add a page, and [AGENTS.md](AGENTS.md) if you are an automated contributor.
Changes are recorded in [CHANGELOG.md](CHANGELOG.md).
