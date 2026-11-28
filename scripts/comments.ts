import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

export type Comment = { file: string; line: number; text: string };
export type Counts = Record<string, number>;

const BASELINE = "scripts/comment-baseline.json";
const VENDORED = new Set(["src/web/static/htmx.min.js"]);
const DIRECTIVES =
  /^(\/\/\/ <reference |\/\/ biome-ignore|\/\* biome-ignore|\/\/\s*@ts-(expect-error|ignore|check|nocheck)\b|# shellcheck (disable|enable|source|shell)=\S+$|# (BEGIN|END) [A-Z][A-Z0-9_-]*( [A-Z][A-Z0-9_-]*)?( \([^)]*\))?$|<!-- (BEGIN|END) [A-Z][A-Z0-9_-]* -->$)/;
const REGEX_AFTER = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_KEYWORDS = new Set([
  "return",
  "typeof",
  "case",
  "in",
  "of",
  "void",
  "throw",
  "await",
  "yield",
  "delete",
  "new",
  "else",
  "do",
]);

export function kindOf(file: string): "js" | "css" | "html" | "hash" | null {
  const name = basename(file);
  if (/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(name)) return "js";
  if (name.endsWith(".css")) return "css";
  if (/\.html?$/.test(name)) return "html";
  if (
    /\.(sh|bash|ya?ml|service|dockerfile)$/i.test(name) ||
    /^Dockerfile(\..+)?$/.test(name)
  )
    return "hash";
  return null;
}

export function findComments(file: string, src: string): Comment[] {
  const kind = kindOf(file);
  if (!kind || VENDORED.has(file)) return [];
  const found =
    kind === "js"
      ? jsComments(src)
      : kind === "hash"
        ? hashComments(src)
        : delimited(
            src,
            kind === "css" ? /\/\*[\s\S]*?(\*\/|$)/g : /<!--[\s\S]*?(-->|$)/g,
          );
  let line = 1;
  let scanned = 0;
  return found
    .map(({ start, text }) => {
      for (; scanned < start; scanned++) if (src[scanned] === "\n") line++;
      return { file, line, text };
    })
    .filter(
      (c) =>
        !DIRECTIVES.test(c.text.trim()) &&
        !(c.line === 1 && c.text.startsWith("#!")),
    );
}

function delimited(src: string, pattern: RegExp) {
  return [...src.matchAll(pattern)].map((m) => ({
    start: m.index,
    text: m[0],
  }));
}

function hashComments(src: string): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  let offset = 0;
  for (const row of src.split("\n")) {
    let quote = "";
    for (let i = 0; i < row.length; i++) {
      const c = row[i];
      if (quote) {
        if (c === "\\" && quote === '"') i++;
        else if (c === quote) quote = "";
      } else if (c === "\\") i++;
      else if (c === "'" || c === '"') quote = c;
      else if (c === "#" && (i === 0 || /\s/.test(row[i - 1] as string))) {
        out.push({ start: offset + i, text: row.slice(i) });
        break;
      }
    }
    offset += row.length + 1;
  }
  return out;
}

function jsComments(src: string): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  const templates: number[] = [];
  let i = 0;
  let prev = "";
  let word = "";
  const templateBody = (p: number): number => {
    while (p < src.length) {
      if (src[p] === "\\") p += 2;
      else if (src[p] === "`") return p + 1;
      else if (src[p] === "$" && src[p + 1] === "{") {
        templates.push(0);
        return p + 2;
      } else p++;
    }
    return p;
  };
  while (i < src.length) {
    const c = src[i] as string;
    const next = src[i + 1];
    if (c === "/" && (next === "/" || next === "*")) {
      const end =
        next === "/"
          ? src.indexOf("\n", i) < 0
            ? src.length
            : src.indexOf("\n", i)
          : src.indexOf("*/", i + 2) < 0
            ? src.length
            : src.indexOf("*/", i + 2) + 2;
      out.push({ start: i, text: src.slice(i, end) });
      i = end;
      continue;
    }
    if (c === "'" || c === '"') {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
      i++;
      prev = "a";
      word = "";
      continue;
    }
    if (c === "`") {
      i = templateBody(i + 1);
      prev = src[i - 1] === "{" ? "{" : "a";
      word = "";
      continue;
    }
    if (c === "}" && templates.at(-1) === 0) {
      templates.pop();
      i = templateBody(i + 1);
      prev = src[i - 1] === "{" ? "{" : "a";
      word = "";
      continue;
    }
    if (templates.length && (c === "{" || c === "}"))
      templates[templates.length - 1] =
        (templates.at(-1) as number) + (c === "{" ? 1 : -1);
    if (
      c === "/" &&
      (prev === "" || REGEX_AFTER.has(prev) || REGEX_KEYWORDS.has(word))
    ) {
      i++;
      let inClass = false;
      while (i < src.length && src[i] !== "\n") {
        if (src[i] === "\\") i++;
        else if (src[i] === "[") inClass = true;
        else if (src[i] === "]") inClass = false;
        else if (src[i] === "/" && !inClass) break;
        i++;
      }
      i++;
      while (/[a-z]/.test(src[i] ?? "")) i++;
      prev = "a";
      word = "";
      continue;
    }
    if ((c === "+" || c === "-") && next === c) {
      i += 2;
      prev = "a";
      word = "";
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[\w$]/.test(c)) {
      let j = i;
      while (/[\w$]/.test(src[j] ?? "")) j++;
      word = prev === "." ? "" : src.slice(i, j);
      prev = "a";
      i = j;
      continue;
    }
    prev = c;
    word = "";
    i++;
  }
  return out;
}

export function compare(counts: Counts, baseline: Counts) {
  const files = new Set([...Object.keys(counts), ...Object.keys(baseline)]);
  const grew: string[] = [];
  const shrank: string[] = [];
  for (const file of [...files].sort()) {
    const now = counts[file] ?? 0;
    const allowed = baseline[file] ?? 0;
    if (now > allowed)
      grew.push(`${file}: ${now} comments, baseline ${allowed}`);
    if (now < allowed)
      shrank.push(`${file}: ${now} comments, baseline ${allowed}`);
  }
  return { grew, shrank };
}

function trackedFiles(): string[] {
  const result = Bun.spawnSync([
    "git",
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  return result.stdout.toString().split("\0").filter(Boolean);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function loadBaseline(): Counts {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(BASELINE, "utf8"));
  } catch (error) {
    fail(`Cannot read ${BASELINE}: ${(error as Error).message}`);
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed) ||
    !Object.values(parsed).every((n) => Number.isInteger(n) && n > 0)
  )
    fail(`${BASELINE} must map file paths to positive comment counts.`);
  return parsed as Counts;
}

function readSource(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EISDIR") return null;
    fail(`Cannot read ${file}: ${(error as Error).message}`);
  }
}

if (import.meta.main) {
  const root = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"])
    .stdout.toString()
    .trim();
  if (!root) fail("Run the comment ratchet inside the hoist git checkout.");
  process.chdir(root);
  const comments = trackedFiles()
    .filter((file) => kindOf(file))
    .flatMap((file) => {
      const src = readSource(file);
      return src === null ? [] : findComments(file, src);
    });
  const counts: Counts = {};
  for (const c of comments) counts[c.file] = (counts[c.file] ?? 0) + 1;
  const baseline = loadBaseline();
  const { grew, shrank } = compare(counts, baseline);
  if (grew.length) {
    console.error("Code comments are banned; record decisions in docs/adr.");
    for (const c of comments.filter((c) =>
      grew.some((g) => g.startsWith(`${c.file}:`)),
    ))
      console.error(`  ${c.file}:${c.line}  ${c.text.split("\n")[0]}`);
    console.error(grew.map((g) => `  ${g}`).join("\n"));
    process.exit(1);
  }
  if (process.argv.includes("--update")) {
    const sorted = Object.fromEntries(
      Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)),
    );
    writeFileSync(BASELINE, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`Baseline: ${comments.length} comments allowed.`);
  } else if (shrank.length) {
    console.error(
      `Comments were removed; lower the baseline with \`bun run comments --update\`:\n${shrank.map((s) => `  ${s}`).join("\n")}`,
    );
    process.exit(1);
  } else console.log(`Comment ratchet: ${comments.length} allowed, none new.`);
}
