# Golden Workshop

Free, open-source combat robot engineering and management app from Gold Lake Robotics. Works offline in the browser without an account; an optional, approved account (Neon backend) keeps your robots in the cloud for use on any device, with no offline editing of cloud projects. Early development: see [PROGRESS.md](PROGRESS.md). Requirements are in [docs/SPECIFICATION.md](docs/SPECIFICATION.md).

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

`db/migrations` holds the Postgres schema for the cloud features, `functions/api` the Neon Function that serves it. Accounts (milestone 1.6), the cloud workspace (1.7), cover images (1.8) and the bill of materials (1.9) use them; specification sections 29 to 33 describe them. Cover images live in a private Neon Object Storage bucket, `workspace-files`, which each branch needs once: `neon buckets create workspace-files --project-id <id> --branch <name>`. The dev server has no accounts unless `API_ORIGIN` is set; a production build talks to `https://api.goldlakerobotics.com`.

```
npm run db:migrate                                  # applies new migrations to the database in .env
node --env-file=.env db/api-login.ts <origins>      # lets the restricted role log in; writes .env.function
node functions/deploy.ts <branch>                   # deploys the function (needs NEON_PROJECT_ID)
node --env-file=.env db/admin.ts pending            # accounts waiting; also: list, approve <email>, block <email>
```

Production uses `.env.production` and `.env.function.production` (set `FUNCTION_ENV_FILE`), so it never mixes with development. New accounts are refused unless the function setting `REGISTRATION_OPEN` is `true`; development has it, production does not. Account deletion runs as `.github/workflows/deletion-queue.yml` (`db/process-deletions.ts`).

`.env` comes from `neon env pull` and `.env.function` from `db/api-login.ts`; both are git-ignored. The database and API tests need a Postgres where they may create databases: in CI a service container, locally set `TEST_DATABASE_URL` to the direct connection string of a throwaway Neon branch. Without it they are skipped and say so.

## Icons

Edit `public/favicon.svg`, then run `npm run icons`. The current mark is provisional.

## Licence

[MIT](LICENSE) © Golden Workshop contributors.
