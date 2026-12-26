import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { ProjectTypecheck } from "./projectTypecheck";
import { TypecheckFailure } from "./typecheckFailure";

const makeTempRoot = tempDirs("akan-devkit-removed-options-");

const refusedIn = async (rootOptions: string, appOptions = "{}") => {
  const root = await makeTempRoot();
  const dir = path.join(root, "apps/demo");
  await writeText(
    path.join(root, "tsconfig.json"),
    `{\n  // the workspace's own\n  "compilerOptions": ${rootOptions}\n}\n`,
  );
  await writeText(
    path.join(dir, "tsconfig.json"),
    `{\n  "extends": "../../tsconfig.json",\n  "compilerOptions": ${appOptions}\n}\n`,
  );
  await writeText(path.join(dir, "server.ts"), "export const port: number = 8282;\n");
  const error = await new ProjectTypecheck(dir, root, { ...process.env, AKAN_TYPECHECKER: "bun" })
    .run(["../../server.ts"], { report: "records" })
    .catch((e: unknown) => e);
  expect(error).toBeInstanceOf(TypecheckFailure);
  return (error as TypecheckFailure).records.map(({ file, line, col, message }) => [`${file}:${line}:${col}`, message]);
};

describe("an option TypeScript 7 removed", () => {
  test("is reported in the tsconfig that sets it, with the paths to write there", async () => {
    expect(await refusedIn('{ "types": [], "baseUrl": "." }')).toEqual([
      [
        "tsconfig.json:3:37",
        `Option 'baseUrl' has been removed. Please remove it from your configuration.\n  Use '"paths": {"*": ["./*"]}' instead.`,
      ],
    ]);
  }, 60_000);

  test("is reported in the app's tsconfig where that one sets it, from the folder it names", async () => {
    expect(await refusedIn('{ "types": [] }', '{ "baseUrl": "./lib" }')).toEqual([
      ["apps/demo/tsconfig.json:3:24", expect.stringContaining(`Use '"paths": {"*": ["./lib/*"]}' instead.`)],
    ]);
  }, 60_000);

  test("is found by the option's name where the message names its value too", async () => {
    expect(await refusedIn('{ "types": [], "module": "esnext", "moduleResolution": "node" }')).toEqual([
      ["tsconfig.json:3:57", expect.stringContaining("Option 'moduleResolution=node10' has been removed")],
    ]);
  }, 60_000);
});

describe("a path in `paths` without its leading ./", () => {
  const paths = '"paths": { "@apps/*": ["apps/*", "./generated/*"], "@libs/*": ["libs/*"] }';
  const written = (from: string) => [
    ["tsconfig.json:4:26", `Non-relative paths are not allowed. Write "${from}apps/*".`],
    ["tsconfig.json:4:66", `Non-relative paths are not allowed. Write "${from}libs/*".`],
  ];

  test("is reported in the tsconfig that writes it, each with the path to write", async () => {
    expect(await refusedIn(`{ "types": [],\n  ${paths} }`)).toEqual(written("./"));
  }, 60_000);

  test("is written from the folder `baseUrl` names, as long as that is set", async () => {
    const refused = await refusedIn(`{ "types": [], "baseUrl": "./src",\n  ${paths} }`);
    expect(refused).toEqual(expect.arrayContaining(written("./src/")));
    expect(refused.filter(([place = ""]) => !place.startsWith("tsconfig.json:"))).toEqual([]);
  }, 60_000);
});
