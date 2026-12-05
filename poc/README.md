# Milestone 1.4 proof of concept

Throwaway code that tested Neon sign-in, access control, images and account deletion. It is not part of the app. Findings: `../docs/POC-1.4.md`.

Needs a **development** Neon project with Managed Better Auth and a private bucket `workspace-files`, and the Neon CLI signed in. Never point it at production.

```powershell
npm ci
$env:NEON_PROJECT_ID = '<project id>'
neon env pull --project-id $env:NEON_PROJECT_ID --branch main --file .env
node setup.mjs <function url>      # roles, tables, secrets in .env.function (git-ignored)
node build.mjs <function url>
node deploy.mjs
node test/api.mjs <function url>
node test/browsers.mjs <function url>
```

The function URL is `https://<branch id>-api.<NEON_FUNCTION_HOST_SUFFIX>`. Add it as a trusted domain (`neon neon-auth domain add <url>`). `setup.mjs` drops and recreates the `app` schema and changes the role passwords.
