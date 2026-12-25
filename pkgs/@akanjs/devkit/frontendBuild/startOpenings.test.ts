import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { StartOpenings } from "./startOpenings";

const makeTempRoot = tempDirs("akan-start-openings-");
const openedOf = async (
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
  return [...opened].map((file) => path.relative(root, file)).sort();
};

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

  test("ends on parts that open each other", async () => {
    const files = {
      "A.tsx": `export default lazy(() => import("./B"));`,
      "B.tsx": `export default lazy(() => import("./A"));`,
    };
    expect(await openedOf(files, { "A.tsx": ["default"] })).toEqual(["A.tsx", "B.tsx"]);
  });
});
