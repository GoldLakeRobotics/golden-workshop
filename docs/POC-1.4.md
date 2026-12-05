# Milestone 1.4: Neon proof of concept (2026-12-05)

Code: [`poc/`](../poc/README.md), throwaway. Tested against a Free-plan development project in `aws-us-east-2` (Postgres 18) with synthetic accounts only. The app itself is unchanged.

## Verdict

**Go**, on one condition: before public accounts, the app and the API must share a domain (for example `app.example.com` and `api.example.com`). Without that, sign-in does not persist in WebKit (Safari's engine).

## Sign-in results

Register, then reload, then open a new tab. "Other site" is the app and Neon on unrelated domains (today's `github.io` situation, simulated with `localhost`). "Same origin" is the page served by the function itself, standing in for a shared domain.

| Method | Chromium, other site | Chromium, other site, third-party phase-out flag | WebKit and iPhone profile, other site | Same origin (all three) |
|---|---|---|---|---|
| Managed auth, called directly | stays signed in | stays | **signed out** | stays* |
| Managed auth through our function | stays | stays | **signed out** | stays |
| Self-hosted Better Auth, cookie | stays | stays | **signed out** | stays |
| Self-hosted Better Auth, token | stays | stays | stays | stays |

\* The page and Neon's auth host are different hosts under `neon.tech`, so this is not a real same-domain case.

- Neon's cookie is `Partitioned`, which is why Chromium keeps working. It did not help WebKit.
- **Not tested:** real Safari, real iPhone or iPad (Playwright's WebKit is not Apple's Safari), Firefox (would not launch on the test PC), Edge, browser restart, sessions older than minutes, email verification, password reset, installed PWA, a real custom domain.

## Other results (`poc/test/api.mjs`: 70 checks, all passed)

| Area | Result |
|---|---|
| Registration, sign-in | Work with managed and self-hosted auth. New accounts are `pending` and cannot write until approved |
| Isolation | A second user could not read, add, change or delete another's robots, members or images, including with known IDs |
| Permissions | Viewer reads only and cannot promote themselves; owner manages members |
| Row-level security | Server role cannot bypass it, sees nothing without a verified user, and cannot read auth tables or change approval status. All tables have it forced |
| Input | Unknown fields, non-images, oversized uploads and altered tokens refused |
| Images | Private bucket; unsigned access refused; 5-minute link after a permission check |
| Account deletion | Rows and images removed; refused while sole owner of a shared workspace. Self-hosted: sign-in removed too. Managed: see below |
| Rate limits | Per user and per address in Postgres; sign-in guessing limited; a forged address header did not reset it |
| Neon unreachable | The test page kept its local record. The real app makes no Neon calls yet; its 41 unit and 25 browser tests pass |

## Authentication choice

| | A. Managed auth through our function (**recommended**) | B. Self-hosted Better Auth in our function |
|---|---|---|
| Works in WebKit with a shared domain | Yes (same-origin test) | Yes |
| Email codes and password reset | Neon's sender usable in development | **No Neon sender available**: needs an email provider from the start |
| Account deletion | No self-service. Needs a Neon API key held by the function (proven with the CLI, not yet from the function). A project-scoped key can change the whole project | Built in, password checked |
| Who patches and runs auth | Neon | Us |
| Open question | Whether managed auth's own limits count each visitor or the proxy as a whole. The caller's address is forwarded and appeared to be recorded; confirm from two networks | None found |

A contradicts nothing you decided and keeps O13. B is the fallback; its code is in the proof of concept.

## Limitations found

- Managed auth has no `delete-user` for users and does not accept bearer tokens.
- After a managed user is deleted, an already issued token stays valid for up to 15 minutes. It could recreate an empty `pending` profile, nothing more. Production should also check a deleted-users list.
- Neon's owner connection bypasses row-level security, so the function must use its own restricted role. Row-level security limits mistakes in queries; it does not protect against a compromised function, which chooses the user ID.
- The function's `neon.tech` address stays public even with a custom domain.
- The rate limiter costs a database write per request, so refused floods still use compute. It does not stop a distributed attack. Old counters need cleanup.
- Uploads are checked by file signature and size, not decoded or measured.
- CI does not yet run the cloud tests.

## Cloudflare Pages evaluation

From documentation and a local build; **nothing was created or deployed on Cloudflare**.

| Concern | GitHub Pages | Cloudflare Pages (Free) |
|---|---|---|
| Custom subdomain | Yes | Yes, by CNAME from any DNS provider (apex needs Cloudflare DNS) |
| Cookies and Safari | Solved by a shared domain with the API, not by the host. `*.pages.dev` is as cross-site to Neon as `github.io` | Same |
| Security headers | None configurable (CSP by `<meta>` only) | `_headers` file: 100 rules, 2,000 characters a line |
| Existing device data | Setting a custom domain is expected to redirect the old address, so people could no longer open it to export (confirm before choosing) | The old `github.io` site can stay up with an export notice while the new address runs |
| PWA | Works today | A root-path build gives `/` start URL and scope. Offline, update and install not tested there. Installed apps must be reinstalled |
| Deployment | In place | `wrangler pages deploy` from the existing GitHub Actions workflow, with an API token and account ID as secrets |
| Free limits | Published soft limits | 500 builds a month on Cloudflare's builder, 20,000 files, 25 MiB per file; static requests free and unlimited |

**Recommendation:** move to Cloudflare Pages as static hosting only, with no Pages Functions or Workers. Reasons: safe data migration and real security headers. It is not needed for sign-in.

**Device data** is tied to the address. Any move: keep the old site running, add a "download your backup, restore it at the new address" notice, keep it for several months.

## Cost and usage

- Spent: $0. No card, no paid feature.
- Database after testing: about 9 MB of 1 GB, measured with about 60 test accounts, since removed.
- Compute, egress and function usage: the project's counters still read zero at the end of testing, so **not yet measured**. Check the Console after a day.
- First request after 5+ idle minutes: about 0.9 s; warm: about 0.1 s (one sample each).
- Free compute is 100 CU-hours a month: 400 hours awake at 0.25 CU. Steady traffic around the clock (about 730 hours) would not fit.
- Likely costs before release: a domain (yearly) and an email sender. Prices not checked.

## What exists in your Neon account

Project `golden-workshop-dev` (organisation "Kai"), compute 0.25–0.5 CU; managed auth with the Organization plugin off; private bucket `workspace-files`; function `api`; one trusted domain (the function's address); database roles `app_api` and `selfauth_rw`; schemas `app` and `selfauth`; no users (test accounts were removed). Email verification is off and localhost is allowed, as development settings. The function and registration are **publicly reachable**; new accounts cannot write. Delete the project when finished testing if you prefer. Local secrets are in `poc/.env` and `poc/.env.function`, which git ignores (the pulled file also holds an unused AI Gateway token).

## Your steps

### 1. Try a real iPhone and Safari (about 5 minutes)
1. Open the function's `/poc` address (given in the milestone report, or Neon Console → your branch → Functions → `api`, then add `/poc`).
2. Choose **1b. Neon managed auth through our server**, press **Register a throwaway account**. Expect `SIGNED IN`.
3. Press **Reload page**, then close the tab and reopen the address. Expect `SIGNED IN`.
4. Repeat after quitting Safari, and once more the next day.

This covers the shared-domain case. To check the other-site case on a real device, host `poc/web/dist/index.html` elsewhere (step 2) and send me its address so I can allow it.

### 2. Cloudflare (only if you want it evaluated live)
1. Create an account at dash.cloudflare.com and turn on two-factor authentication. No card is needed for Pages.
2. **Workers & Pages → Create → Pages → Upload assets** (direct upload). Project name `golden-workshop-test`.
3. Upload the folder `poc/web/dist`. Do not connect the GitHub repository.
4. Send me the `https://….pages.dev` address.

For automated deployment later: **My Profile → API Tokens → Create Token → Custom token**, permission **Account · Cloudflare Pages · Edit**, your account only. In GitHub: repository → Settings → Environments → `production` → secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Never paste them into chat.

### 3. Domain (needed before 1.6)
Tell me which domain you own or will buy. Then:
- **App:** Cloudflare project → **Custom domains → Set up a domain** → `app.<domain>`; add the shown CNAME at your DNS provider.
- **API:** Neon Console → project **Settings → Functions → Custom domains → Add custom domain** → `api.<domain>`, function `api`; add the shown CNAME. If your DNS is at Cloudflare, set that record to **DNS only**.
- **Auth:** Neon Console → **Auth → Configuration → Domains** → add `https://app.<domain>` and `https://api.<domain>`.

### 4. Neon (now, optional)
After a day, open the project's overview and note compute hours, storage and network transfer, so we have real numbers.

## Recommended next steps
1. You: iPhone/Safari test, domain choice, decide authentication (A or B) and hosting.
2. Before 1.5 code: with the domain, repeat sign-in on `app.` and `api.` including real devices, email verification and password reset, and the two-network rate-limit check.
3. Then 1.5: database foundation with migrations and policy tests in CI.
