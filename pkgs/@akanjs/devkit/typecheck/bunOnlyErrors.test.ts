import { afterEach, describe, expect, spyOn, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeJson, writeText } from "../test/testHelpers";
import { CliError } from "../util/cliError";
import { BunChecker } from "./bunChecker";
import { BunOnlyErrors } from "./bunOnlyErrors";
import { ProjectTypecheck } from "./projectTypecheck";
import { TypecheckFailure } from "./typecheckFailure";

const makeTempRoot = tempDirs("akan-devkit-bun-only-errors-");
const env = { ...process.env, AKAN_TYPECHECKER: undefined };
const spies: { mockRestore: () => void }[] = [];

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
});

const project = async (compilerOptions: { [option: string]: unknown } = {}) => {
  const root = await makeTempRoot();
  const dir = path.join(root, "apps/demo");
  await writeJson(path.join(root, "package.json"), { name: "workspace" });
  await writeJson(path.join(dir, "tsconfig.json"), {
    compilerOptions: { strict: true, types: [], target: "esnext", module: "esnext", ...compilerOptions },
  });
  await writeText(path.join(dir, "server.ts"), "export const port: number = 8282;\n");
  const stateOf = (name: string) => Bun.file(path.join(dir, ".akan/typecheck", name)).exists();
  return {
    dir,
    typecheck: new ProjectTypecheck(dir, root, env),
    checkedWith: async () => ({
      bun: await stateOf("tsconfig.bun-check.tsbuildinfo"),
      tsc: await stateOf("tsconfig.tsbuildinfo"),
    }),
  };
};

const removedOption = { baseUrl: ".", ignoreDeprecations: "6.0" };

describe("a workspace that names no typechecker", () => {
  test("is checked by bun check alone while that passes", async () => {
    const { typecheck, checkedWith } = await project();
    expect(await typecheck.run(["../../server.ts"])).toEqual([]);
    expect(await checkedWith()).toEqual({ bun: true, tsc: false });
  }, 60_000);

  test("passes on what tsc passes, handing back what TypeScript 7 alone refuses as warnings", async () => {
    const { typecheck } = await project(removedOption);
    const bunOnly = await typecheck.run(["../../server.ts"]);
    expect(bunOnly.map(({ file, code, severity }) => [file, code, severity])).toEqual([
      ["apps/demo/tsconfig.json", "TS5102", "warning"],
    ]);
    const notice = BunOnlyErrors.notice(bunOnly);
    expect(notice).toContain("tsc passes here, and `bun check`, which follows TypeScript 7, does not");
    expect(notice).toContain("apps/demo/tsconfig.json:7:5 - warning TS5102: Option 'baseUrl' has been removed");
    expect(notice).toContain('"akan": { "typechecker": "tsc" } in the root package.json');
  }, 60_000);

  test("fails with what tsc reports where both refuse it", async () => {
    const { dir, typecheck } = await project(removedOption);
    await writeText(path.join(dir, "server.ts"), 'export const port: number = "8282";\n');
    const error = await typecheck.run(["../../server.ts"], { report: "records" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TypecheckFailure);
    expect((error as TypecheckFailure).records.map(({ file, code }) => [file, code])).toEqual([
      ["apps/demo/server.ts", "TS2322"],
    ]);
  }, 60_000);

  test("is checked by tsc where bun check does not finish, and says why", async () => {
    const { typecheck } = await project();
    spies.push(
      spyOn(BunChecker.prototype, "check").mockRejectedValue(new CliError("failed", "bun check did not start: gone")),
    );
    expect(await typecheck.run(["../../server.ts"])).toEqual([
      { file: null, line: 0, col: 0, code: "bun-check", severity: "warning", message: "bun check did not start: gone" },
    ]);
  }, 60_000);
});

test("a workspace that names bun fails on what TypeScript 7 alone refuses", async () => {
  const { dir } = await project(removedOption);
  const error = await new ProjectTypecheck(dir, path.resolve(dir, "../.."), { ...env, AKAN_TYPECHECKER: "bun" })
    .run(["../../server.ts"])
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(CliError);
  expect((error as CliError).message).toContain("error TS5102");
}, 60_000);
