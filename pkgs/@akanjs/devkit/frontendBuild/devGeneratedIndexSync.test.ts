import { describe, expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { DevGeneratedIndexSync } from "./devGeneratedIndexSync";
import { SourceMtimeIndex } from "./sourceMtimeIndex";

const makeTempRoot = tempDirs("akan-generated-index-");

const seedFacet = async (root: string, facet: string, { files, dirs }: { files: string[]; dirs: string[] }) => {
  const dir = path.join(root, "libs", "util", facet);
  await mkdir(dir, { recursive: true });
  await Promise.all(files.map((name) => writeFile(path.join(dir, name), "export const x = 1;\n")));
  await Promise.all(dirs.map((name) => writeText(path.join(dir, name, "index.ts"), "export const x = 1;\n")));
  return dir;
};

const barrelFor = async (root: string, facet: string, seed: { files: string[]; dirs: string[]; trigger: string }) => {
  const dir = await seedFacet(root, facet, seed);
  const sync = new DevGeneratedIndexSync({ workspaceRoot: root });
  const result = await sync.syncForBatch([path.join(dir, seed.trigger)]);
  expect(result.errors).toEqual([]);
  return readFile(path.join(dir, "index.ts"), "utf8");
};

describe("DevGeneratedIndexSync facet barrels", () => {
  test("camelCase facets export only clean camelCase names", async () => {
    const content = await barrelFor(await makeTempRoot(), "srvkit", {
      files: [
        "aes.ts",
        "cloudflareApi.ts",
        "cloudflareApi.helper.ts",
        "pushNotificationServer.type.ts",
        "PushNotificationServer.ts",
        "my_snake.ts",
        "kebab-case.ts",
      ],
      dirs: ["storageApi", "BadDir"],
      trigger: "aes.ts",
    });
    expect(content).toBe(`export * from "./aes";\nexport * from "./cloudflareApi";\nexport * from "./storageApi";\n`);
  });

  test("a facet with nothing to export keeps an empty barrel, and a deleted facet gets none", async () => {
    const root = await makeTempRoot();
    const content = await barrelFor(root, "common", { files: ["foo.helper.ts"], dirs: [], trigger: "foo.helper.ts" });
    expect(content).toBe("export {};\n");

    const dir = path.join(root, "libs", "util", "common");
    await rm(dir, { recursive: true });
    const sync = new DevGeneratedIndexSync({ workspaceRoot: root });
    expect(await sync.syncForBatch([path.join(dir, "foo.helper.ts")])).toEqual({ changedFiles: [], errors: [] });
    expect(await Bun.file(path.join(dir, "index.ts")).exists()).toBe(false);
  });

  test("ui facet exports only clean PascalCase names", async () => {
    const content = await barrelFor(await makeTempRoot(), "ui", {
      files: ["Globe.tsx", "AkanLogo.tsx", "Globe_Dynamic.tsx", "lowerStart.tsx"],
      dirs: ["Code", "badDir"],
      trigger: "Globe.tsx",
    });
    expect(content).toBe(`export * from "./AkanLogo";\nexport * from "./Code";\nexport * from "./Globe";\n`);
  });
});

//* The batches come from the index the dev server's watcher reads, which names files and never a folder.
const startDev = async (files: Record<string, string>) => {
  const root = await makeTempRoot();
  await Promise.all(Object.entries(files).map(([file, source]) => writeText(path.join(root, file), source)));
  const sync = new DevGeneratedIndexSync({ workspaceRoot: root });
  const index = new SourceMtimeIndex({ roots: [path.join(root, "apps/demo")] });
  await index.prime();
  const saved = async () => {
    const { changedFiles, errors } = await sync.syncForBatch(await index.collectChanges());
    expect(errors).toEqual([]);
    await index.absorb(changedFiles);
    return changedFiles.map((file) => path.relative(root, file).split(path.sep).join("/")).sort();
  };
  const read = async (file: string) => await readFile(path.join(root, file), "utf8").catch(() => null);
  return { root, saved, read };
};

const component = "export const Card = () => null;\n";

describe("DevGeneratedIndexSync module indexes", () => {
  test("a component file added to a module, a service or a scalar joins its index", async () => {
    const { root, saved, read } = await startDev({
      "apps/demo/lib/memo/memo.constant.ts": "export class Memo {}\n",
      "apps/demo/lib/memo/Memo.Unit.tsx": component,
      "apps/demo/lib/memo/index.ts": `import * as Unit from "./Memo.Unit";\n\nexport const Memo = { Unit };\n`,
      "apps/demo/lib/_mail/mail.service.ts": "export class MailService {}\n",
      "apps/demo/lib/__scalar/geo/geo.constant.ts": "export class Geo {}\n",
    });
    await writeText(path.join(root, "apps/demo/lib/memo/Memo.View.tsx"), component);
    await writeText(path.join(root, "apps/demo/lib/_mail/Mail.Zone.tsx"), component);
    await writeText(path.join(root, "apps/demo/lib/__scalar/geo/Geo.Unit.tsx"), component);

    expect(await saved()).toEqual([
      "apps/demo/lib/__scalar/geo/index.ts",
      "apps/demo/lib/_mail/index.ts",
      "apps/demo/lib/memo/index.ts",
    ]);
    expect(await read("apps/demo/lib/memo/index.ts")).toBe(
      `import * as Unit from "./Memo.Unit";\nimport * as View from "./Memo.View";\n\nexport const Memo = { Unit, View };\n`,
    );
    expect(await saved()).toEqual([]);
  });

  test("a deleted component file leaves the index, and the last one takes a generated index with it", async () => {
    const { root, saved, read } = await startDev({
      "apps/demo/lib/memo/Memo.Unit.tsx": component,
      "apps/demo/lib/memo/Memo.View.tsx": component,
      "apps/demo/lib/memo/index.ts": `import * as Unit from "./Memo.Unit";\nimport * as View from "./Memo.View";\n\nexport const Memo = { Unit, View };\n`,
    });
    await rm(path.join(root, "apps/demo/lib/memo/Memo.Unit.tsx"));
    expect(await saved()).toEqual(["apps/demo/lib/memo/index.ts"]);
    expect(await read("apps/demo/lib/memo/index.ts")).toBe(
      `import * as View from "./Memo.View";\n\nexport const Memo = { View };\n`,
    );

    await rm(path.join(root, "apps/demo/lib/memo/Memo.View.tsx"));
    expect(await saved()).toEqual(["apps/demo/lib/memo/index.ts"]);
    expect(await read("apps/demo/lib/memo/index.ts")).toBeNull();
  });

  test("an index a person wrote outlives the last component file", async () => {
    const written = "export const memoLimit = 3;\n";
    const { root, saved, read } = await startDev({
      "apps/demo/lib/memo/Memo.Unit.tsx": component,
      "apps/demo/lib/memo/index.ts": written,
    });
    await rm(path.join(root, "apps/demo/lib/memo/Memo.Unit.tsx"));
    expect(await saved()).toEqual([]);
    expect(await read("apps/demo/lib/memo/index.ts")).toBe(written);
  });

  test("a saved source file of another role writes nothing", async () => {
    const { root, saved } = await startDev({ "apps/demo/lib/memo/Memo.Unit.tsx": component });
    await writeText(path.join(root, "apps/demo/lib/memo/memo.service.ts"), "export class MemoService {}\n");
    await writeText(path.join(root, "apps/demo/lib/option.ts"), "export const option = {};\n");
    expect(await saved()).toEqual([]);
  });
});

describe("DevGeneratedIndexSync folders of a facet", () => {
  test("a folder is exported once it holds an index file, and no longer when that is gone", async () => {
    const { root, saved, read } = await startDev({ "apps/demo/ui/Card.tsx": component });
    await writeText(path.join(root, "apps/demo/ui/Tabs/Tabs.tsx"), component);
    await writeText(path.join(root, "apps/demo/common/locales/ko.ts"), "export const ko = {};\n");
    expect(await saved()).toEqual(["apps/demo/common/index.ts", "apps/demo/ui/index.ts"]);
    expect(await read("apps/demo/ui/index.ts")).toBe(`export * from "./Card";\n`);
    expect(await read("apps/demo/common/index.ts")).toBe("export {};\n");

    await writeText(path.join(root, "apps/demo/ui/Tabs/index.tsx"), `export { Card as Tabs } from "./Tabs";\n`);
    expect(await saved()).toEqual(["apps/demo/ui/index.ts"]);
    expect(await read("apps/demo/ui/index.ts")).toBe(`export * from "./Card";\nexport * from "./Tabs";\n`);

    await rm(path.join(root, "apps/demo/ui/Tabs/index.tsx"));
    expect(await saved()).toEqual(["apps/demo/ui/index.ts"]);
    expect(await read("apps/demo/ui/index.ts")).toBe(`export * from "./Card";\n`);
  });
});
