import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WorkspaceExecutor } from "@akanjs/devkit/executors";
import { writeText } from "@akanjs/devkit/test/testHelpers";
import { bilingualDescriptionForField, bilingualLabelForField } from "@akanjs/devkit/workflow";
import { capitalize, Logger } from "akanjs/common";
import { TestFolders } from "../test/testHelpers";
import { VerifyComments } from "./verifyComments";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const git = async (root: string, ...args: string[]) => {
  const proc = Bun.spawn(
    ["git", "-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, stdout: "ignore", stderr: "ignore" },
  );
  expect(await proc.exited).toBe(0);
};

const repo = async (files: Record<string, string>) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-comments-"));
  roots.push(root);
  await git(root, "init", "-q");
  for (const [file, text] of Object.entries(files)) await writeText(path.join(root, file), text);
  await git(root, "add", "-A");
  await git(root, "commit", "-q", "-m", "init");
  return root;
};

describe("VerifyComments", () => {
  test("reads the added lines of each file from a zero-context diff", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,0 +2,2 @@",
      "+x",
      "+y",
      "@@ -9 +11 @@",
      "-old",
      "+new",
      "@@ -20,3 +22,0 @@",
      "diff --git a/gone.ts b/gone.ts",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
    ].join("\n");
    expect([...VerifyComments.parseDiff(diff)].map(([file, lines]) => [file, [...lines]])).toEqual([
      ["a.ts", [2, 3, 11]],
    ]);
  });

  test("warns on comments added since the last commit, skipping directives and committed ones", async () => {
    const root = await repo({ "src/kept.ts": "// committed\nexport const a = 1;\n", "notes.md": "# notes\n" });
    await writeText(
      path.join(root, "src/kept.ts"),
      "// committed\n// added\nexport const a = 1; // also added\n// eslint-disable-next-line akan/no-web-storage -- reason\nexport const b = 2;\n",
    );
    await writeText(
      path.join(root, "src/new.ts"),
      "/*\n * a block whose first line is empty\n */\nexport const c = 3;\n",
    );
    await writeText(path.join(root, "notes.md"), "# notes\n// not code\n");

    const found = await VerifyComments.added(root, ["src/kept.ts", "src/new.ts", "notes.md", "src/missing.ts"]);

    expect(found.map(({ file, line, message }) => [file, line, message])).toEqual([
      ["src/kept.ts", 2, "// added"],
      ["src/kept.ts", 3, "// also added"],
      ["src/new.ts", 1, "* a block whose first line is empty"],
    ]);
    expect(found.every((entry) => entry.code === "akan.comment.added" && entry.severity === "warning")).toBe(true);
    expect(found.map((entry) => !!entry.fix)).toEqual([true, false, false]);
  });

  test("lets a TODO that names its issue url pass, and still flags a bare TODO", async () => {
    const root = await repo({ "src/a.ts": "export const a = 1;\n" });
    await writeText(
      path.join(root, "src/a.ts"),
      [
        "// TODO: https://github.com/akan-team/akanjs/issues/1",
        "export const a = 1;",
        "// TODO: later",
        "// TODO see #12",
        "// TODO: https://github.com/akan-team/akanjs/issues/2 once Bun ships it",
        "// TODO the API is odd, see https://example.com",
        "/* TODO: https://github.com/akan-team/akanjs/issues/3",
        " * and whatever else follows */",
        "",
      ].join("\n"),
    );

    const found = await VerifyComments.added(root, ["src/a.ts"]);

    expect(found.map(({ line, message }) => [line, message])).toEqual([
      [3, "// TODO: later"],
      [4, "// TODO see #12"],
      [6, "// TODO the API is odd, see https://example.com"],
      [7, "/* TODO: https://github.com/akan-team/akanjs/issues/3"],
    ]);
  });

  test("tells a reader to do what a TODO says, and not to delete it as a comment too many", async () => {
    const root = await repo({ "src/a.ts": "export const a = 1;\n" });
    await writeText(
      path.join(root, "src/a.ts"),
      [
        "// TODO: refuse a caller who may not",
        "// the first",
        "export const a = 1;",
        "// the second",
        "// TODO: later",
      ].join("\n"),
    );

    const found = await VerifyComments.added(root, ["src/a.ts"]);

    expect(found.map(({ fix }) => fix)).toEqual([VerifyComments.todoFix, VerifyComments.fix, undefined, undefined]);
  });

  test("lets the line that names a method's state transition pass, with its reason or without, and nothing else with an arrow", async () => {
    const root = await repo({ "src/a.ts": "export const a = 1;\n" });
    await writeText(
      path.join(root, "src/a.ts"),
      [
        "// draft -> opened",
        "export const a = 1; // open <-> done",
        "// draft | paused → closed",
        "export const b = 1;",
        "// uploading -> failed: the storage refused the bytes",
        "export const c = 1;",
        "// the draft goes -> opened",
        "export const d = 1;",
        "// a -> b then saves it",
        "export const e = 1;",
        "// any → archived.",
        "",
      ].join("\n"),
    );

    const found = await VerifyComments.added(root, ["src/a.ts"]);

    expect(found.map(({ line, message }) => [line, message])).toEqual([
      [7, "// the draft goes -> opened"],
      [9, "// a -> b then saves it"],
    ]);
  });

  test("skips the comments scaffold templates write into new files, and still counts one written beside them", async () => {
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      const root = await repo({ "package.json": "{}\n" });
      const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "repo" });
      const scaffold = async (
        basePath: string,
        template: string,
        dict: Record<string, string>,
        options: Record<string, unknown> = {},
      ) => {
        const capitals = Object.entries(dict).map(([key, value]) => [capitalize(key), capitalize(value)]);
        const written = await workspace._applyTemplate({
          basePath,
          template,
          dict: { ...dict, ...Object.fromEntries(capitals) },
          options,
        });
        return written.map((file) => path.relative(root, file.filePath).replaceAll(path.sep, "/"));
      };
      const label = bilingualLabelForField("photo");
      const description = bilingualDescriptionForField("photo");
      const crud = { model: "photo", appName: "myapp", clientPath: "@apps/myapp/client" };
      const files = [
        ...(await scaffold(".", "workspaceRoot", { repoName: "repo", appName: "myapp", serveDomain: "x", owner: "" })),
        ...(await scaffold("apps/myapp", "app", { appName: "myapp" }, { libs: [] })),
        ...(await scaffold("apps/myapp", "appSample", { appName: "myapp" }, { libs: [] })),
        ...(await scaffold(
          "apps/myapp/lib/photo",
          "module",
          {
            model: "photo",
            models: "photos",
            sysName: "myapp",
            sysType: "app",
            modelLabelEn: label.en,
            modelLabelKo: label.ko,
            modelDescEn: description.en,
            modelDescKo: description.ko,
          },
          { sharedGuards: false },
        )),
        ...(await scaffold("apps/myapp/lib/_pingCheck", "service", { model: "pingCheck", sysName: "myapp" })),
        ...(await scaffold("apps/myapp/lib/__scalar", "__scalar", { model: "address", models: "addresses" })),
        ...(await scaffold("apps/myapp/page/(myapp)/(public)/photo", "crudPages", crud)),
        ...(await scaffold("apps/myapp/page/(myapp)/(single)/photo", "crudSinglePage", crud)),
        ...(await scaffold("apps/myapp/script/migration", "migration", { migrationId: "202611080000_x", title: "X" })),
        ...(await scaffold("libs/mylib", "libRoot", { libName: "mylib" })),
      ];
      expect(files.filter((file) => file.endsWith(".ts") || file.endsWith(".tsx")).length).toBeGreaterThan(50);
      expect(await VerifyComments.added(root, files)).toEqual([]);

      const store = "apps/myapp/lib/photo/photo.store.ts";
      const storeText = await Bun.file(path.join(root, store)).text();
      await writeText(path.join(root, store), `${storeText}// keeps the cover photo first\n`);
      await writeText(path.join(root, "apps/myapp/lib/photo/cover.ts"), "/** The cover. */\nexport const cover = 1;\n");
      const found = await VerifyComments.added(root, [...files, "apps/myapp/lib/photo/cover.ts"]);

      expect(found.map(({ file, line, message }) => [file, line, message])).toEqual([
        [store, storeText.split("\n").length, "// keeps the cover photo first"],
        ["apps/myapp/lib/photo/cover.ts", 1, "/** The cover. */"],
      ]);
    } finally {
      printed.mockRestore();
    }
  });

  test("reports nothing outside a git repository", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "akan-comments-"));
    roots.push(root);
    await writeText(path.join(root, "a.ts"), "// added\nexport const a = 1;\n");
    expect(await VerifyComments.added(root, ["a.ts"])).toEqual([]);
  });
});
