# Golden Workshop

Free, open-source combat robot engineering and management app from Gold Lake Robotics. Works offline in the browser without an account; an optional account (Neon backend, in development) will add sync across devices. Early development: see [PROGRESS.md](PROGRESS.md). Requirements are in [docs/SPECIFICATION.md](docs/SPECIFICATION.md).

## Data and backups

All data stays in the browser. **Settings → Download backup** saves a `.gworkshop` file; **Restore from a backup** on any computer or browser replaces that workspace with it.

## Install and run

Requires Node 22.22 or newer.

```
npm install
npm run dev
```

Open the URL Vite prints; the service worker (offline use, updates) only runs in a production build:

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

Live at https://workshop.goldlakerobotics.com. `.github/workflows/ci.yml` checks every pull request; on `main`, once the checks pass, it deploys the static files to Cloudflare. The backend (database, API, accounts) runs on Neon: see `docs/SPECIFICATION.md` sections 20 to 28.

## Database and API

`db/migrations` holds the Postgres schema for the cloud features, `functions/api` the Neon Function that serves it. The app does not use either yet (accounts arrive in milestone 1.6). Specification section 29 describes them.

```
npm run db:migrate                                  # applies new migrations to the database in .env
node --env-file=.env db/api-login.ts <origins>      # lets the restricted role log in; writes .env.function
node functions/deploy.ts <branch>                   # deploys the function (needs NEON_PROJECT_ID)
```

`.env` comes from `neon env pull` and `.env.function` from `db/api-login.ts`; both are git-ignored. The database and API tests need a Postgres where they may create databases: in CI a service container, locally set `TEST_DATABASE_URL` to the direct connection string of a throwaway Neon branch. Without it they are skipped and say so.

## Icons

Edit `public/favicon.svg`, then run `npm run icons`. The current mark is provisional.

## Licence

[MIT](LICENSE) © Golden Workshop contributors.
