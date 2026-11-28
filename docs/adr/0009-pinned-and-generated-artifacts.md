# Pinned inputs and generated artifacts

Anything the binary embeds or downloads is pinned in the repo, and anything derived from it is
generated, never hand-edited. Chosen so a release is reproducible from one commit and CI can
detect drift with `bun run pins --check`.

What follows from it:

- Caddy pins are the official Linux release archives and the `caddy` binaries extracted from
  them, taken from the GitHub release page for that version.
- The verb list in `src/cli/index.ts` is the public CLI contract; client help and the README
  reference are generated from it.
- Migrations are embedded SQL that travels with the compiled executable. Append new
  migrations; never edit an applied one.
- `bun run build` always compiles with an explicit Bun target, because a distro Bun (Arch)
  links system ICU and the result would not run elsewhere.

Where: `src/adapters/caddy-binary.ts`, `scripts/pins.ts`, `src/cli/index.ts`,
`src/store/migrations.ts`.
