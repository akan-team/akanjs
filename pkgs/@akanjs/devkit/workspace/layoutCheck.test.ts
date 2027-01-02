import { describe, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { LayoutCheck } from "./layoutCheck";

const makeTempRoot = tempDirs("akan-layout-check-");

const sysOf = async (type: "app" | "lib", files: string[]) => {
  const root = path.join(await makeTempRoot(), `${type}s`, "demo");
  for (const file of files) await writeText(path.join(root, file), "export {};\n");
  return { type, name: "demo", root };
};
const reportOf = async (type: "app" | "lib", files: string[]) =>
  (await LayoutCheck.run(await sysOf(type, files))).map(({ path: entry, rule, hint }) => `${entry} [${rule}] ${hint}`);

describe("LayoutCheck", () => {
  test("passes a conventional app with a module of each kind", async () => {
    expect(
      await reportOf("app", [
        "akan.config.ts",
        "main.ts",
        ".DS_Store",
        ".akan/state.json",
        "lib/cnst.ts",
        "lib/option.ts",
        "lib/__lib/lib.constant.ts",
        "lib/post/index.ts",
        "lib/post/post.abstract.md",
        "lib/post/post.constant.ts",
        "lib/post/post.signal.test.ts",
        "lib/post/Post.Zone.tsx",
        "lib/_mail/mail.service.ts",
        "lib/_mail/Mail.Util.tsx",
        "lib/__scalar/money/money.constant.ts",
        "lib/__scalar/money/Money.Unit.tsx",
        "ui/Card.tsx",
        "ui/Card/index.tsx",
      ]),
    ).toEqual([]);
  });

  test("takes a file for each language in an app alone", async () => {
    expect(await reportOf("app", ["lib/__locale/ja.json", "lib/__locale/pt-BR.json"])).toEqual([]);
    expect(await reportOf("app", ["lib/__locale/ja.ts", "lib/__locale/ja/task.json"])).toEqual([
      "apps/demo/lib/__locale/ja [akan.layout.lib-internal-folder] this folder holds one <lang>.json for each language",
      "apps/demo/lib/__locale/ja.ts [akan.layout.lib-internal-folder] this folder holds one <lang>.json for each language",
    ]);
    expect(await reportOf("lib", ["lib/__locale/ja.json"])).toEqual([
      "libs/demo/lib/__locale [akan.layout.lib-internal-folder] a lib's texts stay in its dictionaries; the app that adds a language or rewords a text holds the file",
    ]);
  });

  test("leaves alone the cache a type checker writes beside a tsconfig", async () => {
    const caches = ["tsconfig.tsbuildinfo", "tsconfig.bun-check.tsbuildinfo", "tsconfig.spec.bun-check.tsbuildinfo"];
    expect(await reportOf("app", ["tsconfig.json", ...caches])).toEqual([]);
    expect(await reportOf("lib", ["tsconfig.json", ...caches])).toEqual([]);
  });

  test("names each root entry no facet owns under the rule for its side and kind", async () => {
    expect(await reportOf("app", ["helper.ts", "base/util.ts", "ios/App.swift"])).toEqual([
      "apps/demo/base [akan.layout.app-root-folder] unsupported app root folder",
      "apps/demo/helper.ts [akan.layout.app-root-file] unsupported app root file",
      "apps/demo/ios [akan.layout.app-root-folder] a Capacitor-era entry; the native runtime generates its projects under dist/native/<app>/<target>, so delete it",
    ]);
    expect(await reportOf("lib", ["main.ts", "secrets/key.ts"])).toEqual([
      "libs/demo/main.ts [akan.layout.lib-root-file] unsupported lib root file",
      "libs/demo/secrets [akan.layout.lib-root-folder] unsupported lib root folder",
    ]);
  });

  test("names a hand-written facet index, a lib root file, an unknown __ folder and a lib's migrations", async () => {
    const report = await reportOf("lib", [
      "ui/index.tsx",
      "lib/helper.ts",
      "lib/user.signal.test.ts",
      "lib/__cache/cache.ts",
      "script/migration/202601010000_addName.ts",
    ]);
    expect(report.map((line) => line.split(" ").slice(0, 2).join(" "))).toEqual([
      "libs/demo/lib/__cache [akan.layout.lib-internal-folder]",
      "libs/demo/lib/helper.ts [akan.layout.lib-facet-file]",
      "libs/demo/lib/user.signal.test.ts [akan.layout.lib-facet-file]",
      "libs/demo/script/migration [akan.layout.lib-migration]",
      "libs/demo/ui/index.tsx [akan.layout.facet-index-shadow]",
    ]);
    expect(report[2]).toContain("lib/<model>/<model>.signal.test.ts");
    expect(report[4]).toContain("shadows the generated ui/index.ts");
  });

  test("leaves alone the folder in which `bun test` keeps the snapshots of a module's test", async () => {
    const snapshots = "__snapshots__/post.signal.test.ts.snap";
    expect(await reportOf("app", ["lib/post/post.signal.test.ts", `lib/post/${snapshots}`])).toEqual([]);
    expect(await reportOf("lib", ["lib/_mail/mail.signal.test.ts", `lib/_mail/${snapshots}`])).toEqual([]);
  });

  test("holds a module folder to the files of its kind", async () => {
    expect(
      await reportOf("app", [
        "lib/post/post.constant.ts",
        "lib/post/helpers/format.ts",
        "lib/post/notes.ts",
        "lib/post/user.service.ts",
        "lib/post/post.helper.ts",
        "lib/post/Post.Card.tsx",
        "lib/post/Helper.tsx",
        "lib/post/post.flow.test.ts",
        "lib/_mail/mail.constant.ts",
        "lib/_mail/Mail.View.tsx",
        "lib/__scalar/money/money.service.ts",
        "lib/__scalar/money/Money.Zone.tsx",
        "lib/__scalar/stray.ts",
      ]),
    ).toEqual([
      "apps/demo/lib/__scalar/money/Money.Zone.tsx [akan.layout.module-ui-file] unsupported scalar UI file",
      "apps/demo/lib/__scalar/money/money.service.ts [akan.layout.module-file] unsupported scalar file",
      "apps/demo/lib/__scalar/stray.ts [akan.layout.module-file] unsupported module file",
      "apps/demo/lib/_mail/Mail.View.tsx [akan.layout.module-ui-file] unsupported service UI file",
      "apps/demo/lib/_mail/mail.constant.ts [akan.layout.module-file] unsupported service file",
      "apps/demo/lib/post/Helper.tsx [akan.layout.module-ui-file] unsupported module file",
      "apps/demo/lib/post/Post.Card.tsx [akan.layout.module-ui-file] unsupported database UI file",
      "apps/demo/lib/post/helpers [akan.layout.module-folder] unsupported module folder",
      "apps/demo/lib/post/notes.ts [akan.layout.module-file] unsupported module file",
      expect.stringContaining("apps/demo/lib/post/post.flow.test.ts [akan.layout.module-file] a module test is named"),
      "apps/demo/lib/post/post.helper.ts [akan.layout.module-file] unsupported database file",
      "apps/demo/lib/post/user.service.ts [akan.layout.module-file] module name mismatch: expected 'post', got 'user'",
    ]);
  });
});
