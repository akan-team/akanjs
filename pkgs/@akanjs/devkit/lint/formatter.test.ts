import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { CommandLine } from "./commandLine";
import { FmtConfig } from "./fmtConfig";
import { Formatter } from "./formatter";

const makeTempRoot = tempDirs("akan-devkit-formatter-");
const devkitDir = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(devkitDir, "../../..");

const workspace = async ({ devkit = true }: { devkit?: boolean } = {}) => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  if (devkit) await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  //? bun fmt sorts classes only where `tailwindcss` resolves from the root, and says nothing where it does not.
  await symlink(
    path.join(repoRoot, "node_modules/tailwindcss"),
    path.join(root, "node_modules/tailwindcss"),
    "junction",
  );
  //? The class order stylesheet imports `akanjs/ui/styles.css`; Windows resolves it from the junction's own path.
  await symlink(path.join(repoRoot, "pkgs/akanjs"), path.join(root, "node_modules/akanjs"), "junction");
  await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
  return root;
};

describe("FmtConfig", () => {
  const tableOf = async (file: string) =>
    (Bun.TOML.parse(await Bun.file(file).text()) as { fmt: Record<string, unknown> }).fmt;

  test("the workspace template carries the table as it is written here", async () => {
    const template = path.join(devkitDir, "templates/workspaceRoot/bunfig.toml.template");
    expect(await Bun.file(template).text()).toBe(FmtConfig.block());
    expect(await tableOf(template)).toEqual({ ...FmtConfig.settings, ignorePatterns: FmtConfig.ignorePatterns });
  });

  test("this repository formats with the same settings, and skips more only for its own paths", async () => {
    const { ignorePatterns, ...settings } = await tableOf(path.join(repoRoot, FmtConfig.file));
    expect(settings).toEqual({ ...FmtConfig.settings });
    expect((ignorePatterns as string[]).slice(0, FmtConfig.ignorePatterns.length)).toEqual(FmtConfig.ignorePatterns);
  });

  test("the class order stylesheet the table names ships with this package", () => {
    const { stylesheet } = FmtConfig.settings.sortTailwindcss;
    expect(stylesheet).toStartWith("node_modules/@akanjs/devkit/");
    expect(
      Bun.file(path.join(devkitDir, stylesheet.slice("node_modules/@akanjs/devkit/".length))).size,
    ).toBeGreaterThan(0);
  });

  test("reads no table from a bunfig.toml that has none, or from none at all", async () => {
    const root = await makeTempRoot();
    expect(FmtConfig.isConfigured(root)).toBe(false);
    await writeText(path.join(root, FmtConfig.file), "[test]\npreload = []\n");
    expect(FmtConfig.isConfigured(root)).toBe(false);
    expect(() => FmtConfig.assertConfigured(root)).toThrow("akan repair lint");
    await writeText(path.join(root, FmtConfig.file), `[test]\npreload = []\n\n${FmtConfig.block()}`);
    expect(FmtConfig.isConfigured(root)).toBe(true);
    expect(FmtConfig.rootOf(path.join(root, "apps/demo/lib"))).toBe(root);
  });
});

describe("Formatter", () => {
  test("writes layout, import order and class order, and names the files it changed", async () => {
    const root = await workspace();
    await writeText(
      path.join(root, "apps/demo/ui/Card.tsx"),
      'import { b, A } from "x";\nexport const Card = () => <div className={cn("text-sm p-2 flex")}>{A}{b}</div>\n',
    );
    await writeText(path.join(root, "apps/demo/ui/done.ts"), "export const done = 1;\n");
    await writeText(path.join(root, "apps/demo/README.md"), "#   title\n\n\n\ntext\n");

    const checked = await Formatter.run({ root, targets: [path.join(root, "apps/demo")], write: false });
    expect(checked).toEqual({ files: ["apps/demo/ui/Card.tsx"], diagnostics: [] });

    const written = await Formatter.run({ root, targets: [path.join(root, "apps/demo")], write: true });
    expect(written).toEqual({ files: ["apps/demo/ui/Card.tsx"], diagnostics: [] });
    expect(await Bun.file(path.join(root, "apps/demo/ui/Card.tsx")).text()).toBe(
      [
        'import { A, b } from "x";',
        "export const Card = () => (",
        '  <div className={cn("flex p-2 text-sm")}>',
        "    {A}",
        "    {b}",
        "  </div>",
        ");",
        "",
      ].join("\n"),
    );
    expect(await Bun.file(path.join(root, "apps/demo/README.md")).text()).toBe("#   title\n\n\n\ntext\n");
    expect(await Formatter.run({ root, targets: ["apps/demo"], write: true })).toEqual({ files: [], diagnostics: [] });
  }, 30_000);

  test("leaves a file .gitignore lists as it is, even when the file is named", async () => {
    const root = await workspace();
    const loose = "export const loose   =   1\n";
    await writeText(path.join(root, ".gitignore"), "apps/*/lib/cnst.ts\n");
    await writeText(path.join(root, "apps/demo/lib/cnst.ts"), loose);
    await writeText(path.join(root, "apps/demo/env/env.server.local.ts"), loose);
    await writeText(path.join(root, "apps/demo/env/env.server.ts"), loose);

    const { files } = await Formatter.run({
      root,
      targets: ["apps/demo/lib/cnst.ts", "apps/demo/env/env.server.local.ts", "apps/demo/env/env.server.ts"],
      write: true,
    });
    expect(files).toEqual(["apps/demo/env/env.server.ts"]);
    expect(await Bun.file(path.join(root, "apps/demo/lib/cnst.ts")).text()).toBe(loose);
    expect(await Bun.file(path.join(root, "apps/demo/env/env.server.local.ts")).text()).toBe(loose);
  }, 30_000);

  test("reports a file it cannot parse by position, and still writes the others", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/ui/broken.ts"), 'export const secret = ("s3cr3t";\n');
    await writeText(path.join(root, "apps/demo/ui/loose.ts"), "export const loose   =   1\n");
    const { files, diagnostics } = await Formatter.run({ root, targets: ["apps/demo"], write: true });
    expect(files).toEqual(["apps/demo/ui/loose.ts"]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      severity: "error",
      category: "format",
      location: { path: "apps/demo/ui/broken.ts", start: { line: 1 } },
    });
    expect(JSON.stringify(diagnostics)).not.toContain("s3cr3t");
  }, 30_000);

  test("says the class order stylesheet is missing when classes cannot be sorted for that reason", async () => {
    const root = await workspace({ devkit: false });
    await writeText(
      path.join(root, "apps/demo/ui/Card.tsx"),
      'export const Card = () => <div className="p-2 flex" />;\n',
    );
    const { files, diagnostics } = await Formatter.run({ root, targets: ["apps/demo"], write: true });
    expect(files).toEqual([]);
    expect(diagnostics.map(({ location, message }) => [location?.path, message])).toEqual([
      [
        "apps/demo/ui/Card.tsx",
        "sortTailwindcss could not find the order of some classes. It was not formatted. The class order stylesheet node_modules/@akanjs/devkit/lint/classOrder.css is missing: run `bun install`.",
      ],
    ]);
  }, 30_000);

  test("refuses to format where no [fmt] table says how", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, "a.ts"), "export const a   =   1\n");
    await expect(Formatter.run({ root, targets: ["a.ts"], write: true })).rejects.toThrow(
      "No [fmt] table in bunfig.toml",
    );
    expect(await Bun.file(path.join(root, "a.ts")).text()).toBe("export const a   =   1\n");
  });

  test("reads the message and the position of an error, never the source line above it", () => {
    const stderr = [
      '2 | const password = ("hunter2";',
      "                              ^",
      "error: Expected `)` but found `;`.",
      "    at apps\\demo\\env\\env.server.main.ts:2:30",
      "",
      "error: apps/demo/ui/Card.tsx: sortTailwindcss could not find the order of some classes. It was not formatted.",
      "Error occurred when checking code style in the above files.",
      "Formatted 1 file, 2 unchanged [1.18ms]",
    ].join("\n");
    expect(Formatter.parseErrors(stderr)).toEqual([
      {
        severity: "error",
        category: "format",
        message: "Expected `)` but found `;`.",
        location: { path: "apps/demo/env/env.server.main.ts", start: { line: 2, column: 30 } },
      },
      {
        severity: "error",
        category: "format",
        message: "sortTailwindcss could not find the order of some classes. It was not formatted.",
        location: { path: "apps/demo/ui/Card.tsx" },
      },
    ]);
  });

  test("splits path arguments into batches that stay under the command-line budget", () => {
    const args = Array.from({ length: 10 }, (_, idx) => `apps/demo/lib/file${idx}.ts`);
    const batches = CommandLine.batchArgs(args, 100);
    expect(batches.flat()).toEqual(args);
    expect(batches.length).toBeGreaterThan(1);
    for (const batch of batches) expect(batch.reduce((sum, arg) => sum + arg.length + 3, 0)).toBeLessThanOrEqual(100);
  });

  test("keeps an argument longer than the budget in a batch of its own", () => {
    expect(CommandLine.batchArgs(["a".repeat(50), "b", "c"], 10)).toEqual([["a".repeat(50)], ["b", "c"]]);
  });
});
