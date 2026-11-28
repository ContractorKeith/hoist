import { expect, spyOn, test } from "bun:test";
import { run } from "../../src/cli/index";

for (const verb of [
  "--help",
  "bogus",
  "serve",
  "ssh-dispatch",
  "git-hook",
  "--help extra",
  "version extra",
]) {
  test(`SSH ${verb} prints the complete public usage table`, async () => {
    const previous = process.env.SSH_ORIGINAL_COMMAND;
    const output = spyOn(
      console,
      verb === "--help" ? "log" : "error",
    ).mockImplementation(() => {});
    try {
      process.env.SSH_ORIGINAL_COMMAND = `hoist ${verb}`;
      expect(await run(["ssh-dispatch"])).toBe(verb === "--help" ? 0 : 1);
      const message = String(output.mock.calls[0]?.[0]);
      expect(message).toContain("config:set");
      expect(message).toContain("doctor");
      expect(message).not.toMatch(/\bserve\b|\bssh-dispatch\b|\bgit-hook\b/);
    } finally {
      output.mockRestore();
      if (previous === undefined) delete process.env.SSH_ORIGINAL_COMMAND;
      else process.env.SSH_ORIGINAL_COMMAND = previous;
    }
  });
}

test("SSH doctor reaches doctor instead of the dispatch usage table", async () => {
  const previous = process.env.SSH_ORIGINAL_COMMAND;
  const output = spyOn(console, "error").mockImplementation(() => {});
  try {
    process.env.SSH_ORIGINAL_COMMAND = "hoist doctor --bogus";
    expect(await run(["ssh-dispatch"])).toBe(1);
    expect(String(output.mock.calls[0]?.[0])).toBe(
      "Usage: hoist doctor [--json]",
    );
  } finally {
    output.mockRestore();
    if (previous === undefined) delete process.env.SSH_ORIGINAL_COMMAND;
    else process.env.SSH_ORIGINAL_COMMAND = previous;
  }
});

test("every public verb has a handler and every handler is a public verb", async () => {
  const { commandNames, publicVerbs } = await import("../../src/cli/index");
  const verbs = publicVerbs.map((verb) => verb.split(" ")[0] ?? "");
  expect([...commandNames, "doctor", "version"].sort()).toEqual(verbs.sort());
});
