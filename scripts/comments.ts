import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

export type Comment = { file: string; line: number; text: string };
export type Counts = Record<string, number>;

const BASELINE = "scripts/comment-baseline.json";
const VENDORED = new Set(["src/web/static/htmx.min.js"]);
const DIRECTIVES =
  /^(#!|\/\/\/ <reference|\/\/ biome-ignore|\/\* biome-ignore|\/\/ @ts-|# shellcheck |# (BEGIN|END) [A-Z ]+)/;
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
]);

export function kindOf(file: string): "js" | "css" | "hash" | null {
  if (/\.(ts|tsx|js|mjs|cjs)$/.test(file)) return "js";
  if (file.endsWith(".css")) return "css";
  if (
    /\.(sh|ya?ml|service)$/.test(file) ||
    basename(file) === "Dockerfile" ||
    file === "install.sh"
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
      : kind === "css"
        ? [...src.matchAll(/\/\*[\s\S]*?\*\//g)].map((m) => ({
            start: m.index,
            text: m[0],
          }))
        : hashComments(src);
  return found
    .map(({ start, text }) => ({
      file,
      line: src.slice(0, start).split("\n").length,
      text,
    }))
    .filter((c) => !DIRECTIVES.test(c.text.trim()));
}

function hashComments(src: string): { start: number; text: string }[] {
  const out: { start: number; text: string }[] = [];
  let offset = 0;
  for (const row of src.split("\n")) {
    const trimmed = row.trimStart();
    if (trimmed.startsWith("#"))
      out.push({ start: offset + row.length - trimmed.length, text: trimmed });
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
          : src.indexOf("*/", i + 2) + 2 || src.length;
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
      prev = "a";
      continue;
    }
    if (c === "}" && templates.at(-1) === 0) {
      templates.pop();
      i = templateBody(i + 1);
      prev = "a";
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
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (/[\w$]/.test(c)) {
      let j = i;
      while (/[\w$]/.test(src[j] ?? "")) j++;
      word = src.slice(i, j);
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
  ]);
  return result.stdout.toString().split("\n").filter(Boolean);
}

if (import.meta.main) {
  const comments = trackedFiles()
    .filter((file) => kindOf(file))
    .flatMap((file) => {
      try {
        return findComments(file, readFileSync(file, "utf8"));
      } catch {
        return [];
      }
    });
  const counts: Counts = {};
  for (const c of comments) counts[c.file] = (counts[c.file] ?? 0) + 1;
  const baseline: Counts = JSON.parse(readFileSync(BASELINE, "utf8"));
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
