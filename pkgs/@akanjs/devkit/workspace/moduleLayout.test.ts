import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { ModuleLayout } from "./moduleLayout";

const makeTempRoot = tempDirs("akan-module-layout-");

const sysRootOf = async (files: string[]) => {
  const root = path.join(await makeTempRoot(), "apps", "demo");
  for (const file of files) await writeText(path.join(root, "lib", file), "export {};\n");
  return root;
};

describe("ModuleLayout", () => {
  test("lists every folder its prefix makes a module folder, with the files and folders in it", async () => {
    const root = await sysRootOf([
      "cnst.ts",
      "post/post.constant.ts",
      "post/Post.View.tsx",
      "post/.DS_Store",
      "post/nested/file.ts",
      "draft/draft.document.ts",
      "_auth/auth.service.ts",
      "__lib/lib.constant.ts",
      "__foo/foo.constant.ts",
      "__scalar/money/money.constant.ts",
    ]);
    expect(await ModuleLayout.foldersOf(root)).toEqual([
      { kind: "service", name: "auth", folder: "_auth", files: ["auth.service.ts"], dirs: [] },
      { kind: "database", name: "draft", folder: "draft", files: ["draft.document.ts"], dirs: [] },
      {
        kind: "database",
        name: "post",
        folder: "post",
        files: ["Post.View.tsx", "post.constant.ts"],
        dirs: ["nested"],
      },
      { kind: "scalar", name: "money", folder: "__scalar/money", files: ["money.constant.ts"], dirs: [] },
    ]);
  });

  test("counts a folder as a module once it holds the file of its kind", async () => {
    const root = await sysRootOf([
      "post/post.constant.ts",
      "draft/draft.document.ts",
      "_auth/auth.service.ts",
      "_notes/notes.dictionary.ts",
      "__scalar/money/money.constant.ts",
      "__scalar/stale/stale.dictionary.ts",
    ]);
    const namesOf = (modules: { folder: string }[]) => modules.map(({ folder }) => folder);
    expect(namesOf(await ModuleLayout.modulesOf(root))).toEqual(["_auth", "post", "__scalar/money"]);
    expect(namesOf(await ModuleLayout.modulesOf(root, "service"))).toEqual(["_auth"]);
    expect(await ModuleLayout.modulesOf(path.join(root, "missing"))).toEqual([]);
  });

  test("writes a module's index from the UI files of its kind, or none without one", async () => {
    const root = await sysRootOf([
      "post/Post.Zone.tsx",
      "post/Post.Unit.tsx",
      "post/Post.Card.tsx",
      "_auth/Auth.View.tsx",
    ]);
    expect(await ModuleLayout.uiIndexOf(path.join(root, "lib/post"), "database", "post")).toBe(
      'import * as Unit from "./Post.Unit";\nimport * as Zone from "./Post.Zone";\n\nexport const Post = { Unit, Zone };\n',
    );
    expect(await ModuleLayout.uiIndexOf(path.join(root, "lib/_auth"), "service", "auth")).toBeNull();
  });
});
