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
- Only the expected absence is ignored: `DockerError` 404 for images, `ReleaseGoneError` for a vanished
  release row. Other image-cleanup failures are logged to stderr and the loop continues; any other
  `failRelease` error surfaces.
- A preview sweep failure never skips supervised-child cleanup on shutdown.

Where: `src/core/build.ts`, `src/core/health.ts`, `src/core/retention.ts`,
`src/preview-timer.ts`.
