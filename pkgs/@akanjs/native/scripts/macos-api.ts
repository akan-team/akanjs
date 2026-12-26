// The macOS shell runs from MACOS_MIN up, so what a later macOS added must never be reached on an earlier one: the
// Android API level check (packages/cli/src/lib/apilevel.ts) for native/desktop. rustc knows no availability, so
//
//   bun scripts/macos-api.ts      on a Mac with the newest Xcode
//
// reads the SDK's headers through clang, writes every name later than MACOS_MIN to macos-newer-api.json and checks the
// shell, tao and wry. test/macos-api.test.ts checks the shell against that list on any OS, and asks for a new list when
// MACOS_MIN, a linked framework or the version of tao or wry changed.
//
// - A selector (msg_send!, sel!, an objc2 method) is allowed where the file asks respondsToSelector for it, and so is a
//   private one (`_name`), which no header dates.
// - A selector the shell adds to a class (`class_addMethod`, js_panels.rs `add`) is one the system sends, never the
//   shell, so it needs no asking.
// - A class is allowed as AnyClass::get(c"Name"), which answers None where there is none.
// - A C function or constant is never allowed: a missing one keeps the whole shell from loading.
// Not seen: an enum's value, a KVC key, a name built from text, and what a call newly does under an old name.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { compareVersions } from "../packages/cli/src/lib/toolchains.ts";
import { MACOS_MIN } from "../packages/cli/src/platforms/macos.ts";

const SHELL = join(import.meta.dir, "..", "native", "desktop");
export const LIST = join(import.meta.dir, "macos-newer-api.json");
/** tao and wry bind these through objc2, with no #[link] of their own in the source. */
const BOUND = ["AppKit", "Foundation", "WebKit"];
const CRATES = { tao: "src/platform_impl/macos", wry: "src/wkwebview" };

type Kind = "selectors" | "classes" | "symbols";
export type NewerNames = Record<Kind, Record<string, string>>;
export interface NewerApi extends NewerNames {
  macos: string;
  sdk: string;
  crates: Record<string, string>;
  frameworks: string[];
}

export interface RustFile {
  name: string;
  text: string;
}

const unique = (names: Iterable<string>) => [...new Set(names)].sort((a, b) => (a < b ? -1 : 1));

/** The macOS part of the shell: win/ and linux/ hold the other systems'. */
export const shellFiles = (): RustFile[] => rustFiles(join(SHELL, "src"), false);

function rustFiles(dir: string, deep = true): RustFile[] {
  return (readdirSync(dir, { recursive: deep }) as string[])
    .filter((name) => name.endsWith(".rs") && !name.startsWith("ios"))
    .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }));
}

export const linkedFrameworks = (files: RustFile[]) =>
  unique(
    files.flatMap(({ text }) =>
      [...text.matchAll(/#\[link\(name = "(\w+)", kind = "framework"/g)].map(([, name = ""]) => name),
    ),
  );

/** The versions Cargo.lock pins of the crates whose own calls the list was checked against. */
export function pinnedCrates(lock = readFileSync(join(SHELL, "Cargo.lock"), "utf8")): Record<string, string> {
  const pinned = Object.keys(CRATES).map((name) => {
    const version = new RegExp(`^name = "${name}"\\nversion = "([^"]+)"`, "m").exec(lock)?.[1];
    if (!version) throw new Error(`Cargo.lock pins no ${name}`);
    return [name, version] as const;
  });
  return Object.fromEntries(pinned);
}

/** The text between an opening bracket at `open` and the one that closes it. */
function bracketed(text: string, open: number): string {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if ("([{".includes(text.charAt(at))) depth++;
    if (")]}".includes(text.charAt(at)) && --depth === 0) return text.slice(open + 1, at);
  }
  return text.slice(open + 1);
}

function topLevel(text: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const char of text) {
    if ("([{".includes(char)) depth++;
    if (")]}".includes(char)) depth--;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** `msg_send![view, setFrame: rect, display: true]` → "setFrame:display:"; `[view, window]` → "window". */
function sentSelectors(code: string): string[] {
  return [...code.matchAll(/\bmsg_send(?:_id)?!\s*[[(]/g)].map((send) => {
    const [, ...parts] = topLevel(bracketed(code, send.index + send[0].length - 1));
    const keywords = parts.map((part) => /^(\w+)\s*:(?!:)/.exec(part)?.[1]);
    return keywords[0] ? keywords.map((word) => `${word}:`).join("") : (parts[0] ?? "");
  });
}

/** objc2's name of a method: "setFrame:display:" → setFrame_display. */
const objc2Name = (selector: string) => selector.replace(/:$/, "").replaceAll(":", "_");

const withoutStrings = (code: string) => code.replace(/c?"(?:[^"\\]|\\.)*"/g, '""');

/** The selectors a file names and never asks `respondsToSelector` for; `methods` are the objc2 names to look for. */
function unasked(code: string, methods = new Map<string, string>()): string[] {
  const sending = code.replace(/\b(?:class_addMethod|add)\(\s*[^,()]+,\s*sel!\([^)]*\)/g, "");
  const chosen = [...sending.matchAll(/\bsel!\(([^)]*)\)/g)].map(([, selector = ""]) => selector);
  const bound = new Map(
    [...code.matchAll(/let (\w+) = (?:objc2::)?sel!\(([^)]*)\)/g)].map(([, name = "", selector]) => [name, selector]),
  );
  const asks = code.matchAll(/respondsToSelector\s*[(:]\s*(?:&\w+,\s*)?(?:(?:objc2::)?sel!\(([^)]*)\)|(\w+))/g);
  const asked = new Set([...asks].map(([, selector, name = ""]) => selector ?? bound.get(name)));
  //? A one-word name (`uuid`, `origin`) is Rust's as often as objc2's: such a method is seen only in msg_send! and sel!.
  const typed = [...withoutStrings(code).matchAll(/(?:\.|::)(\w+)\s*\(/g)].flatMap(([, method = ""]) =>
    /[A-Z_]/.test(method) ? (methods.get(method) ?? []) : [],
  );
  return unique([...sentSelectors(code), ...chosen, ...typed]).filter((selector) => !asked.has(selector));
}

const codeOf = ({ text }: RustFile) => text.replace(/(^|[^:"])\/\/.*$/gm, "$1");

/** What `files` use of `newer` without the guard its kind asks for, one line each. */
export function apiProblems(files: RustFile[], newer: NewerNames): string[] {
  const methods = new Map(Object.keys(newer.selectors).map((selector) => [objc2Name(selector), selector]));
  return files.flatMap((file) => {
    const code = codeOf(file);
    const words = new Set(withoutStrings(code).match(/\b[A-Za-z_]\w+\b/g));
    const later = (kind: Kind, what: string, fix: string) =>
      Object.entries(newer[kind])
        .filter(([word]) => words.has(word))
        .map(([word, since]) => `${file.name}: ${what} ${word} came with macOS ${since}: ${fix}`);
    return [
      ...unasked(code, methods)
        .filter((selector) => newer.selectors[selector])
        .map(
          (selector) =>
            `${file.name}: ${selector} came with macOS ${newer.selectors[selector]}: ask respondsToSelector for it first`,
        ),
      ...later("classes", "class", "look it up with AnyClass::get, and answer UNSUPPORTED without it"),
      ...later("symbols", "function or constant", "a missing one keeps the shell from loading, so find it with dlsym"),
    ];
  });
}

/** Private selectors sent unasked: no header dates one, and any macOS may be without it. */
export const privateProblems = (files: RustFile[]): string[] =>
  files.flatMap((file) =>
    unasked(codeOf(file))
      .filter((selector) => selector.startsWith("_"))
      .map((selector) => `${file.name}: ${selector} is private: ask respondsToSelector for it first`),
  );

const DECLARATION = /^([ |`-]*)(\w+Decl) 0x\w+ (.*)$/;
const AVAILABILITY = /^([ |`-]*)AvailabilityAttr .* macos (\d+(?:\.\d+)*) /;
const NAMED: Record<string, { kind: Kind; name: RegExp }> = {
  ObjCMethodDecl: { kind: "selectors", name: / [-+] (\S+) '/ },
  ObjCInterfaceDecl: { kind: "classes", name: / (\w+)$/ },
  FunctionDecl: { kind: "symbols", name: / (\w+) '/ },
  VarDecl: { kind: "symbols", name: / (\w+) '/ },
};

interface Declaration {
  depth: number;
  since: string;
  kind?: Kind;
  name?: string;
}

/** Names whose every declaration in clang's syntax tree is later than `min`, with the first macOS that has one. */
export async function newerNames(lines: AsyncIterable<string>, min: string): Promise<NewerNames> {
  const first: NewerNames = { selectors: {}, classes: {}, symbols: {} };
  const open: Declaration[] = [];
  const close = (depth: number) => {
    for (let last = open.at(-1); last && last.depth >= depth; last = open.at(-1)) {
      open.pop();
      const { kind, name, since } = last;
      if (!kind || !name) continue;
      const known = Object.hasOwn(first[kind], name) ? first[kind][name] : undefined;
      if (known === undefined || compareVersions(since, known) < 0) first[kind][name] = since;
    }
  };
  for await (const line of lines) {
    const declared = DECLARATION.exec(line);
    if (declared) {
      const [, indent = "", type = "", rest = ""] = declared;
      close(indent.length);
      const named = NAMED[type];
      const name = named?.name.exec(rest)?.[1];
      //? A member is no older than the class or category that declares it.
      open.push({
        depth: indent.length,
        since: open.at(-1)?.since ?? "0",
        ...(named && name ? { kind: named.kind, name } : {}),
      });
      continue;
    }
    const dated = AVAILABILITY.exec(line);
    if (!dated) continue;
    const [, indent = "", since = ""] = dated;
    close(indent.length);
    const owner = open.at(-1);
    if (owner?.depth === indent.length - 2 && compareVersions(since, owner.since) > 0) owner.since = since;
  }
  close(0);
  const later = (kind: Kind) =>
    Object.fromEntries(
      Object.entries(first[kind])
        .filter(([, since]) => compareVersions(since, min) > 0)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return { selectors: later("selectors"), classes: later("classes"), symbols: later("symbols") };
}

async function* linesOf(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let pending = "";
  for await (const chunk of stream) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
    pending = lines.pop() ?? "";
    yield* lines;
  }
  if (pending) yield pending;
}

const xcrun = (args: string[]) =>
  Bun.spawnSync(["xcrun", "--sdk", "macosx", ...args])
    .stdout.toString()
    .trim();

async function sdkNewerNames(frameworks: string[], sdk: string, min: string): Promise<NewerNames> {
  const headers = frameworks.map((name) => `#import <${name}/${name}.h>\n`).join("");
  const clang = Bun.spawn(
    [
      ...["xcrun", "clang", "-x", "objective-c", "-fsyntax-only", "-fblocks", "-target", `arm64-apple-macos${sdk}`],
      ...["-isysroot", xcrun(["--show-sdk-path"]), "-Xclang", "-ast-dump", "-fno-color-diagnostics", "-"],
    ],
    { stdin: new Blob([headers]), stdout: "pipe", stderr: "pipe" },
  );
  const [names, errors, code] = await Promise.all([
    newerNames(linesOf(clang.stdout), min),
    new Response(clang.stderr).text(),
    clang.exited,
  ]);
  if (code !== 0) throw new Error(`clang could not read the SDK's headers:\n${errors}`);
  return names;
}

/** tao's and wry's own macOS sources, from cargo's registry. */
function crateFiles(crates: Record<string, string>): RustFile[] {
  const registry = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "registry", "src");
  return Object.entries(CRATES).flatMap(([crate, folder]) => {
    const id = `${crate}-${crates[crate]}`;
    const dir = readdirSync(registry)
      .map((index) => join(registry, index, id, folder))
      .find((path) => existsSync(path));
    if (!dir) throw new Error(`cargo has no source of ${id}: run cargo fetch in native/desktop`);
    return rustFiles(dir).map((file) => ({ ...file, name: `${id}/${file.name}` }));
  });
}

if (import.meta.main) {
  if (process.platform !== "darwin") throw new Error("the SDK's headers are on a Mac");
  const min = process.argv[2] ?? MACOS_MIN;
  const crates = pinnedCrates();
  const [shell, bindings] = [shellFiles(), crateFiles(crates)];
  const frameworks = unique([...BOUND, ...linkedFrameworks([...shell, ...bindings])]);
  const sdk = xcrun(["--show-sdk-version"]);
  const names = await sdkNewerNames(frameworks, sdk, min);
  const counts = `${Object.keys(names.selectors).length} selectors, ${Object.keys(names.classes).length} classes and ${Object.keys(names.symbols).length} functions and constants`;
  console.info(`macOS SDK ${sdk}: ${counts} are later than macOS ${min}`);
  if (min === MACOS_MIN)
    writeFileSync(
      LIST,
      `${JSON.stringify({ macos: min, sdk, crates, frameworks, ...names } satisfies NewerApi, null, 2)}\n`,
    );
  const problems = [...apiProblems([...shell, ...bindings], names), ...privateProblems(shell)];
  for (const problem of problems) console.error(problem);
  if (problems.length) process.exit(1);
  console.info("the shell, tao and wry call none of them");
}
