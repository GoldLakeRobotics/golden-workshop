# Hosting and sign-in setup (Cloudflare, Neon, GitHub)

For the owner. Do the steps in order. **I do everything marked "Claude"** with the Neon command line (already signed in on this PC). **You do everything marked "You"**: it needs your payment card, your accounts or your phone. Screens change over time; if a label differs slightly, look for the nearest match, and stop and ask if something looks different in kind.

**Never paste** a token, password, key or connection string into chat, an issue or a file in the repository. Paste only the non-secret values named below.

## What gets built

| Name | Where | Purpose |
|---|---|---|
| `https://test-app.<domain>` | Cloudflare Pages project `golden-workshop-test` | The sign-in test page |
| `https://test-api.<domain>` | Neon Function `api` (development project) | The test API and sign-in forwarder |
| `https://app.<domain>` | Cloudflare Pages project `golden-workshop` | The real app |
| `https://api.<domain>` | Neon Function (production project, later) | The real API. Set up in 1.5 and 1.6 |
| `https://goldlakerobotics.github.io/golden-workshop/` | GitHub Pages | The current app, **kept running** |

The test names and the real names are siblings under one domain, so the browser treats the app and its API as the same site. That is what makes sign-in persist on Safari and iPhone.

**Cost:** the domain (yearly; Cloudflare sells at wholesale price, shown before you pay). Cloudflare Pages, Neon Free and GitHub Actions cost nothing. No other service is added.

---

## 1. Buy and configure the domain (You)

1. Go to <https://dash.cloudflare.com/sign-up>, create an account, verify your email, and turn on two-factor authentication (**My Profile → Authentication**).
2. **Domain Registration → Register Domains** (the exact menu name varies). Search for the name you want. Choose one whose price you accept, including the **renewal** price, which is shown beside it.
3. Add a payment method and complete the purchase. Leave **auto-renew** on, so the domain cannot lapse. WHOIS privacy is included.
4. Open the domain, then **DNS → Records**. A new domain has none, which is fine.
5. **SSL/TLS → Overview:** set the mode to **Full (strict)**.
6. **SSL/TLS → Edge Certificates:** turn on **Always Use HTTPS**. Leave HSTS off here (the app sends its own header).
7. **Speed → Optimization:** make sure **Rocket Loader** and **Auto Minify** are off (they rewrite scripts and break the security policy).
8. Tell me the domain name (not secret).

## 2. Neon side of the test API (Claude)

When you give me the domain, I will, using the CLI:
1. Register `test-api.<domain>` for function `api` on the development project and print the DNS target.
2. Add `https://test-app.<domain>` and `https://test-api.<domain>` as trusted domains for sign-in, and allow the test app's origin in the function.
3. Turn on email verification with codes and set the application name.
4. Deploy the function with registration **temporarily open**, and build the test page for your domain.

## 3. Point the API name at Neon (You)

1. Cloudflare → your domain → **DNS → Records → Add record**.
2. Type **CNAME**, Name `test-api`, Target: the value I give you (looks like `fn-custom-domains.us-east-2.aws.neon.tech`), **Proxy status: DNS only (grey cloud)**. A proxied (orange) record stops Neon issuing the certificate.
3. Save. Tell me; I check that the status reaches `active` (usually a few minutes), then test `https://test-api.<domain>/health`.

## 4. Create the test website (You)

1. Cloudflare → **Workers & Pages → Create → Pages → Upload assets** (Direct Upload).
2. Project name `golden-workshop-test`. Upload the folder `poc/web/dist` (I will have built it). **Deploy**.
3. Open the project → **Custom domains → Set up a custom domain** → `test-app.<domain>` → confirm. Because the domain is on Cloudflare, it adds the DNS record itself. Wait until it says **Active**.

## 5. Test sign-in on the real domain (You, with me)

Open `https://test-app.<domain>`. The page says **Test data only**. Use your own email address for the email tests, and throwaway passwords.

| # | Check | Expected |
|---|---|---|
| 1 | Choose **1b. Neon managed auth through our server**, press **Register**, enter the emailed code if asked | `SIGNED IN` |
| 2 | **Reload page**. Close the tab, open the address again | `SIGNED IN` |
| 3 | Repeat on **iPhone Safari**, then quit Safari fully and reopen; also on desktop Safari, Chrome, Edge, Firefox if you have them | `SIGNED IN` each time. Note any that fail |
| 4 | Next day, open it again | Still `SIGNED IN` (session lasts 7 days) |
| 5 | Press **Sign out**, then check | `SIGNED OUT` |
| 6 | Turn on airplane mode, reload | Page says `SERVER UNREACHABLE` and still shows `Local record` |
| 7 | **Try a wrong password 12 times** on your computer | Some `401`, then `429` |
| 8 | At once, on your phone **using mobile data (not Wi-Fi)**, sign in with the correct password | Works. This shows one visitor's guesses do not lock out another |
| 9 | Ask me to run the automated checks against the domain | All pass |
| 10 | In the browser's developer tools (Application → Cookies), look at `test-api.<domain>` | One `__Secure-neon-auth.session_token`, HttpOnly, Secure |

Tell me the results. If anything fails on Safari or iPhone, **stop**: do not continue to step 6 until we decide (fallback: self-hosted Better Auth, already built).

## 6. Connect the repository and deploy the real app (You, then Claude)

**How "connected" works.** Cloudflare's own Git integration would build and publish every push even when tests fail. Instead GitHub Actions builds, tests and uploads the finished files, so a failing test blocks the Cloudflare deployment exactly as it blocks GitHub Pages. GitHub stays the only source of code.

1. Cloudflare → **Workers & Pages → Create → Pages → Upload assets**. Project name `golden-workshop`. Upload any small file (for example a text file named `index.html`) to create it. This creates a Direct Upload project (a Git project cannot be changed to this later).
2. **API token:** **My Profile → API Tokens → Create Token → Create Custom Token.** Name `golden-workshop-ci`. Permissions: **Account → Cloudflare Pages → Edit**. Account resources: **Include → your account only**. Optionally set an expiry date (a year) and a note to renew. Create it and copy it once.
3. **Account ID:** Cloudflare → **Workers & Pages** → right-hand panel **Account ID**. Copy.
4. GitHub → repository `golden-workshop` → **Settings → Environments → New environment** → `cloudflare-production`. Under **Deployment branches**, choose **Selected branches → main**. Add environment **secrets** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (paste there only).
5. **Settings → Secrets and variables → Actions → Variables → New repository variable:**
   - `CLOUDFLARE_PAGES_PROJECT` = `golden-workshop`
   - `API_ORIGIN` = `https://api.<domain>` (the future real API; the security policy allows only this one outside address)
6. Tell me. I run the workflow (it is already in the repository). It rebuilds for the root path, runs the browser tests again, writes `_headers` (security headers below) and deploys.
7. Cloudflare → project `golden-workshop` → **Custom domains → Set up a custom domain** → `app.<domain>`. Wait for **Active**.
8. Open `https://app.<domain>`. I will check headers, installation as an app, offline use and updating there.

The old GitHub Pages site keeps deploying from every push, unchanged except for the moving notice in step 7 below.

## 7. Move your existing data (You)

Data belongs to an address, so `app.<domain>` starts empty. Nothing is deleted from the old address.

1. Open the **old** address → **Settings → Download backup**. Keep the `.gworkshop` file.
2. Open `https://app.<domain>` → **Settings → Restore from backup** → choose the file → review → **Restore**.
3. Check robots, notes, images and settings match. Repeat for every browser or device that holds data (each has its own copy).
4. If you installed the old app, install the new one and remove the old.
5. When you are happy, GitHub → **Settings → Secrets and variables → Actions → Variables**: add `NEW_APP_ORIGIN` = `https://app.<domain>`. After the next deployment the old address shows a notice with a link and the backup steps. Keep the old site for **at least six months**.

## What protects it (nothing for you to configure; I check it)

| Area | Setting |
|---|---|
| Cookies | Set by Neon auth through our function on `api.<domain>`: HttpOnly, Secure, host-only, never readable by scripts, never sent to other sites. Cookies are not used for the app's own files |
| CORS | The API answers only the app's exact origin, with credentials, and nothing else. State-changing requests from other origins are refused |
| Trusted domains | Only `https://app.<domain>` and `https://api.<domain>`. No `localhost` in production. No wildcards. Trusting `github.io` would trust every Pages site of the organisation, so it is not added |
| Security headers | Written to `_headers` by `scripts/headers.mjs`: script only from the app; connections only to the app and the API; no framing; no referrer; no MIME sniffing; HSTS (one day first, longer once stable); API responses never cached |
| Rate limits | Per user and per address on every API request; separate limits on sign-in forwarding and uploads |
| Registration | Open only on the test API, only while testing (below). Real accounts need administrator approval before writing |

## The privileged Neon key for account deletion

Neon's managed sign-in has no "delete my account" call for users. Removing a person's sign-in needs a Neon API key. **The narrowest key Neon offers is a project-scoped key with Editor rights on one project.** It cannot reach other projects, create keys or delete the project, but it can still change or delete everything inside that project. So it is the most sensitive secret in the system.

**Recommended design (proposed O17, built in milestone 1.6):** the internet-facing function **never holds this key**.
1. The function deletes the person's data immediately, marks the account deleted (all access refused at once) and writes the user ID to a deletion queue.
2. A scheduled GitHub Actions job, in an environment limited to `main`, reads the queue with a database role that can touch **only that table**, and deletes the sign-ins with the key. The key exists only in that GitHub environment secret.
3. Costs: the sign-in (and its email address) is removed within a day, not instantly. A scheduled job pauses after 60 days without repository activity.

Alternative: store the key as a function secret. Simpler and immediate, but a flaw in the function would expose it. Say which you prefer; the recommended design is the default.

Either way: the key is created only in the Neon Console (**Settings → API keys → Create new → Project-scoped**), never typed into chat, never in the app or repository, one key per purpose, renewed at least yearly, revoked the moment it may have leaked. **Nothing needs this key yet**, so create none now.

## 8. Close the test endpoint (Claude, when you say testing is finished)

The test function is **already closed** (no registration, test page returns 404). I open it only for step 5 and close it again right after, by redeploying without the `POC_OPEN` setting. When 1.5 starts I delete the test function and the development project's users. You can also delete the whole `golden-workshop-dev` project in the Neon Console (**Settings → Delete project**) at any time.

## Problems and undoing

| Problem | Fix |
|---|---|
| Custom domain stays `pending` in Neon | CNAME is still proxied (orange). Set it to DNS only. If your domain has CAA records, allow `letsencrypt.org` |
| Sign-in works on Chrome but not Safari | The app and API are not on sibling subdomains of one domain, or the cookie is missing: tell me the exact addresses |
| `INVALID_ORIGIN` | The app's address is missing from Neon's trusted domains: tell me, I add it |
| App is blank on `app.<domain>` | Look at the browser console for a security-policy message and send it to me |
| Undo everything | Delete the two Cloudflare Pages projects and the DNS records. The GitHub Pages site is untouched |
