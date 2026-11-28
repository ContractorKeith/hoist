# Leases serialize per-app work; the store is the source of truth

Every operation that changes an app's containers, routes, logs or preview resources runs under
that app's SQLite lease (see AGENTS.md for timing). Functions that need the lease do not take
it themselves: log pruning and preview teardown require the caller to hold it for the whole
operation, so the live check and the removal cannot interleave with a cutover. Chosen over
fine-grained locks because one lease per app is easy to reason about and every caller is
already inside one.

What follows from it:

- Reconcile updates one app at a time under its lease and never loads a full routing snapshot.
  Containers of apps it does not know may belong to an in-flight push; a live lease protects
  them.
- After every Caddy restart, serve rebuilds routes from the store; it never replays a config
  file that may predate a cutover. Restart repair runs beside the supervisor with bounded
  attempts and cancellable backoff.
- A failed supervisor startup keeps an unreaped child's PID in the `serve` lease so the next
  owner can reap it. Only a recorded child whose executable and config belong to this
  `HOIST_DIR` is ever reaped.
- Post-receive runs after Git has committed ref updates, so it acts on committed state only.
  It treats a preview whose release was created after the hook process started (time taken
  before any delay or lease wait) as recreated by a later push, and leaves it alone.
- Hook creation and upgrade repair share one template. Repair removes abandoned staging files
  but never one another repair is writing, and closes the writable descriptor before the
  rename so Git can exec the hook immediately.

Where: `src/adapters/app-lock.ts`, `src/adapters/orphan-caddy.ts`, `src/core/reconcile.ts`,
`src/core/reconcile-retry.ts`, `src/core/logs.ts`, `src/core/previews.ts`, `src/server.ts`,
`src/cli/index.ts`, `src/git/post-receive.ts`, `src/git/repository.ts`.
