import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { StartOpenings } from "./startOpenings";

const makeTempRoot = tempDirs("akan-start-openings-");
const readOf = async (
  files: Record<string, string>,
  asked: Record<string, string[] | null>,
  evaluated: string[] = [],
) => {
  const root = await makeTempRoot();
  for (const [name, source] of Object.entries(files)) await write(path.join(root, name), source);
  const openings = new StartOpenings({
    resolve: async (specifier, fromDir) => {
      const file = specifier.startsWith(".")
        ? path.join(fromDir, specifier)
        : path.join(root, "node_modules", specifier);
      for (const extension of [".tsx", ".ts", ".js", "/index.ts"])
        if (await Bun.file(`${file}${extension}`).exists()) return `${file}${extension}`;
      return null;
    },
  });
  const at = (name: string) => path.join(root, name);
  const opened = await openings.openedBy(
    new Map(Object.entries(asked).map(([name, names]) => [at(name), names])),
    evaluated.map(at),
  );
  const named = (found: Iterable<string>) =>
    [...found].map((file) => path.relative(root, file).replaceAll("\\", "/")).sort();
  return { opened: named(opened), unread: named(openings.unread.keys()) };
};
const openedOf = async (...input: Parameters<typeof readOf>) => (await readOf(...input)).opened;

describe("StartOpenings", () => {
  test("follows what a page draws across files, barrels and late parts, to every file opened on the way", async () => {
    const files = {
      "Layout.tsx": `"use client"; import { Agent } from "./kit"; export const Layout = () => <main><Agent.Chat /></main>;`,
      "kit/index.ts": `export * from "./agent";`,
      "kit/agent.ts": `import { Chat } from "./late"; export const Agent = { Chat };`,
      "kit/late.tsx": `export const Chat = lazy(() => import("./Chat"), { ssr: false });`,
      "kit/Chat.tsx": `import { Body } from "./Body"; export default () => { useVoice(); return <Body />; }; const useVoice = () => { useEffect(() => { void import("./voice"); }, []); };`,
      "kit/Body.tsx": `export const Body = () => <button onClick={() => import("./sheet")} />;`,
      "kit/voice.ts": "export const start = 1;",
      "kit/sheet.ts": "export default 1;",
    };
    expect(await openedOf(files, { "Layout.tsx": ["Layout"] })).toEqual(["kit/Chat.tsx", "kit/voice.ts"]);
  });

  test("asks only the exports a page draws, and every one when they are not known", async () => {
    const files = {
      "Parts.tsx": `export const One = lazy(() => import("./One")); export const Two = lazy(() => import("./Two"));`,
      "One.tsx": "export default () => null;",
      "Two.tsx": "export default () => null;",
    };
    expect(await openedOf(files, { "Parts.tsx": ["One"] })).toEqual(["One.tsx"]);
    expect(await openedOf(files, { "Parts.tsx": null })).toEqual(["One.tsx", "Two.tsx"]);
    expect(await openedOf(files, { "Parts.tsx": [] })).toEqual([]);
  });

  test("counts what a loaded module opens as it is evaluated, and nothing a package does on its own", async () => {
    const files = {
      "Page.tsx": `import { Editor } from "editor"; export const Page = () => <Editor />;`,
      "early.ts": `void import("./polyfill");`,
      "polyfill.ts": "export {};",
      "node_modules/editor.js": `export const Editor = () => { useEffect(() => { void import("./grammar"); }); };`,
      "node_modules/grammar.js": "export {};",
    };
    expect(await openedOf(files, { "Page.tsx": ["Page"] }, ["early.ts"])).toEqual(["polyfill.ts"]);
  });

  test("ends on a component that draws itself, alone or through another", async () => {
    const files = {
      "Tree.tsx": `export const Tree = () => <ul>{rows.map(() => <Tree />)}<Leaf /></ul>; const Leaf = () => <><Tree /><Late /></>; const Late = lazy(() => import("./Late"));`,
      "Late.tsx": "export default () => null;",
    };
    expect(await openedOf(files, { "Tree.tsx": ["Tree"] })).toEqual(["Late.tsx"]);
  });

  test("ends on names that each stand for a member of the other", async () => {
    const files = {
      "One.tsx": `import { Two } from "./Two"; export const One = Two.a; export const Here = There.a; const There = Here.b;`,
      "Two.tsx": `import { One } from "./One"; export const Two = One.b;`,
    };
    expect(await readOf(files, { "One.tsx": null })).toEqual({ opened: [], unread: [] });
  });

  test("a file it cannot read costs that file's parts and nothing else", async () => {
    const files = {
      "Page.tsx": `import { Deep } from "./Deep"; import { Torn } from "./Torn"; export const Page = () => <><Deep /><Torn /><Late /></>; const Late = lazy(() => import("./Late"));`,
      "Deep.tsx": `export const Deep = lazy(() => import("./Late")); export const sum = ${"1+".repeat(200_000)}1;`,
      "Torn.tsx": `export const Torn = lazy(() => import("./Other")); export const = <div {{ ((( ;`,
      "Late.tsx": "export default () => null;",
      "Other.tsx": "export default () => null;",
    };
    const asked = { "Page.tsx": ["Page"], "Gone.tsx": ["Gone"] };
    expect(await readOf(files, asked)).toEqual({
      opened: ["Late.tsx", "Other.tsx"],
      unread: ["Deep.tsx", "Gone.tsx"],
    });
  });

  test("ends on parts that open each other", async () => {
    const files = {
      "A.tsx": `export default lazy(() => import("./B"));`,
      "B.tsx": `export default lazy(() => import("./A"));`,
    };
    expect(await openedOf(files, { "A.tsx": ["default"] })).toEqual(["A.tsx", "B.tsx"]);
  });
});
