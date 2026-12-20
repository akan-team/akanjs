import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { FmtDocument } from "./fmtDocument";

const fmtTable = '[fmt]\nflavor = "oxfmt"\nprintWidth = 120\nignorePatterns = ["src/skipped.ts"]\n';
const bun = process.execPath;
const roots: string[] = [];
const workspaceOf = async (files: Record<string, string> = { "bunfig.toml": fmtTable }) => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-vscode-fmt-"));
  roots.push(root);
  for (const [relative, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await writeFile(path.join(root, relative), text);
  }
  return root;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("FmtDocument", () => {
  test("acts only where bunfig.toml holds a [fmt] table", async () => {
    expect(FmtDocument.isConfigured(await workspaceOf())).toBe(true);
    expect(
      FmtDocument.isConfigured(await workspaceOf({ "bunfig.toml": "  [fmt] # formatter\nprintWidth = 120\n" })),
    ).toBe(true);
    expect(FmtDocument.isConfigured(await workspaceOf({ "bunfig.toml": '[install]\nlinker = "isolated"\n' }))).toBe(
      false,
    );
    expect(FmtDocument.isConfigured(await workspaceOf({ "bunfig.toml": "# [fmt]\n[fmt.extra]\n" }))).toBe(false);
    expect(FmtDocument.isConfigured(await workspaceOf({}))).toBe(false);

    const bare = await workspaceOf({ "package.json": "{}" });
    expect(
      await FmtDocument.run({ bun, root: bare, fileName: path.join(bare, "a.ts"), text: "const   a = 1\n" }),
    ).toBeNull();
  });

  test("names .gitignore only when the workspace has one", async () => {
    const plain = await workspaceOf();
    expect(FmtDocument.argsOf(plain, "src/a.ts")).toEqual(["fmt", "--no-script", "--stdin-filepath=src/a.ts"]);
    const ignoring = await workspaceOf({ "bunfig.toml": fmtTable, ".gitignore": "dist/\n" });
    expect(FmtDocument.argsOf(ignoring, "src/a.ts")).toEqual([
      "fmt",
      "--no-script",
      "--stdin-filepath=src/a.ts",
      "--ignore-path=.gitignore",
    ]);
  });

  test("formats TypeScript and JSON through bun fmt, non-ASCII text included, and not through a fmt script", async () => {
    const root = await workspaceOf({
      "bunfig.toml": fmtTable,
      "package.json": JSON.stringify({ scripts: { fmt: "echo a-script-ran" } }),
    });
    expect(
      await FmtDocument.run({
        bun,
        root,
        fileName: path.join(root, "src", "a.ts"),
        text: 'const   greeting = {text:"안녕하세요 🙂"}\n',
      }),
    ).toEqual({ kind: "formatted", text: 'const greeting = { text: "안녕하세요 🙂" };\n' });
    expect(
      await FmtDocument.run({ bun, root, fileName: path.join(root, "data.json"), text: '{"a":1,\n"b":[1,2]}\n' }),
    ).toEqual({ kind: "formatted", text: '{ "a": 1, "b": [1, 2] }\n' });
  });

  test("gives no edit for formatted text, a file the table skips and a file .gitignore lists", async () => {
    const root = await workspaceOf({ "bunfig.toml": fmtTable, ".gitignore": "dist/\n" });
    const unformatted = "const   a = {b:1}\n";
    const run = (relative: string, text: string) =>
      FmtDocument.run({ bun, root, fileName: path.join(root, relative), text });
    expect(await run("src/a.ts", "const a = { b: 1 };\n")).toEqual({ kind: "unchanged" });
    expect(await run("src/skipped.ts", unformatted)).toEqual({ kind: "unchanged" });
    expect(await run("dist/a.ts", unformatted)).toEqual({ kind: "unchanged" });
    expect(await run("src/b.ts", unformatted)).toEqual({ kind: "formatted", text: "const a = { b: 1 };\n" });
  });

  test("reports a syntax error by message and position, never by the source line bun quotes", async () => {
    const root = await workspaceOf();
    const outcome = await FmtDocument.run({
      bun,
      root,
      fileName: path.join(root, "src", "a.ts"),
      text: 'const token = "s3cr3t-value" +;\n',
    });
    expect(outcome).toEqual({ kind: "failed", message: "Unexpected token", line: 1, column: 31 });
    expect(JSON.stringify(outcome)).not.toContain("s3cr3t");
  });

  test("falls back to the exit code when stderr names no error or names an env file", () => {
    const silent = { stdout: "", stderr: "" };
    expect(FmtDocument.failureOf({ ...silent, code: 2 })).toEqual({
      kind: "failed",
      message: "bun fmt exited with 2.",
    });
    expect(FmtDocument.failureOf({ ...silent, code: null })).toEqual({
      kind: "failed",
      message: "bun fmt did not finish.",
    });
    expect(
      FmtDocument.failureOf({
        ...silent,
        code: 2,
        stderr: "error: apps/shop/env/env.server.ts: sortTailwindcss could not find the order of some classes.\n",
      }),
    ).toEqual({ kind: "failed", message: "bun fmt exited with 2." });
  });

  test("never starts bun for an env file or a file outside the workspace", async () => {
    const root = await workspaceOf();
    const noBun = path.join(root, "no-such-bun");
    const text = 'export const env = {secret:"s3cr3t"}\n';
    for (const relative of ["apps/shop/env/env.server.ts", "apps/shop/env/env.client.debug.ts"]) {
      expect(FmtDocument.accepts(root, path.join(root, relative))).toBe(false);
      expect(await FmtDocument.run({ bun: noBun, root, fileName: path.join(root, relative), text })).toBeNull();
    }
    const outside = path.join(await workspaceOf(), "a.ts");
    expect(await FmtDocument.run({ bun: noBun, root, fileName: outside, text })).toBeNull();
    expect(FmtDocument.accepts(root, path.join(root, "apps/shop/lib/memo/memo.service.ts"))).toBe(true);
  });

  test("rejects when the run is cancelled", async () => {
    const root = await workspaceOf();
    const abort = new AbortController();
    abort.abort();
    const run = FmtDocument.run({
      bun,
      root,
      fileName: path.join(root, "a.ts"),
      text: "const a = 1;\n",
      signal: abort.signal,
    });
    expect(
      await run.then(
        () => "finished",
        () => "stopped",
      ),
    ).toBe("stopped");
  });
});
