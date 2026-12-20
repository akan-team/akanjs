import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { FmtConfig } from "./fmtConfig";
import { LintCheck } from "./lintCheck";
import { Linter } from "./linter";

const makeTempRoot = tempDirs("akan-devkit-lint-check-");
const devkitDir = path.resolve(import.meta.dir, "..");
const sentinel = "SENTINEL_DB_PASSWORD_4f9c2a71e0b3";

const twoRules = `export default {
  plugins: ["typescript"],
  categories: { correctness: "off" },
  rules: { "eslint/no-template-curly-in-string": "error", "typescript/no-explicit-any": "error" },
};
`;

const workspace = async (config = twoRules) => {
  const root = await makeTempRoot();
  await mkdir(path.join(root, "node_modules", "@akanjs"), { recursive: true });
  //? A junction needs no privilege on Windows, and the type is ignored elsewhere.
  await symlink(devkitDir, path.join(root, "node_modules", "@akanjs", "devkit"), "junction");
  await writeText(path.join(root, FmtConfig.file), FmtConfig.block());
  await writeText(path.join(root, Linter.configFile), config);
  await writeText(
    path.join(root, "apps/demo/env/env.server.main.ts"),
    `export const env = {   apiKey:   "${sentinel}", password: "${sentinel}\${x}" };\n`,
  );
  await writeText(path.join(root, "apps/demo/ui/card.ts"), "export const card: any = 1;\n");
  return root;
};

const run = async (
  root: string,
  {
    targets = ["apps/demo"],
    color = false,
    ...options
  }: { write: boolean; maxDiagnostics: number; targets?: string[]; color?: boolean },
) => {
  const printed: string[] = [];
  const error = await LintCheck.run({
    root,
    targets: targets.map((target) => path.join(root, target)),
    typeAware: false,
    color,
    print: (text) => printed.push(text),
    ...options,
  }).then(
    () => null,
    (e: unknown) => e as Error,
  );
  return { output: printed.join("\n"), error };
};

describe("LintCheck", () => {
  test.each([true, false])(
    "names an env file's diagnostics by position and rule only and leaves the file as it is, with write %p",
    async (write) => {
      const root = await workspace();
      const envFile = path.join(root, "apps/demo/env/env.server.main.ts");
      const unformatted = await Bun.file(envFile).text();
      await writeText(path.join(root, "apps/demo/ui/loose.ts"), "export const loose   =   1\n");
      const { output, error } = await run(root, { write, maxDiagnostics: 200 });

      expect(output).not.toContain(sentinel);
      expect(output).not.toContain("apiKey");
      expect(output).toMatch(
        /apps\/demo\/env\/env\.server\.main\.ts:\d+:\d+ error eslint\/no-template-curly-in-string - the text is withheld/,
      );
      expect(output).toMatch(/apps\/demo\/ui\/card\.ts:1:\d+ error typescript\/no-explicit-any/);
      expect(output).toContain("  1 | export const card: any = 1;");
      expect(error?.message).toBe(write ? "Lint found 2 errors." : "Lint found 3 errors.");
      expect(output).not.toMatch(/env\.server\.main\.ts:0:0 error format/);
      expect(await Bun.file(envFile).text()).toBe(unformatted);
      if (write)
        expect(await Bun.file(path.join(root, "apps/demo/ui/loose.ts")).text()).toBe("export const loose = 1;\n");
      else expect(output).toMatch(/apps\/demo\/ui\/loose\.ts:0:0 error format\n {2}The file is not formatted\./);
    },
    60_000,
  );

  test("withholds the line bun fmt quotes for an env file a workspace's own table does not skip", async () => {
    const root = await workspace();
    await writeText(path.join(root, FmtConfig.file), '[fmt]\nflavor = "oxfmt"\n');
    await writeText(path.join(root, "apps/demo/ui/card.ts"), "export const card = 1;\n");
    await writeText(
      path.join(root, "apps/demo/env/env.server.main.ts"),
      `export const env = { apiKey: "${sentinel}" ;\n`,
    );
    const { output, error } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).not.toContain(sentinel);
    expect(output).toMatch(/apps\/demo\/env\/env\.server\.main\.ts:1:\d+ error format - the text is withheld/);
    expect(error).not.toBeNull();
  }, 60_000);

  test("names a file bun fmt cannot parse at the line it stopped on", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/ui/broken.ts"), "export const broken = (;\n");
    const { output } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).toMatch(/apps\/demo\/ui\/broken\.ts:1:\d+ error format\n {2}1 \| export const broken = \(;/);
  }, 60_000);

  test("keeps the help text a diagnostic carries under its message", async () => {
    const root = await workspace();
    const { output } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).toContain("  Unexpected `any`. Specify a different type.\n  help: Use `unknown` instead");
  }, 60_000);

  test("counts an env file's diagnostics when nothing else fails, and keeps to the cap", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/ui/card.ts"), "export const card = 1;\n");
    const all = await run(root, { write: true, maxDiagnostics: 0 });
    expect(all.error?.message).toBe("Lint found 1 error.");
    expect(all.output).not.toContain(sentinel);

    const capped = await run(await workspace(), { write: false, maxDiagnostics: 1 });
    expect(capped.output.match(/env\.server\.main\.ts:/g)).toHaveLength(1);
    expect(capped.output).toContain("not shown");
    expect(capped.output).not.toContain("export const card: any");
    expect(capped.error).not.toBeNull();
  }, 60_000);

  test("checks every target it is given in one run", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/env/env.server.main.ts"), "export const env = {};\n");
    await writeText(path.join(root, "libs/shared/ui/badge.ts"), "export const badge: any = 1;\n");
    const { output, error } = await run(root, {
      write: false,
      maxDiagnostics: 0,
      targets: ["apps/demo", "libs/shared"],
    });
    expect(output).toContain("export const card: any = 1;");
    expect(output).toContain("export const badge: any = 1;");
    expect(error?.message).toBe("Lint found 2 errors.");
  }, 60_000);

  test("refuses a workspace with no lint config before it formats anything", async () => {
    const root = await workspace();
    await Bun.file(path.join(root, Linter.configFile)).delete();
    await writeText(path.join(root, "apps/demo/ui/loose.ts"), "export const loose   =   1\n");
    const { error, output } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).toBe("");
    expect(error?.message).toContain("akan repair lint");
    expect(await Bun.file(path.join(root, "apps/demo/ui/loose.ts")).text()).toBe("export const loose   =   1\n");
  }, 60_000);

  test("refuses a workspace whose bunfig.toml has no [fmt] table before it formats anything", async () => {
    const root = await workspace();
    await writeText(path.join(root, FmtConfig.file), "[test]\npreload = []\n");
    await writeText(path.join(root, "apps/demo/ui/loose.ts"), "export const loose   =   1\n");
    const { error, output } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).toBe("");
    expect(error?.message).toContain("No [fmt] table in bunfig.toml");
    expect(error?.message).toContain("akan repair lint");
    expect(await Bun.file(path.join(root, "apps/demo/ui/loose.ts")).text()).toBe("export const loose   =   1\n");
  }, 60_000);

  test("reports every file of a large app and stops at the cap with the count left", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/env/env.server.main.ts"), "export const env = {};\n");
    await writeText(path.join(root, "apps/demo/ui/card.ts"), "export const card = 1;\n");
    for (let idx = 0; idx < 250; idx += 1)
      await writeText(
        path.join(root, `apps/demo/ui/many/file${idx}.ts`),
        `export const value${idx}: any   =   ${idx};\n`,
      );
    const unformatted = (output: string) => output.match(/ error format$/gm)?.length ?? 0;
    const found = (output: string) => output.match(/ error typescript\/no-explicit-any$/gm)?.length ?? 0;

    const all = await run(root, { write: false, maxDiagnostics: 0 });
    expect([unformatted(all.output), found(all.output)]).toEqual([250, 250]);
    expect(all.output).not.toContain("not shown");
    expect(all.output.match(/^Found 500 errors\.$/gm)).toHaveLength(1);
    expect(all.error?.message).toBe("Lint found 500 errors.");

    const capped = await run(root, { write: false, maxDiagnostics: 300 });
    expect([unformatted(capped.output), found(capped.output)]).toEqual([250, 50]);
    expect(capped.output).toContain("200 more diagnostics are not shown; --max-diagnostics 0 shows them all.");
  }, 120_000);

  test("lists after a write only what is still wrong", async () => {
    const root = await workspace();
    await writeText(path.join(root, "apps/demo/env/env.server.main.ts"), "export const env = {};\n");
    await writeText(path.join(root, "apps/demo/ui/card.ts"), "export const card = 1;\nexport const other   =   2\n");
    const { output, error } = await run(root, { write: true, maxDiagnostics: 200 });
    expect(output).toBe("");
    expect(error).toBeNull();
    expect(await Bun.file(path.join(root, "apps/demo/ui/card.ts")).text()).toContain("export const other = 2;");
  }, 60_000);

  test("puts errors before warnings, so a cap cuts the warnings", async () => {
    const root = await workspace(
      twoRules.replace('"typescript/no-explicit-any": "error"', '"typescript/no-explicit-any": "warn"'),
    );
    await writeText(path.join(root, "apps/demo/env/env.server.main.ts"), "export const env = {};\n");
    await writeText(path.join(root, "apps/demo/ui/z.ts"), 'export const z = "$' + '{late}";\n');
    const { output, error } = await run(root, { write: true, maxDiagnostics: 1 });
    expect(output).toMatch(/apps\/demo\/ui\/z\.ts:1:\d+ error eslint\/no-template-curly-in-string/);
    expect(output).not.toContain("no-explicit-any");
    expect(output).toContain("Found 1 error.\nFound 1 warning.");
    expect(error?.message).toBe("Lint found 1 error.");
  }, 60_000);

  test("colours a report only when asked", async () => {
    const root = await workspace();
    expect((await run(root, { write: false, maxDiagnostics: 200 })).output).not.toContain("\u001b[");
    const coloured = (await run(root, { write: false, maxDiagnostics: 200, color: true })).output;
    expect(coloured).toContain("\u001b[31merror\u001b[0m typescript/no-explicit-any");
  }, 60_000);

  test("withholds an akan rule's diagnostic on an env file", async () => {
    const root = await workspace('import { akan } from "@akanjs/devkit/lint";\n\nexport default akan.base;\n');
    await writeText(
      path.join(root, "apps/demo/env/env.server.main.ts"),
      `export const env = { password: localStorage.getItem("${sentinel}") };\n`,
    );
    const { output, error } = await run(root, { write: false, maxDiagnostics: 200 });
    expect(output).not.toContain(sentinel);
    expect(output).toMatch(/env\.server\.main\.ts:\d+:\d+ error akan\/no-web-storage - the text is withheld/);
    expect(error).not.toBeNull();
  }, 60_000);
});
