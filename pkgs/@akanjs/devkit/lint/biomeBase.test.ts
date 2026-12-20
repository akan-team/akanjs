import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hasBiome } from "../test/testHelpers";
import { biomeBaseConfig } from "./biomeBase";
import { Formatter, parseBiomeReport } from "./formatter";

const devkitDir = path.resolve(import.meta.dir, "..");

const component = `import { useState } from "react";
import { cn } from "akanjs/client";

export const Card = ({ on }: { on: any }) => {
  if (on) useState(0);
  console.log(on);
  return <p className={cn("text-foreground p-4 flex")}>{on}</p>;
};
`;

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const workspace = async (files: Record<string, string>) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "biome-base-"));
  tempDirs.push(dir);
  //? The config is named as a package path, which Biome resolves through node_modules. A junction needs no privilege
  //? on Windows, and the type is ignored elsewhere.
  await mkdir(path.join(dir, "node_modules", "@akanjs"), { recursive: true });
  await symlink(devkitDir, path.join(dir, "node_modules", "@akanjs", "devkit"), "junction");
  await symlink(
    path.resolve(devkitDir, "../../../node_modules/@biomejs"),
    path.join(dir, "node_modules", "@biomejs"),
    "junction",
  );
  await writeFile(
    path.join(dir, "biome.json"),
    JSON.stringify({ extends: [biomeBaseConfig], vcs: { enabled: false } }),
  );
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), source);
  }
  return dir;
};

const check = async (root: string, write: boolean) => {
  const { stdout } = await Formatter.check({ root, targets: ["apps"], configPath: null, write });
  return (parseBiomeReport(stdout).diagnostics ?? [])
    .map(({ category, location }) => `${location?.path?.replaceAll("\\", "/")} ${category}`)
    .sort((left, right) => left.localeCompare(right));
};

describe.skipIf(!hasBiome)("biome.base.json", () => {
  test("formats, orders imports and sorts classes, and reports nothing a lint rule would", async () => {
    const root = await workspace({
      "apps/demo/ui/Card.tsx": component,
      "apps/demo/common/raw.ts": "export   const raw = {  }\n",
    });

    expect(await check(root, false)).toEqual([
      "apps/demo/common/raw.ts format",
      "apps/demo/ui/Card.tsx assist/source/organizeImports",
      "apps/demo/ui/Card.tsx lint/nursery/useSortedClasses",
    ]);
    expect(await check(root, true)).toEqual([]);
    expect(await readFile(path.join(root, "apps/demo/ui/Card.tsx"), "utf-8")).toBe(
      component
        .replace(
          'import { useState } from "react";\nimport { cn } from "akanjs/client";',
          'import { cn } from "akanjs/client";\nimport { useState } from "react";',
        )
        .replace("text-foreground p-4 flex", "flex p-4 text-foreground"),
    );
    expect(await readFile(path.join(root, "apps/demo/common/raw.ts"), "utf-8")).toBe("export const raw = {};\n");
  }, 60_000);

  test("leaves a generated file as it was written", async () => {
    const generated = "export   const cnst = {  }\n";
    const root = await workspace({ "apps/demo/lib/cnst.ts": generated, "apps/demo/lib/other.ts": generated });

    expect(await check(root, true)).toEqual([]);
    expect(await readFile(path.join(root, "apps/demo/lib/cnst.ts"), "utf-8")).toBe(generated);
    expect(await readFile(path.join(root, "apps/demo/lib/other.ts"), "utf-8")).toBe("export const cnst = {};\n");
  }, 60_000);
});
