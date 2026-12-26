import { describe, expect, test } from "bun:test";
import { mkdir, realpath, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { BuildTarget } from "./buildTarget";
import { GraphClientEntryDiscovery } from "./clientEntryDiscovery";
import { PagesBundleBuilder } from "./pagesBundleBuilder";
import { ServerGraphFile } from "./serverGraphFile";

const makeTempRoot = tempDirs("akan-pages-bundle-");
const repoModules = path.resolve(import.meta.dir, "../../../../node_modules");

const compilerOptions = { paths: { "@libs/*": ["./libs/*"] } };
const component = (name: string) => `export const ${name} = () => null;\n`;
const files = {
  "tsconfig.json": JSON.stringify({ compilerOptions }),
  "libs/kit/ui/index.ts": 'export * from "./Player";\nexport * from "./Widgets";\n',
  "libs/kit/ui/Player.tsx": `"use client";\n${component("Player")}`,
  "libs/kit/ui/Widgets/index.ts":
    '"use client";\nexport { Counter } from "./Counter";\nexport { Ticker } from "./Ticker";\n',
  "libs/kit/ui/Widgets/Counter.tsx": `"use client";\n${component("Counter")}`,
  "libs/kit/ui/Widgets/Ticker.tsx":
    'import { useState } from "react";\nexport const Ticker = () => useState("tick")[0];\n',
  "apps/demo/ui/Box.ts": 'import { Counter, Ticker } from "@libs/kit/ui";\nexport const Box = { Counter, Ticker };\n',
  "apps/demo/lib/_sign/Sign.Zone.tsx": `"use client";\n${component("SignIn")}`,
  "apps/demo/lib/user/User.Util.tsx":
    '"use client";\nexport { SignIn } from "../_sign/Sign.Zone";\nexport const SignOut = () => null;\n',
  "apps/demo/lib/user/index.ts": 'import * as Util from "./User.Util";\nexport const User = { Util };\n',
  "apps/demo/page/counter.tsx": 'import { Box } from "../ui/Box";\nexport default () => <Box.Counter />;\n',
  "apps/demo/page/ticker.tsx": 'import { Box } from "../ui/Box";\nexport default () => <Box.Ticker />;\n',
  "apps/demo/page/tickerDirect.tsx": 'import { Ticker } from "@libs/kit/ui";\nexport default () => <Ticker />;\n',
  "apps/demo/page/signin.tsx": 'import { User } from "../lib/user";\nexport default () => <User.Util.SignIn />;\n',
};

describe("PagesBundleBuilder and GraphClientEntryDiscovery", () => {
  const clientFilesOf = async (page: string) => {
    const root = await realpath(await makeTempRoot());
    for (const [file, source] of Object.entries(files)) await writeText(path.join(root, file), source);
    await mkdir(path.join(root, "node_modules"));
    for (const name of ["react", "react-dom", "react-server-dom-webpack"])
      await symlink(path.join(repoModules, name), path.join(root, "node_modules", name), "junction");
    const app = {
      name: "demo",
      cwdPath: path.join(root, "apps/demo"),
      workspace: { workspaceRoot: root },
      getConfig: async () => ({ barrelImports: ["@libs/kit/ui"], externalLibs: [] }),
      getTsConfig: async () => ({ compilerOptions }),
      getPublicEnv: () => ({}),
      verbose: () => undefined,
    } as never;
    const target = BuildTarget.dev(app);
    const moduleAbsPath = path.join(root, "apps/demo/page", `${page}.tsx`);
    await new PagesBundleBuilder(app, target, [{ key: `./${page}.tsx`, moduleAbsPath }]).build();
    const graph = await ServerGraphFile.read(target.artifactDir);
    const named = (names: Iterable<string>) =>
      [...names].map((file) => path.relative(root, file).split(path.sep).join("/")).sort();
    return {
      referenced: named(Object.keys(graph?.clientExports ?? {})),
      discovered: named(await (await GraphClientEntryDiscovery.create(app)).discover([moduleAbsPath])),
    };
  };

  test.each([
    ["a client file that a client index of the barrel passes on", "counter", "libs/kit/ui/Widgets/Counter.tsx"],
    ["a file only the client index makes client code", "ticker", "libs/kit/ui/Widgets/index.ts"],
    ["the same file named without an object", "tickerDirect", "libs/kit/ui/Widgets/index.ts"],
    ["a name the object's own client file passes on", "signin", "apps/demo/lib/user/User.Util.tsx"],
  ])("a page alone in the build has the client file its server bundle names: %s", async (_, page, file) => {
    expect(await clientFilesOf(page)).toEqual({ referenced: [file], discovered: [file] });
  });
});
