---
name: delete-comment
description: "Sweep hoist for code comments, classify each one, delete it, move decisions into ADRs and file issues for hacks the comment excused, then lower the comment ratchet. Use for /delete-comment, 'purge comments', 'the comment lint failed', or before a release."
---

# delete-comment — hoist

hoist carries no code comments. `bun run lint` runs `scripts/comments.ts`, a ratchet over
`scripts/comment-baseline.json`: a file may not gain comments, and a removed comment must lower
the baseline. Directives are exempt: `biome-ignore`, `@ts-expect-error`/`ignore`/`check`, `/// <reference`, a line-1 `#!`,
`# shellcheck`, and `# BEGIN/END X` / `<!-- BEGIN/END X -->` generated-block markers.

## 1. Inventory

```bash
git switch -c chore/comment-sweep-$(date +%Y%m%d)
echo '{}' > /tmp/empty-baseline.json
cp scripts/comment-baseline.json /tmp/baseline.json
cp /tmp/empty-baseline.json scripts/comment-baseline.json
bun scripts/comments.ts 2>&1 | grep -E '^  [^ ]+:[0-9]+  '   # every comment, file:line text
cp /tmp/baseline.json scripts/comment-baseline.json
```

Read each comment with ten lines of context before judging it.

## 2. Classify

| Class | Test | Action |
|---|---|---|
| Tautology | The code, a name or the test title already says it | Delete |
| Stale | Names a milestone, TODO, file or behaviour that no longer matches the code | Delete |
| Excuse | Explains why the code is odd instead of making it not odd: string-matching errors, bypassing an adapter, catch-all `catch {}`, a footgun the caller must remember, a `process.exit` escape hatch, a fake kept for an old test | Delete and file an issue |
| Decision record | A non-obvious constraint or trade-off a future change could break | Move into an ADR, then delete |

When unsure between Tautology and Decision record, ask: would someone deleting this line
plausibly reintroduce a bug? Yes means Decision record.

Some comments are functional, not prose (a banner a workflow rewrites with `sed`, a marker a
script searches for). Leave them; they stay in the baseline. Check with
`git grep -n '<distinctive text>'` before deleting anything in `install.sh` or workflows.

## 3. Act

- **ADR**: append to the closest existing ADR in `docs/adr/` (0003 adapters/deadlines, 0004
  leases, 0005 cleanup, 0006 secrets/dashboard auth, 0007 untrusted input, 0008 routing, 0009
  pins/generated, 0010 e2e harness) or add the next number. Match the house style: title, one
  paragraph stating the decision and why, "What follows from it" bullets, a "Where:" line of
  files (no line numbers). State the rule, not the comment.
- **Issue**: one per hack, not per comment. Title says what is wrong; body gives file:line on
  `main`, the deleted comment verbatim, the fix, and a done-when. Label `tech-debt`:
  `gh issue create --label tech-debt --title ... --body ...`.
- **Delete** whole comment lines. Empty `catch {}` blocks left behind are expected; the
  Excuse issue covers them.

## 4. Verify and ratchet

```bash
bunx biome check --write .
bun run comments --update     # refuses if any file grew
bun run typecheck && bun run lint && bun test
```

Commit as `chore: delete code comments` with ADRs and the lowered baseline in the same commit;
PR body lists counts per class, the ADRs touched and the issues filed.
