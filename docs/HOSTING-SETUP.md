# Hosting and sign-in setup: record and remaining steps

Completed 2026-12-09 (milestone 1.4b). Never put a token, password, key or connection string in chat, an issue or a file in the repository.

## What exists

| Address | What | Where |
|---|---|---|
| `https://workshop.goldlakerobotics.com` | The real app, static files only | Cloudflare Worker `golden-workshop` (assets, no script), deployed by GitHub Actions |
| `https://test-app.goldlakerobotics.com` | Sign-in test page (temporary) | Cloudflare Worker `golden-workshop-test`, uploaded by hand |
| `https://test-api.goldlakerobotics.com` | Test API and sign-in forwarder (temporary) | Neon Function `api`, development project. **Registration closed, test page returns 404** |
| `https://api.goldlakerobotics.com` | Future production API | Not created. Already allowed by the content security policy |
| `https://goldlakerobotics.github.io/golden-workshop/` | The previous app, kept running | GitHub Pages |
| `goldlakerobotics.com` | Reserved for a future website | Nothing |

DNS: `test-api` is a DNS-only CNAME to `fn-custom-domains.us-east-2.aws.neon.tech`; the Cloudflare site names were added by Cloudflare. Neon trusted domains for sign-in (development): the two test addresses and the function's own address.

## Deployment

GitHub Actions job `deploy-cloudflare` runs after the checks on every push to `main`: builds for the root path, runs the browser tests, writes `dist/_headers` with `scripts/headers.mjs`, then `wrangler deploy`. It is controlled by repository variables `CLOUDFLARE_DEPLOY`, `API_ORIGIN` and environment `cloudflare-production` (branch `main` only) with secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts edit and Account Settings read, this account, one year) and `CLOUDFLARE_ACCOUNT_ID`. Renew the token before it expires (2027-12-06).

## Verified on the real domain

DNS and HTTPS (valid certificates); Cloudflare deployment from GitHub Actions; security headers and strict content security policy with no violations in Chromium and WebKit; sign-in and session persistence across reload and a new tab in Chromium, WebKit, an iPhone profile and with third-party cookies blocked; email verification code (arrived in seconds); password reset by emailed link; 70 data-isolation and permission checks through `test-api`; CORS granted only to the app origin and state changes from other origins refused; offline loading and offline edits on `workshop`; moving a workspace (robot, notes, cover image) from the GitHub Pages address by backup and restore, byte-equal on re-export.

**Not covered:** a real iPhone or Safari (deferred), Firefox, the production Neon project, installed-app behaviour.

## Things learnt

- Cloudflare creates sites from "Upload assets" as Workers with static assets. They are still static hosting.
- Cloudflare **Web Analytics** is on by default for proxied sites and injects a script that our policy blocks. It is disabled (Web Analytics → Manage site → Disable). Check it stays off.
- Neon deployments take one to two minutes to go live after the CLI says completed.
- The shared Neon email sender shows the project name and `auth@mail.myneon.app`.

## Moving your data (for each browser that holds data)

1. Old address → **Settings → Download backup**.
2. `workshop.goldlakerobotics.com` → **Settings → Restore from a backup** → check the preview → **Replace my workspace**.
3. Check robots, notes and images. Install the new app if you used the old one as an app.
4. When ready, set the repository variable `NEW_APP_ORIGIN` to `https://workshop.goldlakerobotics.com` and push; the old address then shows a moving notice. Keep it for at least six months.

## Remaining steps

- **Before 1.6 (production):** create the production Neon project and set it up as in specification section 28; register `api.goldlakerobotics.com` for its function (DNS-only CNAME, as for `test-api`); add `https://workshop.goldlakerobotics.com` and `https://api.goldlakerobotics.com` as trusted domains; localhost off.
- **When 1.5 starts:** delete the test function, the test Worker `golden-workshop-test` and the `test-api` DNS record, or keep them closed.
- **Before public launch:** real iPhone and Safari test of `workshop` against the production API; custom email sender decision (O13).
- **Any time:** delete the Neon development project (Settings → Delete project) if no longer needed.
