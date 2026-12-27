import { expect, test } from "bun:test";
import { join, relative, resolve } from "node:path";
import { notificationExtension } from "../src/lib/notification-extension.ts";
import { PRIVACY_API_CATEGORIES } from "../src/lib/privacy.ts";
import { shareExtension } from "../src/lib/share-extension.ts";
import { widgetExtension } from "../src/lib/widget-extension.ts";

type Declared = Record<string, string[]>;
type Category = (typeof PRIVACY_API_CATEGORIES)[number];

const REPO = resolve(import.meta.dir, "../../..");
const SOURCES = "**/*.{swift,m,mm,h,c,cc,cpp}";

//? Apple's list, with the Objective-C names of the same symbols:
//? https://developer.apple.com/documentation/bundleresources/app-privacy-configuration/nsprivacyaccessedapitypes/nsprivacyaccessedapitype
const ATTRIBUTES = ["getattrlist(", "fgetattrlist(", "getattrlistat("];
const APIS: Record<Category, string[]> = {
  FileTimestamp: [
    ...["creationDate", "modificationDate", "fileModificationDate", "contentModificationDateKey", "creationDateKey"],
    ...["NSFileCreationDate", "NSFileModificationDate", "NSURLContentModificationDateKey", "NSURLCreationDateKey"],
    ...["stat(", "fstat(", "fstatat(", "lstat(", "getattrlistbulk(", ...ATTRIBUTES],
  ],
  SystemBootTime: ["systemUptime", "mach_absolute_time("],
  DiskSpace: [
    ...["volumeAvailableCapacityKey", "volumeTotalCapacityKey", "systemFreeSize", "systemSize"],
    ...["volumeAvailableCapacityForImportantUsageKey", "volumeAvailableCapacityForOpportunisticUsageKey"],
    ...["NSURLVolumeAvailableCapacityKey", "NSURLVolumeTotalCapacityKey", "NSFileSystemFreeSize", "NSFileSystemSize"],
    ...["NSURLVolumeAvailableCapacityForImportantUsageKey", "NSURLVolumeAvailableCapacityForOpportunisticUsageKey"],
    ...["statfs(", "statvfs(", "fstatfs(", "fstatvfs(", ...ATTRIBUTES],
  ],
  ActiveKeyboards: ["activeInputModes"],
  UserDefaults: ["UserDefaults", "NSUserDefaults"],
};

const WORDS = new Map(
  [...new Set(Object.values(APIS).flat())].map((name) => [
    name,
    new RegExp(`(?<![\\w$])${name.replace("(", "\\s*\\(")}${name.endsWith("(") ? "" : "(?!\\w)"}`),
  ]),
);

const withoutComments = (source: string) =>
  source.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (found) =>
    found.startsWith("/") ? " " : found,
  );

/** The listed names a source uses that none of their categories is declared for. */
function undeclared(source: string, declared: Declared = {}): string[] {
  const code = withoutComments(source);
  return [...WORDS].flatMap(([name, word]) => {
    const categories = PRIVACY_API_CATEGORIES.filter((category) => APIS[category].includes(name));
    if (categories.some((category) => declared[category]?.length) || !word.test(code)) return [];
    return `${name.replace("(", "()")} needs ${categories.join(" or ")}`;
  });
}

const under = (folder: string) =>
  [...new Bun.Glob(SOURCES).scanSync({ cwd: join(REPO, folder), absolute: true })].filter(
    (file) => !relative(REPO, file).includes("/test/"),
  );

test("each iOS source calls only what its part of the app gives Apple a reason for", async () => {
  const extensions = [
    shareExtension({ text: true }, "group.x"),
    notificationExtension({}, new Set(["push"])),
    widgetExtension(
      {
        kinds: [{ id: "kind", name: "Kind", description: "Kind" }],
        controls: [{ id: "button", name: "Control", symbol: "lightbulb" }],
        liveActivities: { kinds: ["activity"] },
      },
      { appGroup: "group.x", appDir: REPO, pluginIds: new Set(["widget", "live-activity"]) },
    ),
  ];
  const plugins = await Promise.all(
    [...new Bun.Glob("plugins/*/native-plugin.json").scanSync({ cwd: REPO })].map(async (file) => {
      const manifest = (await Bun.file(join(REPO, file)).json()) as { ios?: { privacyApis?: Declared } | null };
      return {
        who: file,
        apis: manifest.ios?.privacyApis,
        files: under(join(file, "..")),
      };
    }),
  );
  const parts = [
    //? The shell itself declares nothing (privacy.ts), so an app gets no reason it has to stand for.
    { who: "the shell", apis: {}, files: under("native/ios/Sources") },
    ...extensions.map(({ name, privacyApis, sources }) => ({ who: name, apis: privacyApis, files: sources })),
    ...plugins,
  ];
  const missing = await Promise.all(
    parts.flatMap(({ who, apis, files }) =>
      files.map(async (file) =>
        undeclared(await Bun.file(file).text(), apis).map((name) => `${who}: ${relative(REPO, file)}: ${name}`),
      ),
    ),
  );
  expect(missing.flat().sort()).toEqual([]);
  const generated = extensions.flatMap(({ generated, privacyApis }) =>
    Object.values(generated).flatMap((source) => undeclared(source, privacyApis)),
  );
  expect(generated).toEqual([]);
  const seen = new Set(parts.flatMap(({ files }) => files));
  expect(under("native/ios").filter((file) => !seen.has(file))).toEqual([]);
});

test("a call is found in code, not in a comment, and is let through by one of its categories", () => {
  expect(undeclared("let a = ProcessInfo.processInfo.systemUptime")).toEqual(["systemUptime needs SystemBootTime"]);
  expect(undeclared('let url = "https://a.b"; UserDefaults.standard.bool(forKey: "a")')).toEqual([
    "UserDefaults needs UserDefaults",
  ]);
  expect(undeclared("[NSUserDefaults standardUserDefaults]")).toEqual(["NSUserDefaults needs UserDefaults"]);
  expect(undeclared("/* UserDefaults */ let status = stats(1) // lstat(path)")).toEqual([]);
  expect(undeclared("lstat(path, &st)", { FileTimestamp: ["C617.1"] })).toEqual([]);
  expect(undeclared("getattrlist(path)")).toEqual(["getattrlist() needs FileTimestamp or DiskSpace"]);
  expect(undeclared("getattrlist(path)", { DiskSpace: ["E174.1"] })).toEqual([]);
});
