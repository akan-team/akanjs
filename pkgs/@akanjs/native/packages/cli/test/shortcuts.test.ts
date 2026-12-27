import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ShortcutConfig } from "../src/config.ts";
import { writeAndroidShortcuts } from "../src/lib/android-shortcuts.ts";
import { appleShortcuts, shortcutImages, shortcutIntents, shortcutStrings } from "../src/lib/ios-shortcuts.ts";
import { withLogSink } from "../src/lib/log.ts";
import { parsePlist } from "../src/lib/plist.ts";
import { decodePng, encodePng } from "../src/lib/png.ts";
import { builtShortcuts, desktopShortcuts, shortcutProblems } from "../src/lib/shortcuts.ts";
import { parseXml } from "../src/lib/xml.ts";
import { ACTIVITY } from "../src/platforms/android.ts";
import { desktopEntry as appImageEntry } from "../src/platforms/linux-appimage.ts";
import { installScript } from "../src/platforms/linux-install.ts";

const dir = mkdtempSync(join(tmpdir(), "akan-shortcuts-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const TARGETS = join(import.meta.dir, "../../../plugins/incoming/android/ShareTargets.kt");
const locales = ["en", "ko"];
const compose: ShortcutConfig = {
  id: "compose",
  title: { en: "New note", ko: "새 메모" },
  icon: { image: "compose.png", symbol: "square.and.pencil" },
  url: "/note/new",
  phrases: { en: ["New note in {app}", "Write in {app}"], ko: ["{app}에서 새 메모"] },
};
const inbox: ShortcutConfig = {
  id: "inbox",
  title: "Inbox",
  icon: { image: "compose.png" },
  url: "/inbox?new=1&all=0",
};
writeFileSync(join(dir, "compose.png"), encodePng({ width: 4, height: 4, data: new Uint8Array(64).fill(255) }));

describe("native.shortcuts", () => {
  test("an entry has a name of its own, a title and a page of the app", () => {
    expect(shortcutProblems(undefined, locales)).toEqual([]);
    expect(shortcutProblems([compose, inbox], locales)).toEqual([]);
    const problemsOf = (entry: object) => shortcutProblems([{ ...inbox, ...entry }], locales);
    expect(shortcutProblems({ inbox }, locales)).toEqual(["shortcuts must be a list"]);
    expect(shortcutProblems(["inbox"], locales)).toEqual(["shortcuts[0] must be an object"]);
    for (const id of ["", "new note", "-a", "a/b", 'a"b', "x".repeat(41), 7])
      expect(problemsOf({ id })[0]).toStartWith("shortcuts[0].id: ");
    expect(problemsOf({ title: "two\nlines" })).toEqual([
      'shortcuts[0].title must be what the person reads, e.g. "New note"',
    ]);
    expect(problemsOf({ title: { ko: "받은 편지함", fr: "Boîte" } })).toEqual([
      "shortcuts[0].title.en is missing: it is the app's first language",
      "shortcuts[0].title.fr: the app has no such language, only en, ko",
    ]);
    for (const url of ["note", "//evil.example/x", "/\\evil.example", "https://evil.example", "/a b", undefined])
      expect(problemsOf({ url })[0]).toStartWith("shortcuts[0].url: ");
    expect(problemsOf({ icon: { image: "compose.svg" } })).toEqual([
      "shortcuts[0].icon.image must be a path to a .png",
    ]);
    expect(problemsOf({ phrases: { en: ["New note"] } })[0]).toContain("a phrase names the app once, as {app}");
    expect(problemsOf({ phrases: { ko: ["{app} 열기"] } })).toEqual([
      "shortcuts[0].phrases.en is missing: it is the app's first language",
    ]);
  });

  test("two entries a system could not tell apart, and more than ten, are refused", () => {
    expect(shortcutProblems([inbox, { ...inbox, id: "Inbox", url: "/other" }], locales)).toEqual([
      'shortcuts[1].id: "inbox" is another entry\'s already',
      'shortcuts[1].title: "Inbox" is another entry\'s already',
    ]);
    const many = Array.from({ length: 11 }, (_, i) => ({ ...inbox, id: `i${i}`, title: `Inbox ${i}` }));
    expect(shortcutProblems(many, locales)).toEqual(["shortcuts holds 11 entries; an app may list 10"]);
  });

  test("a build refuses a list no plugin would open", () => {
    const project = (ids: string[]) =>
      ({ config: { shortcuts: [inbox] }, plugins: ids.map((id) => ({ manifest: { id } })) }) as never;
    expect(builtShortcuts(project(["account", "shortcuts"]))).toEqual([inbox]);
    expect(() => builtShortcuts(project(["account"]))).toThrow('add "shortcuts" to plugins');
    expect(builtShortcuts({ config: {}, plugins: [] } as never)).toEqual([]);
  });
});

describe("iOS", () => {
  test("the Info.plist lists them in the first language, a symbol before the picture's shape", () => {
    expect(appleShortcuts([compose, inbox], locales)).toEqual({
      UIApplicationShortcutItems: [
        {
          UIApplicationShortcutItemType: "app:compose",
          UIApplicationShortcutItemTitle: "New note",
          UIApplicationShortcutItemIconSymbolName: "square.and.pencil",
          UIApplicationShortcutItemUserInfo: { url: "/note/new" },
        },
        {
          UIApplicationShortcutItemType: "app:inbox",
          UIApplicationShortcutItemTitle: "Inbox",
          UIApplicationShortcutItemIconFile: "akan-shortcut-inbox",
          UIApplicationShortcutItemUserInfo: { url: "/inbox?new=1&all=0" },
        },
      ],
    });
    const said: string[] = [];
    const images = withLogSink(
      ({ message }) => said.push(message),
      () => shortcutImages([compose, inbox], dir),
    );
    expect([...images.keys()]).toEqual(["akan-shortcut-inbox@2x.png", "akan-shortcut-inbox@3x.png"]);
    expect(said).toEqual([expect.stringContaining('shortcut "inbox": an iPhone draws only the shape of compose.png')]);
  });

  test("the other languages come from .lproj files, and an app of plain titles brings none", () => {
    const files = shortcutStrings([compose, inbox], locales);
    const read = (file: string) => parsePlist(files.get(file) ?? "");
    const name = `\${applicationName}`;
    expect([...files.keys()].sort()).toEqual([
      "en.lproj/AkanShortcuts.strings",
      "en.lproj/AppShortcuts.strings",
      "en.lproj/InfoPlist.strings",
      "ko.lproj/AkanShortcuts.strings",
      "ko.lproj/AppShortcuts.strings",
      "ko.lproj/InfoPlist.strings",
    ]);
    expect(read("ko.lproj/InfoPlist.strings")).toEqual({ "New note": "새 메모", Inbox: "Inbox" });
    expect(read("ko.lproj/AkanShortcuts.strings")).toEqual({ "New note": "새 메모" });
    expect(read("ko.lproj/AppShortcuts.strings")).toEqual({
      [`New note in ${name}`]: `${name}에서 새 메모`,
      [`Write in ${name}`]: `${name}에서 새 메모`,
    });
    expect(shortcutStrings([inbox], locales).size).toBe(0);
  });

  test("an App Intent opens the page, and quotes in a title stay inside the Swift text", () => {
    const swift = shortcutIntents([{ ...compose, title: 'The "New" \\(note)' }, inbox], locales);
    expect(swift).toContain("struct AkanShortcut_compose: AppIntent {");
    expect(swift).toContain('ShortcutTaps.open("/note/new")');
    expect(swift).toContain('LocalizedStringResource("The \\"New\\" \\\\(note)", table: "AkanShortcuts")');
    expect(swift).toContain('phrases: ["New note in \\(.applicationName)", "Write in \\(.applicationName)"]');
    expect(swift).not.toContain("inbox");
  });

  test("an app that lists none has no key, no file and no picture", () => {
    expect(appleShortcuts(undefined, locales)).toEqual({});
    expect(appleShortcuts([], locales)).toEqual({});
    expect(shortcutStrings([], locales).size).toBe(0);
    expect(shortcutImages([], dir).size).toBe(0);
  });
});

describe("Android", () => {
  const write = (shortcuts: ShortcutConfig[], icon = true, shareTypes: string[] = []) => {
    const res = mkdtempSync(join(dir, "res-"));
    const activity = writeAndroidShortcuts(shortcuts, {
      res,
      appDir: dir,
      appId: "com.acme.notes.debug",
      icon,
      locales,
      shareTypes,
    });
    return { res, activity, read: (path: string) => readFileSync(join(res, path), "utf8") };
  };
  test("each entry opens its page in the installed app, through the plugin's activity", () => {
    const { res, activity, read } = write([compose, inbox]);
    expect(activity).toEqual([
      '<meta-data android:name="android.app.shortcuts" android:resource="@xml/akan_shortcuts" />',
    ]);
    const xml = read("xml/akan_shortcuts.xml");
    expect(parseXml(xml).children).toHaveLength(2);
    expect(xml).toContain(
      '<shortcut android:shortcutId="app:compose" android:enabled="true" android:icon="@drawable/akan_shortcut_0" android:shortcutShortLabel="@string/akan_shortcut_0">',
    );
    expect(xml).toContain(
      'android:targetPackage="com.acme.notes.debug" android:targetClass="com.akanjs.plugins.shortcuts.ShortcutActivity"',
    );
    expect(xml).toContain('<extra android:name="url" android:value="/inbox?new=1&amp;all=0" />');
    expect(decodePng(readFileSync(join(res, "drawable-xxxhdpi/akan_shortcut_0.png")))).toMatchObject({ width: 192 });
    expect(read("values/akan_shortcuts.xml")).toContain('<string name="akan_shortcut_0">New note</string>');
    expect(read("values-en/akan_shortcuts.xml")).toContain('<string name="akan_shortcut_0">New note</string>');
    expect(read("values-ko/akan_shortcuts.xml")).toContain('<string name="akan_shortcut_0">새 메모</string>');
  });

  test("one without a picture has the app's icon, and none in an app without one", () => {
    const plain = { ...inbox, icon: { symbol: "tray" } };
    expect(write([plain]).read("xml/akan_shortcuts.xml")).toContain('android:icon="@mipmap/ic_launcher"');
    const bare = write([plain], false);
    expect(bare.read("xml/akan_shortcuts.xml")).not.toContain("android:icon");
    expect(existsSync(join(bare.res, "values-ko"))).toBe(false);
  });

  test("a share may go straight to a target of the page, with what the app takes", () => {
    const { res, activity, read } = write([], true, ["text/plain", "image/*"]);
    expect(activity).toHaveLength(1);
    const [target] = parseXml(read("xml/akan_shortcuts.xml")).children;
    expect(target?.attrs).toEqual([["android:targetClass", ACTIVITY]]);
    expect(target?.children.map(({ name, attrs }) => [name, attrs[0]?.[1]])).toEqual([
      ["data", "text/plain"],
      ["data", "image/*"],
      ["category", /CATEGORY = "([^"]+)"/.exec(readFileSync(TARGETS, "utf8"))?.[1]],
    ]);
    expect(existsSync(join(res, "values"))).toBe(false);
    const both = write([inbox], true, ["text/plain"]).read("xml/akan_shortcuts.xml");
    expect(parseXml(both).children.map(({ name }) => name)).toEqual(["shortcut", "share-target"]);
  });

  test("an app that lists none writes nothing", () => {
    const { res, activity } = write([]);
    expect(activity).toEqual([]);
    expect(existsSync(join(res, "xml"))).toBe(false);
    expect(existsSync(join(res, "values"))).toBe(false);
  });
});

describe("desktop", () => {
  const listed = desktopShortcuts([compose, inbox], locales);

  test("shell.json holds the first language and the others beside it", () => {
    expect(listed).toEqual([
      { id: "compose", title: "New note", titles: { ko: "새 메모" }, url: "/note/new" },
      { id: "inbox", title: "Inbox", url: "/inbox?new=1&all=0" },
    ]);
  });

  const input = { id: "com.acme.notes", name: "Notes", fileName: "notes", mimeTypes: "" };
  test("an AppImage's launcher entry offers them as actions", () => {
    const entry = appImageEntry({ ...input, shortcuts: listed });
    expect(entry).toContain("\nCategories=Utility;\nActions=compose;inbox;\n\n[Desktop Action compose]\n");
    expect(entry).toContain(
      "\n[Desktop Action compose]\nName=New note\nName[ko]=새 메모\nExec=notes --akan-shortcut=app:compose\n",
    );
    expect(entry).toEndWith("\n[Desktop Action inbox]\nName=Inbox\nExec=notes --akan-shortcut=app:inbox\n");
    expect(appImageEntry({ ...input, shortcuts: [] })).toBe(appImageEntry(input));
  });

  test("the install script of an app without any is what it was", () => {
    const script = { ...input, version: "1.2.0" };
    expect(installScript({ ...script, shortcuts: [] })).toBe(installScript(script));
    expect(installScript(script)).not.toContain("Desktop Action");
    expect(installScript({ ...script, shortcuts: listed })).toContain("Actions=compose;inbox;");
  });
});
