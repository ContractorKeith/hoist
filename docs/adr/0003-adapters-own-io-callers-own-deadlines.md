# Adapters own I/O; callers own deadlines

The Docker and Caddy adapters speak HTTP and nothing else. One-shot requests carry a fixed 30 s
timeout. Streams (a build, a followed log) have none: they run until they end, the caller aborts
its `AbortSignal`, or the consumer cancels the stream. Chosen because the right deadline for a
stream differs per caller (a push, a dashboard SSE viewer, `hoist logs -f`) and an adapter
default would be wrong for most of them.

What follows from it:

- Build output must be consumed to finish the build; a stream error fails the build. Docker
  reports build failures inside a successful HTTP response, so the adapter reads the
  newline-delimited records and turns an error record into a stream error. Cutover and build
  failures are written to the release log as plain text.
- The adapter owns the HTTP connection even when the consumer stops reading mid-build, and
  closes it on cancel or abort. SSE viewers abort Docker immediately on cancellation, even
  while the stream is idle; saved-log reads race both reads and writes so a blocked consumer
  cannot prevent cancellation.
- `hoist logs` writes through a Bun `FileSink` that is unreffed when the command's signal
  aborts. A blocked native `Bun.write` to a stalled pipe keeps the process alive after cleanup,
  and neither `process.stdout.destroy()` nor `end()` releases it, so the entry point has no
  forced `process.exit` and sets `process.exitCode` for every code.
- Containers run with `Tty: true`, so the log stream is plain bytes rather than multiplexed
  frames. Followed logs reattach when recovery replaces a container; a new release ends the
  session.
- Each container publishes one loopback-only port. An empty host port asks Docker to allocate
  it atomically instead of hoist picking one.
- Caddy's full config must contain an HTTP server named `hoist` with a `routes` array; the
  adapter edits only that server.
- The installer adds the `hoist` user to whatever group owns `/var/run/docker.sock`, because a
  mounted socket (the container acceptance test, some hosts) can carry a numeric group that is
  not `docker`.

Where: `src/adapters/interfaces.ts`, `src/adapters/docker.ts`, `src/adapters/caddy.ts`,
`src/core/build-logs.ts`, `src/core/logs.ts`, `src/cli/logs.ts`, `src/cli/stdout.ts`, `src/web/sse.ts`, `install.sh`.
