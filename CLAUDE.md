<!-- token-harness:start -->
## Lean coding workflow
- Make the smallest correct change; preserve unrelated behavior. Ask only if blocked.
- Use native Grep/Glob or `python .token-harness/harness.py search TERM` to locate code; read relevant ranges, not entire large files. Avoid generated files and secrets.
- For unfamiliar projects, use `python .token-harness/harness.py map`. Read `.token-harness/PROJECT.md` or `STATE.md` only when relevant; skip empty templates.
- Prefer one agent; no delegation, broad refactors or web research unless needed. Do not repeat unchanged reads without reason.
- Run focused tests first. For noisy commands use `python .token-harness/harness.py run -- COMMAND ARGS` (keeps full local log and exit status). Inspect more output when needed. Never conceal failures.
- Update STATE.md only after meaningful milestones; keep it under 20 lines. Do not store secrets.
- Final reply: changes, verification, blockers; concise. Correctness and safety override brevity.
<!-- token-harness:end -->

## Golden Workshop
- `docs/SPECIFICATION.md` is authoritative; change it before changing behaviour. Read only the sections you need.
- One milestone at a time (`PROGRESS.md`); start the next only with approval. To finish: `npm run check`, update PROGRESS.md and CHANGELOG.md, commit and push `main`, confirm GitHub Actions passes and the live site updated, test the new features in a real browser, report.
- No placeholder pages, invented component data or unneeded dependencies.
- Layout: `src/app` (shell, routing, theme), `src/pages`, `src/components`; add `domain/` (pure), `data/`, `cloud/`, `features/`, plus root `db/` and `functions/`, as spec section 2 requires.
- Backend is Neon only (spec sections 20–28). Check current Neon docs before cloud work. The repo is public: no secrets, connection strings or user data.
- PROGRESS.md replaces `.token-harness/STATE.md`.
