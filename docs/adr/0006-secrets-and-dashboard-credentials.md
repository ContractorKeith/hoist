# Secrets and dashboard credentials

Config values are encrypted with one generated key file, and dashboard credentials live in
their own tables outside the core `Store` interface. Chosen so `src/core` never sees session
material and so one key file is the whole secret to back up (AGENTS.md covers key handling).

What follows from it:

- The key file is published by linking a complete temp file, so a concurrent first run never
  replaces the winner's key. Safety checks compare a fingerprint instead of re-importing or
  chmodding the cached key.
- Before any new ciphertext is written, current and historical config values must decrypt with
  the key on disk.
- Setting the dashboard password changes the hash and version and revokes every session in one
  immediate transaction.
- Login counts the attempt before awaiting Argon2, so concurrent requests share the
  five-attempt budget. After verification, both the hash and the version must still be the
  snapshot that was verified, and the session insert is serialized against password
  replacement.
- Loading the login page reuses an existing login token, so a form open in another tab stays
  valid when an asset redirect or a second tab loads the page again.

Where: `src/adapters/keyfile.ts`, `src/core/secrets.ts`, `src/store/dashboard.ts`,
`src/cli/dashboard.ts`, `src/web/login.ts`.
