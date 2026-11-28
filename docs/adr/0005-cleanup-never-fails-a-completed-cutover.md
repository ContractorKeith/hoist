# Cleanup is best-effort and never fails a completed cutover

Once a cutover has committed, the push succeeded. Retention, image cleanup and log writes that
follow it may fail, but they log and carry on; they never turn a completed cutover into a
rejected push. Chosen because a rejected push after traffic has moved would tell the owner the
deploy failed when it did not.

What follows from it:

- Core owns release state transitions. The hook supplies a confined checkout and a durable log
  sink; the health probe owns HTTP while core owns the deadline and polling policy.
- Build cleanup is best-effort: one Docker error must not hide the build error or skip the
  remaining images. Dependent images are retried only while the full labelled listing keeps
  shrinking, which bounds the loop without needing Docker's parent graph.
- Retention keeps failed releases' logs but still makes their one image-cleanup attempt.
- Only the expected absence is ignored silently: `DockerError` 404 for images, `ReleaseGoneError`
  for a vanished release row. Other image-cleanup and `failRelease` errors are logged to stderr and
  cleanup continues, so the push still reports the original build error; a row left `building`
  is repaired by reconcile when serve next starts.
- Swallow-all `.catch` handlers are gone from core cleanup: listing failures and a failed candidate
  stop are logged; `removeImages` treats `DockerError` 404 and 409 (a dependent image the loop
  retries) as expected, keeps trying the other images past any other error, and fails only if
  images remain, naming the last unexpected error; Caddy's unreachable state is a typed
  `CaddyUnreachableError`, never matched by message text.
- The dashboard app page renders without rollback choices when Docker cannot be reached; a
  rollback request then answers 503 instead of failing the whole page.
- A preview sweep failure never skips supervised-child cleanup on shutdown.

Where: `src/core/build.ts`, `src/core/health.ts`, `src/core/retention.ts`,
`src/preview-timer.ts`.
