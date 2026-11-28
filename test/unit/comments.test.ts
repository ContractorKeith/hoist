import { expect, test } from "bun:test";
import { compare, findComments } from "../../scripts/comments";

test("finds real comments and skips strings, regexes, templates and directives", () => {
  const src = [
    "const url = 'http://x';",
    "const re = /\\/\\/not/g;",
    `const t = \`a $\{'b' /* inner */} // no\`;`,
    "// biome-ignore lint: reason",
    "  // real comment",
    "const n = 1; /* trailing */",
  ].join("\n");
  expect(findComments("src/a.ts", src).map((c) => [c.line, c.text])).toEqual([
    [3, "/* inner */"],
    [5, "// real comment"],
    [6, "/* trailing */"],
  ]);
  expect(
    findComments(
      "install.sh",
      "#!/bin/sh\n# BEGIN HOIST PINS\n# shellcheck disable=SC1\n  # why\n",
    ).map((c) => c.text),
  ).toEqual(["# why"]);
});

test("ratchet fails on growth and asks for a lower baseline on shrink", () => {
  expect(compare({ "a.ts": 2, "b.ts": 1 }, { "a.ts": 2 })).toEqual({
    grew: ["b.ts: 1 comments, baseline 0"],
    shrank: [],
  });
  expect(compare({}, { "a.ts": 1 }).shrank).toEqual([
    "a.ts: 0 comments, baseline 1",
  ]);
});
