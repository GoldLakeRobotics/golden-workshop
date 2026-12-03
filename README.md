# Golden Workshop

Free, open-source combat robot engineering and management app from Gold Lake Robotics. Static, client-side and offline-capable; no accounts or backend. Early development: see [PROGRESS.md](PROGRESS.md). Requirements are in [docs/SPECIFICATION.md](docs/SPECIFICATION.md).

## Install and run

Requires Node 22.22 or newer.

```
npm install
npm run dev
```

Open the URL Vite prints; the app is served under `/golden-workshop/`. The service worker (offline use, updates) only runs in a production build:

```
npm run build
npm run preview
```

## Test

```
npx playwright install chromium   # first time only
npm run check                     # types, lint, unit tests, build, browser tests
```

`npm run test:e2e` tests the existing `dist/`, so build first.

## Deploy

`.github/workflows/ci.yml` checks every pull request and deploys `main` to GitHub Pages.

1. Create the `golden-workshop` repository in the Gold Lake Robotics organisation (free plans need it to be public for Pages).
2. In Settings → Pages, set the source to **GitHub Actions**.
3. Push `main`.

CI sets the subpath from the repository name. To build for another path, set `BASE_PATH` (for example `/my-fork/`); in Git Bash also set `MSYS_NO_PATHCONV=1`.

## Icons

Edit `public/favicon.svg`, then run `npm run icons`. The current mark is provisional.

## Licence

[MIT](LICENSE) © Golden Workshop contributors.
