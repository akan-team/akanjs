import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createTsconfigPackageResolver } from "../transforms/barrelImportsPlugin";
import { GraphClientEntryDiscovery } from "./clientEntryDiscovery";

const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("GraphClientEntryDiscovery", () => {
  test("a walk an invalidation overtook answers its caller but leaves nothing stale for the next one", async () => {
    for (const yields of [0, 5, 10, 20, 40, 80]) {
      const dir = await mkdtemp(path.join(os.tmpdir(), "akan-discovery-"));
      dirs.push(dir);
      const file = (name: string) => path.join(dir, name);
      await Bun.write(file("S.tsx"), 'import "./A";\n');
      await Bun.write(file("A.tsx"), 'import "./B";\nimport "./D";\n');
      await Bun.write(file("B.tsx"), "export const b = 1;\n");
      await Bun.write(file("C.tsx"), '"use client";\nexport const C = () => null;\n');
      await Bun.write(file("D.tsx"), "export const d = 1;\n");
      const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
      expect(await discovery.discover([file("S.tsx")])).toEqual([]);

      await Bun.write(file("B.tsx"), 'import "./C";\nexport const b = 1;\n');
      await Bun.write(file("D.tsx"), "export const d = 2;\n");
      discovery.invalidate([file("D.tsx")]);
      const walk = discovery.discover([file("S.tsx")]);
      for (let tick = 0; tick < yields; tick++) await Promise.resolve();
      discovery.invalidate([file("B.tsx")]);
      await walk;
      expect(await discovery.discover([file("S.tsx")])).toEqual([file("C.tsx")]);
    }
  });

  const tempDir = async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "akan-discovery-"));
    dirs.push(dir);
    return (name: string) => path.join(dir, name);
  };

  test("what only a branch for the phone app draws is no entry of a page, and what stands beside it stays one", async () => {
    const file = await tempDir();
    await Bun.write(
      file("S.tsx"),
      [
        'import "./Aside";',
        'import { Phone } from "./Phone";',
        'import { Web } from "./Web";',
        'import { Both } from "./Both";',
        "export const S = () => {",
        '  if (process.env.AKAN_PUBLIC_RENDER_ENV !== "ssr") return <Phone><Both /></Phone>;',
        "  return <Web><Both /></Web>;",
        "};",
      ].join("\n"),
    );
    for (const name of ["Aside", "Phone", "Web", "Both"])
      await Bun.write(file(`${name}.tsx`), `"use client";\nexport const ${name} = () => null;\n`);
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("S.tsx")])).toEqual(
      ["Aside", "Both", "Web"].map((name) => file(`${name}.tsx`)),
    );
  });

  test("a bare import beside a branch for the phone app stays, however it is written", async () => {
    const file = await tempDir();
    await Bun.write(file("Aside.tsx"), '"use client";\nexport const Aside = () => null;\n');
    await Bun.write(file("web.ts"), "export const web = 1;\n");
    const branch = 'export const S = () => (process.env.AKAN_PUBLIC_RENDER_ENV === "ssr" ? web : null);\n';
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    for (const [index, bare] of [
      'import { web } from "./web";\nimport "./Aside";\n',
      'import { web } from "./web"; import "./Aside";\n',
      'import { web } from "./web";\nimport /* its styles */ "./Aside";\n',
      'import { web } from "./web";\nimport {} from "./Aside";\n',
    ].entries()) {
      await Bun.write(file(`S${index}.tsx`), bare + branch);
      expect([bare, await discovery.discover([file(`S${index}.tsx`)])]).toEqual([bare, [file("Aside.tsx")]]);
    }
  });

  test("a `.ts` file with a generic arrow function is read as TypeScript, not as JSX", async () => {
    const file = await tempDir();
    await Bun.write(file("Card.tsx"), '"use client";\nexport const Card = () => null;\n');
    await Bun.write(file("useOne.ts"), '"use client";\nexport const useOne = <T>(value: T) => value;\n');
    await Bun.write(
      file("parts.ts"),
      'import { Card } from "./Card";\nimport { useOne } from "./useOne";\nexport const parts = <T>(value: T) => [Card, useOne, value];\n',
    );
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("parts.ts")])).toEqual([file("Card.tsx")]);
  });

  test("an entry moved into a folder, or to another extension, is found once the move is invalidated", async () => {
    const file = await tempDir();
    await Bun.write(file("S.tsx"), 'import "./ui/Chart";\nimport "./ui/Card";\n');
    await Bun.write(file("ui/Chart.tsx"), '"use client";\nexport const Chart = () => null;\n');
    await Bun.write(file("ui/Card.tsx"), '"use client";\nexport const Card = () => null;\n');
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("S.tsx")])).toEqual([file("ui/Card.tsx"), file("ui/Chart.tsx")]);

    await rm(file("ui/Chart.tsx"));
    await Bun.write(file("ui/Chart/index.tsx"), '"use client";\nexport const Chart = () => null;\n');
    await rm(file("ui/Card.tsx"));
    await Bun.write(file("ui/Card.ts"), '"use client";\nexport const Card = () => null;\n');
    discovery.invalidate([file("ui/Chart.tsx"), file("ui/Chart/index.tsx"), file("ui/Card.tsx"), file("ui/Card.ts")]);
    expect(await discovery.discover([file("S.tsx")])).toEqual([file("ui/Card.ts"), file("ui/Chart/index.tsx")]);
  });

  test("an export moved into a client file of a barrel is found through the importer that names it", async () => {
    const file = await tempDir();
    await Bun.write(file("ui/index.ts"), 'export * from "./Foo";\nexport * from "./Other";\n');
    await Bun.write(file("ui/Foo.tsx"), "export const Foo = 1;\nexport const Bar = () => null;\n");
    await Bun.write(file("ui/Other.tsx"), '"use client";\nexport const Other = () => null;\n');
    await Bun.write(file("S.tsx"), 'import { Bar } from "@demo/ui";\nexport const s = Bar;\n');
    const resolvePackage = async (pkgName: string) => {
      const leaf = pkgName === "@demo/ui" ? "index.ts" : `${pkgName.slice("@demo/ui/".length)}.tsx`;
      return { pkgName, entryFile: file(`ui/${leaf}`), pkgDir: file("ui") };
    };
    const discovery = new GraphClientEntryDiscovery({ barrelImports: ["@demo/ui"] }, resolvePackage as never);
    expect(await discovery.discover([file("S.tsx")])).toEqual([]);

    await Bun.write(file("ui/Foo.tsx"), "export const Foo = 1;\n");
    await Bun.write(
      file("ui/Other.tsx"),
      '"use client";\nexport const Other = () => null;\nexport const Bar = () => null;\n',
    );
    discovery.invalidate([file("ui/Foo.tsx"), file("ui/Other.tsx")]);
    expect(await discovery.discover([file("S.tsx")])).toEqual([file("ui/Other.tsx")]);
  });

  test("the server modules read between an export's move and the next walk do not outlive that walk", async () => {
    const file = await tempDir();
    await Bun.write(file("ui/index.ts"), 'export * from "./Foo";\nexport * from "./Other";\n');
    await Bun.write(file("ui/Foo.tsx"), "export const Foo = 1;\nexport const Bar = 2;\n");
    await Bun.write(file("ui/Other.tsx"), "export const Other = 3;\n");
    await Bun.write(file("S.tsx"), 'import { Bar } from "@demo/ui";\nexport const s = Bar;\n');
    const resolvePackage = async (pkgName: string) => {
      const leaf = pkgName === "@demo/ui" ? "index.ts" : `${pkgName.slice("@demo/ui/".length)}.tsx`;
      return { pkgName, entryFile: file(`ui/${leaf}`), pkgDir: file("ui") };
    };
    const discovery = new GraphClientEntryDiscovery({ barrelImports: ["@demo/ui"] }, resolvePackage as never);
    expect(await discovery.serverModules([file("S.tsx")])).toEqual([file("S.tsx"), file("ui/Foo.tsx")]);

    await Bun.write(file("ui/Foo.tsx"), "export const Foo = 1;\n");
    await Bun.write(file("ui/Other.tsx"), "export const Other = 3;\nexport const Bar = 2;\n");
    discovery.invalidate([file("ui/Foo.tsx"), file("ui/Other.tsx")]);
    await discovery.serverModules([file("S.tsx")]);
    await discovery.discover([file("S.tsx")]);
    expect(await discovery.serverModules([file("S.tsx")])).toEqual([file("S.tsx"), file("ui/Other.tsx")]);
  });

  test("a resolution still in flight when its target appears is not what the next walk reads", async () => {
    const file = await tempDir();
    await Bun.write(file("S.tsx"), 'import "./B";\n');
    await Bun.write(file("B.tsx"), 'import "@demo/C";\nexport const b = 1;\n');
    const gate = Promise.withResolvers<void>();
    const seen = Promise.withResolvers<void>();
    let calls = 0;
    const resolvePackage = async () => {
      calls += 1;
      const exists = await Bun.file(file("C.tsx")).exists();
      if (calls === 1) {
        seen.resolve();
        await gate.promise;
      }
      return exists ? { entryFile: file("C.tsx") } : null;
    };
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, resolvePackage as never);
    const walk = discovery.discover([file("S.tsx")]);
    await seen.promise;
    await Bun.write(file("C.tsx"), '"use client";\nexport const C = () => null;\n');
    discovery.invalidate([file("C.tsx")]);
    gate.resolve();
    await walk;
    expect(await discovery.discover([file("S.tsx")])).toEqual([file("C.tsx")]);
  });

  test("every module of nested import cycles reaches what the cycles lead to, whichever one is asked first", async () => {
    const file = await tempDir();
    const imports: Record<string, string[]> = {
      A: ["B", "Left"],
      B: ["C"],
      C: ["A", "D"],
      D: ["E"],
      E: ["D", "Right"],
      F: ["E"],
      G: ["Left"],
    };
    for (const [name, targets] of Object.entries(imports))
      await Bun.write(
        file(`${name}.tsx`),
        `${targets.map((target) => `import { ${target} } from "./${target}";\n`).join("")}export const ${name} = () => [${targets.join(", ")}];\n`,
      );
    for (const name of ["Left", "Right"])
      await Bun.write(file(`${name}.tsx`), `"use client";\nexport const ${name} = () => null;\n`);
    const expected: Record<string, string[]> = {
      A: ["Left", "Right"],
      B: ["Left", "Right"],
      C: ["Left", "Right"],
      D: ["Right"],
      E: ["Right"],
      F: ["Right"],
      G: ["Left"],
    };
    const names = Object.keys(imports);
    for (const first of names.keys()) {
      const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never, {
        byExport: true,
      });
      for (const name of [...names.slice(first), ...names.slice(0, first)])
        expect([name, await discovery.discoverRendered([file(`${name}.tsx`)])]).toEqual([
          name,
          (expected[name] ?? []).map((entry) => file(`${entry}.tsx`)),
        ]);
    }
  });

  test("a dense import cycle is walked once per file: once per path, the walk would never end", async () => {
    const file = await tempDir();
    const names = Array.from({ length: 12 }, (_, idx) => `M${idx}.tsx`);
    for (const name of names)
      await Bun.write(file(name), names.map((other) => `import "./${other.replace(".tsx", "")}";\n`).join(""));
    await Bun.write(file("C.tsx"), '"use client";\nexport const C = () => null;\n');
    await Bun.write(
      file("M11.tsx"),
      `${names.map((other) => `import "./${other.replace(".tsx", "")}";\n`).join("")}import "./C";\n`,
    );
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("M0.tsx")])).toEqual([file("C.tsx")]);
    expect(await discovery.discover([file("M5.tsx")])).toEqual([file("C.tsx")]);
  });

  test("a root layout importing System by its file under a tsconfig wildcard reaches System's client entries", async () => {
    const file = await tempDir();
    const workspaceRoot = path.dirname(file("x"));
    await Bun.write(
      file("pkgs/akanjs/ui/System/index.tsx"),
      'import SSR from "./SSR";\nexport const System = { SSR };\n',
    );
    await Bun.write(
      file("pkgs/akanjs/ui/System/SSR.tsx"),
      'import { ClientWrapper } from "./Client";\nexport default ClientWrapper;\n',
    );
    await Bun.write(
      file("pkgs/akanjs/ui/System/Client.tsx"),
      '"use client";\nexport const ClientWrapper = () => null;\n',
    );
    await Bun.write(
      file("root/__root_layout.tsx"),
      'import { System } from "akanjs/ui/System/index.tsx";\nexport default System;\n',
    );
    const resolvePackage = await createTsconfigPackageResolver({
      workspace: { workspaceRoot },
      getTsConfig: async () => ({ compilerOptions: { paths: { "akanjs/ui/*": ["./pkgs/akanjs/ui/*"] } } }),
    } as never);
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, resolvePackage);
    expect(await discovery.discover([file("root/__root_layout.tsx")])).toEqual([
      file("pkgs/akanjs/ui/System/Client.tsx"),
    ]);
  });

  test("a file walked inside an import cycle keeps no partial result for a walk that starts at it", async () => {
    const file = await tempDir();
    await Bun.write(file("A.tsx"), 'import "./B";\nimport "./C";\n');
    await Bun.write(file("B.tsx"), 'import "./A";\n');
    await Bun.write(file("C.tsx"), '"use client";\nexport const C = () => null;\n');
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("A.tsx")])).toEqual([file("C.tsx")]);
    expect(await discovery.discover([file("B.tsx")])).toEqual([file("C.tsx")]);
  });

  test("a file walked with its imports swapped or dropped keeps that walk's answer out of every other walk", async () => {
    const file = await tempDir();
    await Bun.write(file("Layout.tsx"), 'import "./Both";\n');
    await Bun.write(file("Page.tsx"), 'import "./Layout";\n');
    await Bun.write(file("Both.tsx"), 'import "./Server";\nimport "./Browser";\n');
    await Bun.write(file("Server.tsx"), 'import "./S";\n');
    await Bun.write(file("Browser.tsx"), '"use client";\nexport const Browser = () => null;\n');
    await Bun.write(file("S.tsx"), '"use client";\nexport const S = () => null;\n');
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    const importsAs = new Map([[file("Layout.tsx"), new Map([["./Both", "./Server"]])]]);

    expect(await discovery.discover([file("Page.tsx")])).toEqual([file("Browser.tsx"), file("S.tsx")]);
    expect(await discovery.discover([file("Page.tsx")], { importsAs })).toEqual([file("S.tsx")]);
    expect(await discovery.discover([file("Layout.tsx")], { importsAs })).toEqual([file("S.tsx")]);
    expect(await discovery.discover([file("Page.tsx")])).toEqual([file("Browser.tsx"), file("S.tsx")]);
    const dropped = new Map([[file("Both.tsx"), new Map([["./Browser", null]])]]);
    expect(await discovery.discover([file("Page.tsx")], { importsAs: dropped })).toEqual([file("S.tsx")]);

    const fresh = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await fresh.discover([file("Page.tsx")], { importsAs })).toEqual([file("S.tsx")]);
    expect(await fresh.discover([file("Page.tsx")])).toEqual([file("Browser.tsx"), file("S.tsx")]);
    expect(await fresh.discover([file("Layout.tsx")])).toEqual([file("Browser.tsx"), file("S.tsx")]);

    await Bun.write(file("Server.tsx"), "export const server = 1;\n");
    fresh.invalidate([file("Server.tsx")]);
    expect(await fresh.discover([file("Page.tsx")], { importsAs })).toEqual([]);
  });

  test("the server modules of a walk are every file it reads before a client entry, with the same imports swapped or dropped", async () => {
    const file = await tempDir();
    await Bun.write(file("Page.tsx"), 'import "./Layout";\nimport "./Card";\n');
    await Bun.write(file("Layout.tsx"), 'import "./Registry";\nimport "./Helper";\n');
    await Bun.write(file("Helper.ts"), 'import "./Page";\nexport const helper = 1;\n');
    await Bun.write(file("Registry.ts"), 'import "./Reference";\n');
    await Bun.write(file("Reference.ts"), '"use client";\nexport const reference = "memo";\n');
    await Bun.write(file("Card.tsx"), '"use client";\nimport "./Inner";\nexport const Card = () => null;\n');
    await Bun.write(file("Inner.ts"), "export const inner = 1;\n");
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    const names = (files: string[]) => files.map((each) => path.basename(each));

    expect(names(await discovery.serverModules([file("Page.tsx")]))).toEqual([
      "Helper.ts",
      "Layout.tsx",
      "Page.tsx",
      "Registry.ts",
    ]);
    const dropped = new Map([[file("Layout.tsx"), new Map([["./Registry", null]])]]);
    expect(names(await discovery.serverModules([file("Page.tsx")], { importsAs: dropped }))).toEqual([
      "Helper.ts",
      "Layout.tsx",
      "Page.tsx",
    ]);
    expect(names(await discovery.serverModules([file("Card.tsx")]))).toEqual([]);
  });

  test("a client file exporting only hooks is no entry of a server graph that imports it, one with a component still is", async () => {
    const file = await tempDir();
    await Bun.write(file("Layout.tsx"), 'import "./store";\nimport "./Panel";\n');
    await Bun.write(
      file("store.ts"),
      'import { useForm } from "./useForm";\nimport { useEffect } from "./reactHooks";\nimport "./useMixed";\nexport const st = { useForm, useEffect };\n',
    );
    await Bun.write(
      file("useForm.ts"),
      '"use client";\nimport "./Inner";\nexport interface FormShape {}\nexport const useForm = () => null;\nexport function useOther() {}\n',
    );
    await Bun.write(file("reactHooks.ts"), '"use client";\nexport { useContext, useEffect } from "react";\n');
    await Bun.write(
      file("useMixed.ts"),
      '"use client";\nexport const useMixed = () => null;\nexport const Mixed = () => null;\n',
    );
    await Bun.write(file("Inner.tsx"), '"use client";\nexport const Inner = () => null;\n');
    await Bun.write(
      file("Panel.tsx"),
      '"use client";\nimport { useForm } from "./useForm";\nexport const Panel = () => useForm();\n',
    );
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("Layout.tsx")])).toEqual([file("Panel.tsx"), file("useMixed.ts")]);
  });

  test("a client file with a default export or a star re-export stays an entry", async () => {
    const file = await tempDir();
    await Bun.write(file("S.tsx"), 'import "./A";\nimport "./B";\nimport "./C";\nimport "./D";\n');
    await Bun.write(file("A.ts"), '"use client";\nexport default function useA() {}\n');
    await Bun.write(file("D.ts"), '"use client";export{useB}from"./B";export*from"./C";');
    await Bun.write(file("B.ts"), '"use client";\nexport * from "./C";\nexport const useB = () => null;\n');
    await Bun.write(file("C.ts"), '"use client";\nexport const C = () => null;\n');
    const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
    expect(await discovery.discover([file("S.tsx")])).toEqual(["A", "B", "C", "D"].map((name) => file(`${name}.ts`)));
  });

  test("a page writing out an object's part reaches only that part's file under a route runtime, until the object moves it", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "akan-discovery-")));
    dirs.push(dir);
    const file = (name: string) => path.join(dir, name);
    await Bun.write(
      file("lib/memo/index.ts"),
      'import * as Template from "./Memo.Template";\nimport * as Zone from "./Memo.Zone";\nexport const Memo = { Template, Zone };\n',
    );
    for (const part of ["Template", "Zone", "Panel"])
      await Bun.write(file(`lib/memo/Memo.${part}.tsx`), '"use client";\nexport const View = () => null;\n');
    await Bun.write(
      file("S.tsx"),
      'import { Memo } from "./lib/memo";\nexport const Page = () => <Memo.Zone.View />;\n',
    );
    const discoveryOf = (options?: { packageRoot: string }) =>
      new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never, options);
    const route = discoveryOf({ packageRoot: dir });

    expect(await discoveryOf().discover([file("S.tsx")])).toEqual([
      file("lib/memo/Memo.Template.tsx"),
      file("lib/memo/Memo.Zone.tsx"),
    ]);
    expect(await route.discover([file("S.tsx")])).toEqual([file("lib/memo/Memo.Zone.tsx")]);

    await Bun.write(
      file("lib/memo/index.ts"),
      'import * as Template from "./Memo.Template";\nimport * as Zone from "./Memo.Panel";\nexport const Memo = { Template, Zone };\n',
    );
    route.invalidate([file("lib/memo/index.ts")]);
    expect(await route.discover([file("S.tsx")])).toEqual([file("lib/memo/Memo.Panel.tsx")]);
  });

  describe("read by export", () => {
    const byExport = () =>
      new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never, { byExport: true });
    const client = (name: string) => `"use client";\nexport const ${name} = () => null;\n`;
    const writeView = async (file: (name: string) => string) => {
      for (const name of ["Remove", "Chart", "Editor", "Panel", "Badge"])
        await Bun.write(file(`ui/${name}.tsx`), client(name));
      await Bun.write(
        file("Memo.View.tsx"),
        [
          'import { Badge } from "./ui/Badge";',
          'import { Chart } from "./ui/Chart";',
          'import { Remove } from "./ui/Remove";',
          "const Title = () => <Badge />;",
          "export const General = () => [<Title />, <Remove />];",
          "export const Stats = () => <Chart />;",
          'export const Rich = async () => (await import("./ui/Editor")).Editor;',
          "",
        ].join("\n"),
      );
    };

    test("a route reaches the client files of the export its page names, not of the whole server file", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(file("general.tsx"), 'import { General } from "./Memo.View";\nexport default General;\n');
      await Bun.write(file("stats.tsx"), 'import { Stats as S } from "./Memo.View";\nexport default () => <S />;\n');
      await Bun.write(file("rich.tsx"), 'import * as View from "./Memo.View";\nexport default View.Rich;\n');
      await Bun.write(file("all.tsx"), 'import * as View from "./Memo.View";\nexport default () => View;\n');
      const discovery = byExport();
      const whole = ["Badge", "Chart", "Editor", "Remove"].map((name) => file(`ui/${name}.tsx`));

      expect(await discovery.discover([file("general.tsx")])).toEqual(whole);
      expect(await discovery.discoverRendered([file("general.tsx")])).toEqual([
        file("ui/Badge.tsx"),
        file("ui/Remove.tsx"),
      ]);
      expect(await discovery.discoverRendered([file("stats.tsx")])).toEqual([file("ui/Chart.tsx")]);
      expect(await discovery.discoverRendered([file("rich.tsx")])).toEqual([file("ui/Editor.tsx")]);
      expect(await discovery.discoverRendered([file("all.tsx")])).toEqual(whole);
    });

    test("each entry comes with the exports the route's server files ask of it, and with none named when one asks for the file", async () => {
      const file = await tempDir();
      const pair = file("ui/Pair.tsx");
      await Bun.write(pair, `${client("A")}export const B = () => null;\nexport const C = () => null;\n`);
      await Bun.write(file("a.tsx"), 'import { A } from "./ui/Pair";\nexport default () => <A />;\n');
      await Bun.write(
        file("ab.tsx"),
        'import { A } from "./ui/Pair";\nimport { B as Bee } from "./ui/Pair";\nexport default () => [A, Bee];\n',
      );
      await Bun.write(file("all.tsx"), 'import * as Pair from "./ui/Pair";\nexport default () => Pair;\n');
      const discovery = byExport();

      expect(await discovery.discoverAsked([file("a.tsx")])).toEqual(new Map([[pair, ["A"]]]));
      expect(await discovery.discoverAsked([file("ab.tsx")])).toEqual(new Map([[pair, ["A", "B"]]]));
      expect(await discovery.discoverAsked([file("all.tsx")])).toEqual(new Map([[pair, null]]));
      expect(await discovery.discoverAsked([file("a.tsx"), file("all.tsx")])).toEqual(new Map([[pair, null]]));
      const whole = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);
      expect(await whole.discoverAsked([file("a.tsx")])).toEqual(new Map([[pair, null]]));
    });

    test("a second route asking the same export gets the same answer, and a saved file is read again", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(file("stats.tsx"), 'import { Stats } from "./Memo.View";\nexport default Stats;\n');
      await Bun.write(file("board.tsx"), 'import { Stats } from "./Memo.View";\nexport default () => <Stats />;\n');
      const discovery = byExport();

      expect(await discovery.discoverRendered([file("stats.tsx")])).toEqual([file("ui/Chart.tsx")]);
      expect(await discovery.discoverRendered([file("board.tsx")])).toEqual([file("ui/Chart.tsx")]);

      await Bun.write(
        file("Memo.View.tsx"),
        'import { Panel } from "./ui/Panel";\nexport const Stats = () => <Panel />;\n',
      );
      discovery.invalidate([file("Memo.View.tsx")]);
      expect(await discovery.discoverRendered([file("board.tsx")])).toEqual([file("ui/Panel.tsx")]);
    });

    test("without the setting, a route reaches what the whole server file imports", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(file("stats.tsx"), 'import { Stats } from "./Memo.View";\nexport default Stats;\n');
      const discovery = new GraphClientEntryDiscovery({ barrelImports: [] }, (async () => null) as never);

      expect(await discovery.discoverRendered([file("stats.tsx")])).toEqual(
        ["Badge", "Chart", "Editor", "Remove"].map((name) => file(`ui/${name}.tsx`)),
      );
    });

    test("a client file registered by a top-level statement is reached by every route evaluating the module", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(file("registry.ts"), "export const parts: unknown[] = [];\n");
      await Bun.write(
        file("Memo.Zone.tsx"),
        [
          'import { parts } from "./registry";',
          'import { Chart } from "./ui/Chart";',
          'import { Panel } from "./ui/Panel";',
          "parts.push(Panel);",
          "export const Stats = () => <Chart />;",
          "export const Plain = () => null;",
          "",
        ].join("\n"),
      );
      await Bun.write(file("plain.tsx"), 'import { Plain } from "./Memo.Zone";\nexport default Plain;\n');

      expect(await byExport().discoverRendered([file("plain.tsx")])).toEqual([file("ui/Panel.tsx")]);
    });

    test("a name asked through `export *` is followed into the file that holds it, and an unknown name takes the whole file", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(file("index.ts"), 'export * from "./Memo.View";\nexport * from "./other";\n');
      await Bun.write(file("other.tsx"), 'import { Panel } from "./ui/Panel";\nexport const Side = () => <Panel />;\n');
      await Bun.write(
        file("legacy.js"),
        'const { Panel } = require("./ui/Panel");\nmodule.exports = { Old: Panel };\n',
      );
      await Bun.write(file("stats.tsx"), 'import { Stats } from "./index";\nexport default Stats;\n');
      await Bun.write(file("old.tsx"), 'import { Old } from "./legacy";\nexport default Old;\n');
      const discovery = byExport();

      expect(await discovery.discoverRendered([file("stats.tsx")])).toEqual([file("ui/Chart.tsx")]);
      expect(await discovery.discoverRendered([file("old.tsx")])).toEqual([file("ui/Panel.tsx")]);
    });

    test("an import swapped or dropped for the walk is swapped or dropped by export too", async () => {
      const file = await tempDir();
      await writeView(file);
      await Bun.write(
        file("Shell.tsx"),
        'import { Panel } from "./ui/Panel";\nexport const General = () => <Panel />;\n',
      );
      await Bun.write(
        file("page.tsx"),
        'import { General } from "./Memo.View";\nimport { Chart } from "./ui/Chart";\nexport default () => [<General />, <Chart />];\n',
      );
      const discovery = byExport();
      const importsAs = new Map([
        [
          file("page.tsx"),
          new Map<string, string | null>([
            ["./Memo.View", "./Shell"],
            ["./ui/Chart", null],
          ]),
        ],
      ]);

      expect(await discovery.discoverRendered([file("page.tsx")], { importsAs })).toEqual([file("ui/Panel.tsx")]);
      expect(await discovery.discoverRendered([file("page.tsx")])).toEqual(
        ["Badge", "Chart", "Remove"].map((name) => file(`ui/${name}.tsx`)),
      );
    });
  });

  test("a page naming a part of the object a wrapper copies in reaches that part's file and none of the wrapper's own, until the copied object or its barrel moves it", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "akan-discovery-")));
    dirs.push(dir);
    const file = (name: string) => path.join(dir, name);
    const client = (name: string) => `"use client";\nexport const ${name} = () => null;\n`;
    const fieldIndex = (text: string) =>
      `import { Text } from "./${text}";\nexport const Field = Object.assign(() => null, { Text });\n`;
    const wrapper = [
      'import { memo } from "react";',
      'import { Field as BaseField } from "@demo/ui";',
      'import { Editor } from "./Editor";',
      "const Rich = memo(() => <Editor />);",
      "export const Field = Object.assign(() => null, BaseField, { Rich });",
    ].join("\n");
    const pageOf = (wrap: string, member: string) =>
      `import { Field } from "./wrap/${wrap}";\nexport const Page = () => <Field.${member} />;\n`;
    await Bun.write(file("ui/index.ts"), 'export * from "./Field";\n');
    await Bun.write(file("ui/Field/index.tsx"), fieldIndex("Text"));
    await Bun.write(file("ui/FieldNext/index.tsx"), fieldIndex("TextLast"));
    for (const text of ["Field/Text", "Field/TextNext", "FieldNext/TextLast"])
      await Bun.write(file(`ui/${text}.tsx`), client("Text"));
    await Bun.write(file("wrap/Field.tsx"), wrapper);
    await Bun.write(file("wrap/ClientField.tsx"), `"use client";\n${wrapper}`);
    await Bun.write(file("wrap/Editor.tsx"), client("Editor"));
    await Bun.write(file("Text.tsx"), pageOf("Field", "Text"));
    await Bun.write(file("Rich.tsx"), pageOf("Field", "Rich"));
    await Bun.write(file("ClientText.tsx"), pageOf("ClientField", "Text"));
    await Bun.write(file("ClientRich.tsx"), pageOf("ClientField", "Rich"));
    const entries: Record<string, string> = {
      "@demo/ui": "ui/index.ts",
      "@demo/ui/Field": "ui/Field/index.tsx",
      "@demo/ui/FieldNext": "ui/FieldNext/index.tsx",
    };
    const resolvePackage = async (pkgName: string) => {
      const entry = entries[pkgName];
      return entry ? { pkgName, entryFile: file(entry), pkgDir: file("ui") } : null;
    };
    const route = new GraphClientEntryDiscovery({ barrelImports: ["@demo/ui"] }, resolvePackage as never, {
      packageRoot: dir,
    });

    expect(await route.discover([file("Text.tsx")])).toEqual([file("ui/Field/Text.tsx")]);
    expect(await route.discover([file("Rich.tsx")])).toEqual([file("ui/Field/Text.tsx"), file("wrap/Editor.tsx")]);
    expect(await route.discover([file("ClientText.tsx")])).toEqual([file("ui/Field/Text.tsx")]);
    expect(await route.discover([file("ClientRich.tsx")])).toEqual([file("wrap/ClientField.tsx")]);

    await Bun.write(file("ui/Field/index.tsx"), fieldIndex("TextNext"));
    route.invalidate([file("ui/Field/index.tsx")]);
    expect(await route.discover([file("Text.tsx")])).toEqual([file("ui/Field/TextNext.tsx")]);

    await Bun.write(file("ui/index.ts"), 'export * from "./FieldNext";\n');
    route.invalidate([file("ui/index.ts")]);
    expect(await route.discover([file("Text.tsx")])).toEqual([file("ui/FieldNext/TextLast.tsx")]);
  });
});
