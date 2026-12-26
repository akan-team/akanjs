import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { BarrelAnalyzer } from "./barrelAnalyzer";

const makeTempRoot = tempDirs("akan-barrel-");

const exportsOf = async (files: Record<string, string>) => {
  const dir = await makeTempRoot();
  await Promise.all(Object.entries(files).map(([file, source]) => writeText(path.join(dir, file), source)));
  const analyzer = new BarrelAnalyzer({
    resolvePackage: async () => ({ pkgName: "@apps/demo/ui", entryFile: path.join(dir, "index.ts"), pkgDir: dir }),
  });
  return Object.fromEntries((await analyzer.analyze("@apps/demo/ui")) ?? []);
};

describe("BarrelAnalyzer — names exported under another name", () => {
  test("a list without `from` is imported by the name it exports", async () => {
    expect(
      await exportsOf({
        "index.ts": `export * from "./Badge";\nexport * from "./Tabs";\n`,
        "Badge.tsx": `const BadgeRoot = () => null;\nexport { BadgeRoot as Badge };\n`,
        "Tabs.tsx": `import { Tabs as BaseTabs } from "./base";\nexport const TabParts = 1;\nexport { BaseTabs as Tabs };\n`,
        "base.tsx": `export const Tabs = 1;\n`,
      }),
    ).toEqual({
      Badge: { subpath: "@apps/demo/ui/Badge", originalName: "Badge" },
      TabParts: { subpath: "@apps/demo/ui/Tabs", originalName: "TabParts" },
      Tabs: { subpath: "@apps/demo/ui/Tabs", originalName: "Tabs" },
    });
  });

  test("a list with `from` is imported by the name its file exports", async () => {
    expect(
      await exportsOf({
        "index.ts": `export { Root as Card, type CardProps, Title } from "./Card";\nexport * as parts from "./Card";\n`,
        "Card.tsx": `const Heading = 1;\nexport const Root = 1;\nexport { Heading as Title };\nexport interface CardProps {}\n`,
      }),
    ).toEqual({
      Card: { subpath: "@apps/demo/ui/Card", originalName: "Root" },
      Title: { subpath: "@apps/demo/ui/Card", originalName: "Title" },
      parts: { subpath: "@apps/demo/ui/Card", originalName: "parts", namespace: true },
    });
  });
});

describe("BarrelAnalyzer — forms of a re-export", () => {
  test("a minified entry is followed to the files behind it", async () => {
    expect(
      await exportsOf({
        "index.ts": `export{a as Card}from"./Card";export*from"./Tabs";`,
        "Card.tsx": `export const a = 1;\n`,
        "Tabs.tsx": `export const Tabs = 1;\n`,
      }),
    ).toEqual({
      Card: { subpath: "@apps/demo/ui/Card", originalName: "a" },
      Tabs: { subpath: "@apps/demo/ui/Tabs", originalName: "Tabs" },
    });
  });

  test("a star of types brings no name a value import could take", async () => {
    expect(
      await exportsOf({
        "index.ts": `export type * from "./types";\nexport * from "./Card";\n`,
        "types.ts": `export const Card = 0;\nexport const helper = 1;\n`,
        "Card.tsx": `export const Card = 1;\n`,
      }),
    ).toEqual({ Card: { subpath: "@apps/demo/ui/Card", originalName: "Card" } });
  });
});

describe("BarrelAnalyzer — text that only looks like an export", () => {
  test("a re-export inside a comment or a string is not followed", async () => {
    expect(
      await exportsOf({
        "index.ts": `export * from "./Panel";\n`,
        "Panel/index.tsx": `/*\nexport * from "./PanelOld";\nexport { Drawer } from "./PanelOld";\n*/\nexport * from "./PanelNew";\nexport const sample = \`\nexport * from "./PanelOld";\n\`;\n`,
        "Panel/PanelOld.tsx": `export const Panel = 1;\nexport const Drawer = 1;\nexport const Retired = 1;\n`,
        "Panel/PanelNew.tsx": `export const Panel = 2;\nexport const Drawer = 2;\n`,
      }),
    ).toEqual({
      sample: { subpath: "@apps/demo/ui/Panel", originalName: "sample" },
      Panel: { subpath: "@apps/demo/ui/Panel/PanelNew", originalName: "Panel" },
      Drawer: { subpath: "@apps/demo/ui/Panel/PanelNew", originalName: "Drawer" },
    });
  });

  test("a comment inside a list hides none of its names", async () => {
    expect(
      await exportsOf({
        "index.ts": `export {\n  // the {old} name\n  Root as Card,\n  Title, /* kept */\n} from "./Card";\n`,
        "Card.tsx": `export const Root = 1;\nexport const Title = 1;\n`,
      }),
    ).toEqual({
      Card: { subpath: "@apps/demo/ui/Card", originalName: "Root" },
      Title: { subpath: "@apps/demo/ui/Card", originalName: "Title" },
    });
  });
});
