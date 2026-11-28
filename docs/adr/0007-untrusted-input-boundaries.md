# Untrusted input stops at the boundary

Pushed refs, SSH command lines, HTTP bodies and paths under `HOIST_DIR` are untrusted. Each is
parsed or bounded where it enters, before Docker, Caddy, Git, a shell or the filesystem sees it.
Chosen because hoist runs as a forced SSH command and a public dashboard; the boundary is the
only place a check is cheap and complete.

What follows from it:

- SSH dispatch tokenizes quoting only; shell expansion, operators and escapes never run. One
  optional leading slash is accepted as the `ssh://` URL spelling, never as an arbitrary path.
  Because OpenSSH joins remote argv with spaces, the npm client quotes each argument for that
  tokenizer.
- Only the data root may be a symlink. Descendants are inspected before modes change, and log
  paths refuse symlinks without creating a missing file.
- Git sideband truncates at NUL, so the copy streamed to the pusher is escaped while the
  durable log keeps the original bytes.
- The dashboard reads at most the body limit before any form parser runs, chunked requests
  included. The handler owns that bounded read so even an early 413 carries security headers.
- The installer accepts ASCII DNS names only.

Where: `src/git/dispatch.ts`, `cli/bin/hoist.js`, `src/data.ts`, `src/core/logs.ts`,
`src/core/build-logs.ts`, `src/web/body.ts`, `src/web/server.ts`, `install.sh`.
