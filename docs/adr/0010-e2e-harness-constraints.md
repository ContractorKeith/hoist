# E2E harness constraints

The e2e suite runs against real Docker and Caddy on a shared CI daemon, with no test-only
dependencies. These choices keep it deterministic:

- The optional Chromium check uses a minimal hand-written DevTools client instead of a browser
  test dependency. It starts Chromium with `cwd` at the repo root and
  `TMPDIR=/proc/self/cwd/.tmp`, a short alias for the repo's `.tmp`, because Linux limits
  Unix-socket paths and Chromium puts sockets under `TMPDIR`; deeply nested worktrees exceed it.
- Preview teardown gets 20 s on the shared daemon; PLAN §10.5's 10 s target is measured
  manually on an idle VM.
- Connection-count tests warm Bun's HTTP machinery before measuring.
- Docker images inherit labels from their parents, so reaper tests name an absent release
  explicitly.
- Dashboard route tests use a cheaper real Argon2id fixture; the production hashing policy is
  tested separately.

Where: `test/e2e/browser-cdp.ts`, `test/e2e/dashboard-browser.ts`, `test/e2e/previews.test.ts`,
`test/e2e/push.test.ts`, `test/e2e/cutover.test.ts`, `test/unit/dashboard-auth.test.ts`.
