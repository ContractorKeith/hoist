# One routing namespace

App hosts, preview hosts and the dashboard host share a single namespace. CLI reservations and
`serve` resolve a host through the same function, and preview creation checks that namespace
before reserving any app or preview host. A dashboard host is never an app upstream, even for
legacy rows or after a domain change. Chosen because two code paths that each decide who owns
a host will eventually disagree, and the loser would be the dashboard or a production app.

Where: `src/core/caddy-config.ts`, `src/core/previews.ts`.
