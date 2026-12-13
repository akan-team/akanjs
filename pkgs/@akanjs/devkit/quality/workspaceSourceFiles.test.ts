import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { WorkspaceSourceFiles } from "./workspaceSourceFiles";

const makeTempRoot = tempDirs("akan-devkit-source-files-");

describe("WorkspaceSourceFiles", () => {
  test("honours the root .gitignore and each folder's own, below that folder only", async () => {
    const root = await makeTempRoot();
    await writeText(path.join(root, ".gitignore"), "apps/*/lib/cnst.ts\n**/.akan\n");
    await writeText(path.join(root, "libs/shared/.gitignore"), "/lib/st.ts\n");
    for (const file of [
      "apps/demo/lib/cnst.ts",
      "apps/demo/lib/st.ts",
      "apps/demo/lib/memo/memo.store.ts",
      "apps/demo/lib/memo/memo.abstract.md",
      "apps/demo/lib/memo/notes.md",
      "apps/demo/.akan/generated.ts",
      "apps/demo/node_modules/pkg/index.ts",
      "apps/demo/types.d.ts",
      "libs/shared/lib/st.ts",
      "libs/shared/lib/memo/memo.store.ts",
    ])
      await writeText(path.join(root, file), "export {};\n");

    const sources = new WorkspaceSourceFiles(root);
    expect(await sources.collect()).toEqual([
      "apps/demo/lib/memo/memo.abstract.md",
      "apps/demo/lib/memo/memo.store.ts",
      "apps/demo/lib/st.ts",
      "libs/shared/lib/memo/memo.store.ts",
    ]);
    expect(await sources.listAll(["libs/shared/lib"])).toEqual(["libs/shared/lib/memo/memo.store.ts"]);
    expect(await sources.listAll(["apps/demo/lib/memo"])).toEqual([
      "apps/demo/lib/memo/memo.abstract.md",
      "apps/demo/lib/memo/memo.store.ts",
      "apps/demo/lib/memo/notes.md",
    ]);
  });

  test("lists and reads a tree held in memory, and parses each file once", async () => {
    const tree = new Map([
      ["apps/demo/lib/memo/memo.store.ts", "export const a = 1;\n"],
      ["apps/demo/ui/Card.tsx", "export const Card = () => null;\n"],
      ["libs/shared/lib/x.ts", "export {};\n"],
    ]);
    const sources = WorkspaceSourceFiles.ofTree("/workspace", tree);

    expect(await sources.listAll(["apps/demo"])).toEqual(["apps/demo/lib/memo/memo.store.ts", "apps/demo/ui/Card.tsx"]);
    const first = await sources.read("apps/demo/ui/Card.tsx");
    expect(first).toMatchObject({
      file: "apps/demo/ui/Card.tsx",
      absolutePath: path.join("/workspace/apps/demo/ui/Card.tsx"),
    });
    expect(await sources.read("apps/demo/ui/Card.tsx")).toBe(first);
    expect(await sources.text("apps/demo/missing.ts")).toBe("");
  });
});
