import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { keepSideEffects, stripNonJsdocCommentsFromSource } from "./build";

describe("stripNonJsdocCommentsFromSource", () => {
  test("removes comments and keeps a JSDoc, never text in a string that looks like a comment", () => {
    const source = `// file header
/** Kept. */
export const script = \`
case "$1" in
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$2" ;;
esac
// a line of the script
for d in */"$NAME"/*; do :; done
\`;

const value = 1 /* inline */ + 2; // trailing
const joined = 1/* between */+2;
const object = {
  a: 1,
  // before the closing brace
};
`;

    expect(stripNonJsdocCommentsFromSource(source, "script.ts")).toBe(`/** Kept. */
export const script = \`
case "$1" in
    /*) printf '%s' "$1" ;;
    *) printf '%s' "$2" ;;
esac
// a line of the script
for d in */"$NAME"/*; do :; done
\`;

const value = 1 + 2;
const joined = 1 +2;
const object = {
  a: 1,
};
`);
  });

  test("keeps JSX text that holds a `//` and removes a comment in a JSX expression", () => {
    const source = `export const Link = () => (
  <a href="https://example.com">
    // not a comment
    {/* a comment */}
  </a>
);
`;

    expect(stripNonJsdocCommentsFromSource(source, "Link.tsx")).toBe(`export const Link = () => (
  <a href="https://example.com">
    // not a comment
    {}
  </a>
);
`);
  });
});

describe("keepSideEffects", () => {
  const embed = async (manifest: object) => {
    const dir = await mkdtemp(path.join(tmpdir(), "akan-embedded-"));
    const outDir = path.join(dir, "dist/vendor/embedded");
    const write = async (files: Record<string, string>) =>
      await Promise.all(Object.entries(files).map(([file, text]) => Bun.write(path.join(dir, file), text)));
    await write({
      "package.json": JSON.stringify({ name: "embedded", type: "module", exports: { ".": "./index.ts" }, ...manifest }),
      "dist/package.json": JSON.stringify({ name: "host", type: "module" }),
      "dist/vendor/embedded/index.ts": 'export * from "./small";\nexport * from "./chat";\n',
      "dist/vendor/embedded/small.ts": 'export const small = "small part";\n',
      "dist/vendor/embedded/chat.ts": 'export const chat = "whole chat";\n',
      "dist/page.ts":
        'import { small } from "./vendor/embedded";\nconsole.info(small);\nvoid import("./later").then(console.info);\n',
      "dist/later.ts": 'export { chat } from "./vendor/embedded";\n',
    });
    await keepSideEffects({ dir, outDir });
    return { dir, manifest: Bun.file(path.join(outDir, "package.json")) };
  };
  const firstLoadOf = async (dir: string) => {
    const { outputs, metafile } = await Bun.build({
      entrypoints: [path.join(dir, "dist/page.ts")],
      splitting: true,
      metafile: true,
      target: "browser",
    });
    const texts = new Map(await Promise.all(outputs.map(async (file) => [file.path, await file.text()] as const)));
    const first = new Set(["./page.js"]);
    for (const at of first)
      for (const { path: to, kind } of metafile?.outputs[at]?.imports ?? [])
        if (kind === "import-statement") first.add(to);
    return [...first].map((file) => texts.get(file)).join("\n");
  };

  test("a page that takes a small part of an embedded package leaves the rest to the code that needs it", async () => {
    const { dir, manifest } = await embed({ sideEffects: false });
    expect(await manifest.json()).toEqual({ type: "module", sideEffects: false });
    const first = await firstLoadOf(dir);
    expect(first).toContain("small part");
    expect(first).not.toContain("whole chat");
    await rm(dir, { recursive: true });
  });

  test("a package that does not say it gets no manifest, so nothing of it is left out", async () => {
    const { dir, manifest } = await embed({});
    expect(await manifest.exists()).toBe(false);
    expect(await firstLoadOf(dir)).toContain("whole chat");
    await rm(dir, { recursive: true });
  });
});
