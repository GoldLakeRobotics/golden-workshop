# Hosting and sign-in setup: record and remaining steps

Completed 2026-12-09 (milestone 1.4b). Never put a token, password, key or connection string in chat, an issue or a file in the repository.

## What exists

| Address | What | Where |
|---|---|---|
| `https://workshop.goldlakerobotics.com` | The app (permanent address), static files only | Cloudflare Worker `golden-workshop` (assets, no script), deployed by GitHub Actions |
| `https://api.goldlakerobotics.com` | Future production API | Not created. Already allowed by the content security policy |
| `goldlakerobotics.com` | Reserved for a future website | Nothing |
| Development API | Skeleton from milestone 1.5, for tests only | Function `api` on branch `development` of Neon project `golden-workshop-dev`, at its Neon-given address |

Retired on 2026-12-09: the GitHub Pages site (switched off; the owner was its only user), the `test-api` custom domain (removed from Neon). Still to remove by hand in Cloudflare: Worker `golden-workshop-test` (and with it `test-app`) and the `test-api` DNS record. The development project's `main` branch keeps the 1.4 proof of concept (its function has registration closed).

## Deployment

GitHub Actions job `deploy` runs after the checks on every push to `main`: builds for the root path, writes `dist/_headers` with `scripts/headers.mjs`, then `wrangler deploy`. It uses repository variable `API_ORIGIN` and environment `cloudflare-production` (branch `main` only) with secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts edit and Account Settings read, this account, one year) and `CLOUDFLARE_ACCOUNT_ID`. Renew the token before it expires (2027-12-06).

## Verified on the real domain

DNS and HTTPS (valid certificates); Cloudflare deployment from GitHub Actions; security headers and strict content security policy with no violations in Chromium and WebKit; sign-in and session persistence across reload and a new tab in Chromium, WebKit, an iPhone profile and with third-party cookies blocked; email verification code (arrived in seconds); password reset by emailed link; 70 data-isolation and permission checks through `test-api`; CORS granted only to the app origin and state changes from other origins refused; offline loading and offline edits on `workshop`; moving a workspace (robot, notes, cover image) from the GitHub Pages address by backup and restore, identical on re-export. 70 isolation checks and the sign-in tests ran through the since-removed `test-api` address.

**Not covered:** a real iPhone or Safari (deferred), Firefox, the production Neon project, installed-app behaviour.

## Things learnt

- Cloudflare creates sites from "Upload assets" as Workers with static assets. They are still static hosting.
- Cloudflare **Web Analytics** is on by default for proxied sites and injects a script that our policy blocks. It is disabled (Web Analytics → Manage site → Disable). Check it stays off.
- Neon deployments take one to two minutes to go live after the CLI says completed.
- The shared Neon email sender shows the project name and `auth@mail.myneon.app`.

## Moving data between browsers or addresses

**Settings → Download backup** on the old copy, then **Settings → Restore from a backup** on the new one, check the preview and choose **Replace my workspace**.

## Remaining steps

- **Done in 1.6 (2026-12-09):** production project `golden-workshop` (aws-us-east-2, Postgres 18) with sign-in (app name Golden Workshop, verification by code, localhost off, organization plugin off, trusted domains the app and the API), both migrations, function `api` deployed with registration closed, `api.goldlakerobotics.com` registered for it, and GitHub environment `account-deletion` (branch `main` only) holding the restricted database login and the project and branch ids.
- **Production go-live (done 2026-12-09):** `api.goldlakerobotics.com` is live (Let's Encrypt certificate); the deletion job's Neon key (project-scoped, `golden-workshop` only) is in the `account-deletion` environment; a disposable account was registered, approved and deleted through the real job (sign-in removed, queue entry `done`); the owner account was registered with an emailed code, approved with `db/admin.ts`, kept its session across a new tab, and completed a password reset.
- **To let someone in during the beta:** set `REGISTRATION_OPEN=true` in `.env.function.production`, run `FUNCTION_ENV_FILE=.env.function.production NEON_PROJECT_ID=falling-poetry-47070625 node functions/deploy.ts main`, wait until a sign-up from the app origin works, let them register, delete the setting and deploy again, wait until a sign-up answers `REGISTRATION_CLOSED` (a deployment can take a minute or two to take effect), then `node --env-file=.env.production db/admin.ts approve <email>`.
- **Before public launch:** real iPhone and Safari test of `workshop` against the production API; custom email sender decision (O13); the unused AI Gateway on the development project can be disabled.
- **Any time:** delete the Neon development project (Settings → Delete project) if no longer needed.
