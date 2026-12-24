import { describe, expect, test } from "bun:test";
import path from "node:path";
import { WithheldEnvFile } from "../lint/withheldEnvFile";
import { tempDirs, writeJson, writeText } from "../test/testHelpers";
import { CliError } from "../util/cliError";
import { BunChecker } from "./bunChecker";
import { ProjectTypecheck } from "./projectTypecheck";
import type { TypecheckRecord } from "./typeChecker";
import { TypecheckFailure } from "./typecheckFailure";

const makeTempRoot = tempDirs("akan-devkit-typecheck-parity-");
const checkers = ["tsc", "bun"] as const;
const entries = ["../../server.ts", "../../jsx.d.ts", "../../ui/**/*.tsx"];

const injected: { [name: string]: { file: string; text: string; at: [line: number, col: number, code: string] } } = {
  "a wrong argument": {
    file: "apps/demo/lib/argument.ts",
    text: 'const double = (value: number) => value * 2;\nexport const doubled = double("2");\n',
    at: [2, 31, "TS2345"],
  },
  "a missing property": {
    file: "apps/demo/lib/property.ts",
    text: 'export const pair: { a: string; b: number } = { a: "x" };\n',
    at: [1, 14, "TS2741"],
  },
  "a callback whose message elaborates over three lines": {
    file: "apps/demo/lib/callback.ts",
    text: "export const read: (value: string) => { a: number } = (value: number) => ({ a: value });\n",
    at: [1, 14, "TS2322"],
  },
  "a broken generic constraint": {
    file: "apps/demo/lib/constraint.ts",
    text: "type Named<T extends string> = { name: T };\nexport type Broken = Named<number>;\n",
    at: [2, 28, "TS2344"],
  },
  "an unused @ts-expect-error": {
    file: "apps/demo/lib/expected.ts",
    text: "// @ts-expect-error\nexport const fine: number = 1;\n",
    at: [1, 1, "TS2578"],
  },
  "a JSX prop": {
    file: "apps/demo/ui/Badge.tsx",
    text: "export const Badge = () => <div id={1} />;\n",
    at: [1, 33, "TS2322"],
  },
  "a file reached only through a paths alias": {
    file: "libs/kit/port.ts",
    text: 'export const port: number = "8282";\n',
    at: [1, 14, "TS2322"],
  },
};

const project = async (broken: string[] = []) => {
  const root = await makeTempRoot();
  const dir = path.join(root, "apps/demo");
  await writeJson(path.join(dir, "tsconfig.json"), {
    compilerOptions: {
      strict: true,
      types: [],
      target: "esnext",
      module: "esnext",
      moduleResolution: "bundler",
      jsx: "preserve",
      noEmit: true,
      paths: { "@kit/*": ["../../libs/kit/*"] },
    },
  });
  await writeText(
    path.join(dir, "jsx.d.ts"),
    "declare namespace JSX {\n  interface IntrinsicElements {\n    div: { id?: string };\n  }\n}\n",
  );
  await writeText(path.join(dir, "ui/Badge.tsx"), 'export const Badge = () => <div id="badge" />;\n');
  await writeText(path.join(root, "libs/kit/port.ts"), "export const port: number = 8282;\n");
  const modules = Object.values(injected)
    .map(({ file }) => file)
    .filter((file) => file.startsWith("apps/demo/lib/"));
  for (const file of modules) await writeText(path.join(root, file), "export {};\n");
  await writeText(
    path.join(dir, "server.ts"),
    [
      ...modules.map((file) => `import "./${file.slice("apps/demo/".length).replace(/\.ts$/, "")}";`),
      'export { port } from "@kit/port";',
      "",
    ].join("\n"),
  );
  for (const name of broken) {
    const { file, text } = injected[name] ?? { file: "", text: "" };
    await writeText(path.join(root, file), text);
  }
  return { root, dir };
};

const recordsOf = async (root: string, dir: string, checker: (typeof checkers)[number]) => {
  const error = await new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: checker })
    .run(entries, { report: "records", incremental: false })
    .catch((e: unknown) => e);
  if (error === undefined || typeof error === "string") return [];
  expect(error).toBeInstanceOf(TypecheckFailure);
  return (error as TypecheckFailure).records;
};

const positions = (records: TypecheckRecord[]) =>
  records.map(({ file, line, col, code, severity }) => `${file}:${line}:${col} ${code} ${severity}`).toSorted();

describe("the two typecheckers", () => {
  test("both pass a clean project", async () => {
    const { root, dir } = await project();
    for (const checker of checkers) expect(await recordsOf(root, dir, checker)).toEqual([]);
  }, 120_000);

  test.each(Object.keys(injected))(
    "report %s at the same place, with the same code and message",
    async (name) => {
      const { root, dir } = await project([name]);
      const { file, at } = injected[name] ?? { file: "", at: [0, 0, ""] };
      const [tsc, bun] = [await recordsOf(root, dir, "tsc"), await recordsOf(root, dir, "bun")];

      expect(positions(tsc)).toEqual([`${file}:${at[0]}:${at[1]} ${at[2]} error`]);
      expect(positions(bun)).toEqual(positions(tsc));
      expect(bun.map(({ message }) => message)).toEqual(tsc.map(({ message }) => message));
    },
    120_000,
  );

  test("report every injected error at once in the same places", async () => {
    const { root, dir } = await project(Object.keys(injected));
    const [tsc, bun] = [await recordsOf(root, dir, "tsc"), await recordsOf(root, dir, "bun")];
    expect(positions(tsc)).toHaveLength(Object.keys(injected).length);
    expect(positions(bun)).toEqual(positions(tsc));
  }, 120_000);

  test.each(checkers)(
    "%p reports an env file's type error by position and code alone, in both reports",
    async (checker) => {
      const { root, dir } = await project();
      const sentinel = "SENTINEL_JWT_SECRET_4f9c2a71e0b3";
      await writeText(path.join(dir, "env/env.server.main.ts"), `export const jwtSecret: "other" = "${sentinel}";\n`);
      await writeText(path.join(dir, "lib/argument.ts"), 'export { jwtSecret } from "../env/env.server.main";\n');
      const typecheck = new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: checker });

      const failure = await typecheck.run(entries, { report: "records" }).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(TypecheckFailure);
      expect((failure as TypecheckFailure).records).toEqual([
        {
          file: "apps/demo/env/env.server.main.ts",
          line: 1,
          col: 14,
          code: "TS2322",
          severity: "error",
          message: WithheldEnvFile.note,
        },
      ]);

      const printed = await typecheck.run(entries).catch((e: unknown) => e);
      expect(printed).toBeInstanceOf(CliError);
      expect((printed as CliError).code).toBe("checkFailed");
      expect((printed as CliError).message).toContain("apps/demo/env/env.server.main.ts:1:14 - error TS2322");
      expect((printed as CliError).message).not.toContain(sentinel);
      expect((printed as CliError).message).not.toContain("jwtSecret");
    },
    120_000,
  );
});

describe("ProjectTypecheck with AKAN_TYPECHECKER=bun", () => {
  test("keeps its incremental state in the typecheck folder, and clean removes it", async () => {
    const { root, dir } = await project();
    const typecheck = new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: "bun" });
    const state = BunChecker.buildInfoOf(path.join(typecheck.typecheckDir, "tsconfig.tsbuildinfo"));

    await typecheck.run(entries);
    expect(await Bun.file(state).exists()).toBe(true);
    expect(await Bun.file(path.join(typecheck.typecheckDir, "tsconfig.tsbuildinfo")).exists()).toBe(false);

    await writeText(state, "not a build info");
    await typecheck.run(entries, { clean: true });
    expect(await Bun.file(state).text()).not.toBe("not a build info");

    await typecheck.run(entries, { clean: true, incremental: false });
    expect(await Bun.file(state).exists()).toBe(false);
  }, 120_000);

  test("checks a package by its own tsconfig, caching outside it", async () => {
    const root = await makeTempRoot();
    const dir = path.join(root, "pkgs/tool");
    await writeJson(path.join(dir, "tsconfig.json"), {
      compilerOptions: { strict: true, types: [], target: "esnext", module: "esnext" },
    });
    await writeText(path.join(dir, "index.ts"), 'export const port: number = "8282";\n');
    const cacheDir = path.join(root, ".akan/typecheck/pkgs/tool");
    const typecheck = new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: "bun" });

    for (const _ of ["cold", "warm"]) {
      const error = await typecheck
        .checkIncremental(path.join(dir, "tsconfig.json"), cacheDir, "records")
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TypecheckFailure);
      expect((error as TypecheckFailure).records.map(({ file, code }) => [file, code])).toEqual([
        ["pkgs/tool/index.ts", "TS2322"],
      ]);
    }
    expect(await Bun.file(path.join(cacheDir, "tsconfig.bun-check.tsbuildinfo")).exists()).toBe(true);
    expect((await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dir, dot: true }))).toSorted()).toEqual([
      "index.ts",
      "tsconfig.json",
    ]);
  }, 120_000);

  test("a workspace checks with bun unless package.json names tsc, and the variable goes before both", async () => {
    const env = { ...process.env, AKAN_TYPECHECKER: undefined };
    const checksWithBun = async (akan: { typechecker: string } | undefined, named?: string) => {
      const { root, dir } = await project();
      await writeText(path.join(root, "package.json"), JSON.stringify({ name: "workspace", akan }));
      await new ProjectTypecheck(dir, root, { ...env, AKAN_TYPECHECKER: named }).run(entries).catch(() => null);
      return await Bun.file(path.join(dir, ".akan/typecheck/tsconfig.bun-check.tsbuildinfo")).exists();
    };
    expect(await checksWithBun(undefined)).toBe(true);
    expect(await checksWithBun(undefined, "tsc")).toBe(false);
    expect(await checksWithBun({ typechecker: "tsc" })).toBe(false);
    expect(await checksWithBun({ typechecker: "tsc" }, "bun")).toBe(true);

    const { root, dir } = await project();
    const manifest = path.join(root, "package.json");
    await writeText(manifest, JSON.stringify({ name: "workspace", akan: { typechecker: "tsgo" } }));
    const error = await new ProjectTypecheck(dir, root, env).run(entries).catch((e: unknown) => e);
    expect((error as CliError).message).toContain('package.json is "tsgo"');
  }, 60_000);

  test("refuses a checker it does not know, where a typo would otherwise pick the default unnoticed", async () => {
    const { root, dir } = await project();
    const error = await new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: "tsgo" })
      .run(entries)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe("usage");
    expect((error as CliError).message).toContain('AKAN_TYPECHECKER is "tsgo"');
  });
});
