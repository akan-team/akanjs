import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { FileType } from "../../core/src/fileTypes.ts";
import { registerDeepLinks } from "../src/deeplinks.ts";
import { entryMimeTypes, fileArguments, keepOpeners, mimePackage, progId } from "../src/fileTypes.ts";

const app = { id: "com.akanjs.sample", name: "Sample" };
const board: FileType = { name: "Board & plan", mime: "application/vnd.acme.board", extensions: ["board"], own: true };
const pdf: FileType = { name: "PDF", mime: "application/pdf", extensions: ["pdf"], own: false };
const images: FileType = { name: "Image", mime: "image/*", extensions: ["png", "jpg", "jpeg"], own: false };
const kml: FileType = { name: "Map", mime: "application/vnd.google-earth.kml+xml", extensions: ["kml"], own: false };

// An XDG folder counts only as a "/" path, which a temp folder on Windows is not.
const xdgTest = test.skipIf(process.platform === "win32");

describe("files as a launch's arguments", () => {
  const dir = mkdtempSync(join(tmpdir(), "akan-native-files-"));
  const plan = join(dir, "내 plan.board");
  writeFileSync(plan, "{}");
  mkdirSync(join(dir, "folder.board"));

  test("a path, one from the folder the launch was made in, and an address are the same file", () => {
    const url = pathToFileURL(plan).href;
    expect(fileArguments([plan], "/")).toEqual([url]);
    expect(fileArguments(["내 plan.board"], dir)).toEqual([url]);
    expect(fileArguments([url], "/")).toEqual([url]);
    expect(fileArguments([plan, plan], "/")).toEqual([url, url]);
  });

  test("any other argument beside it makes it a command line", () => {
    expect(fileArguments([plan, "--flag"], dir)).toEqual([]);
    expect(fileArguments([join(dir, "missing.board")], dir)).toEqual([]);
    expect(fileArguments([join(dir, "folder.board")], dir)).toEqual([]);
    expect(fileArguments(["file://server/share/plan.board"], dir)).toEqual([]);
    expect(fileArguments([], dir)).toEqual([]);
  });
});

describe("file types on Linux", () => {
  test("a launcher entry lists each type of a family, and the MIME database learns only what it cannot know", () => {
    expect(entryMimeTypes(["sample"], [board, images])).toBe(
      "x-scheme-handler/sample;application/vnd.acme.board;image/png;image/jpeg;",
    );
    expect(mimePackage([pdf, images])).toBeNull();
    const known = mimePackage([board, pdf, kml]) ?? "";
    expect(known.match(/<mime-type .*<\/mime-type>/g)).toEqual([
      '<mime-type type="application/vnd.acme.board"><comment>Board &amp; plan</comment><glob pattern="*.board"/></mime-type>',
      '<mime-type type="application/vnd.google-earth.kml+xml"><comment>Map</comment><glob pattern="*.kml"/></mime-type>',
    ]);
  });

  xdgTest("the app says at its first start what it opens, and takes no type from another app", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-types-"));
    const runs: string[][] = [];
    const register = () =>
      registerDeepLinks(app, [], {
        platform: "linux",
        exe: "/opt/s",
        env: {},
        home,
        types: [board, pdf],
        run: async (argv) => {
          runs.push(argv);
          return { code: 0, stdout: "" };
        },
      });
    await register();
    const data = join(home, ".local", "share");
    const entry = readFileSync(join(data, "applications", "com.akanjs.sample.desktop"), "utf8");
    expect(entry).toContain("\nMimeType=application/vnd.acme.board;application/pdf;\n");
    expect(readFileSync(join(data, "mime", "packages", "com.akanjs.sample.xml"), "utf8")).toBe(
      mimePackage([board, pdf]) ?? "",
    );
    const asked = [board.mime, pdf.mime].map((mime) => ["env", "LC_ALL=C", "gio", "mime", mime]);
    expect(runs).toEqual([
      ["update-mime-database", join(data, "mime")],
      ...asked,
      ["update-desktop-database", join(data, "applications")],
    ]);
    const defaults = join(home, ".config", "mimeapps.list");
    expect(existsSync(defaults) ? readFileSync(defaults, "utf8") : "").not.toContain("acme.board");
    await register();
    expect(runs).toHaveLength(4);
  });

  test("a type stays with the app that opened it, unless none did or the person's choice stands", async () => {
    const ours = "com.akanjs.sample.desktop";
    const opens = new Map([
      ["application/pdf", "org.reader.desktop"],
      ["text/csv", "org.table.desktop"],
      ["text/markdown", ours],
    ]);
    const set: string[] = [];
    const run = async (argv: string[]) => {
      const [mime = "", opener] = argv.slice(argv.indexOf("mime") + 1);
      if (opener) set.push(`${mime} ${opener}`);
      const now = opens.get(mime);
      return {
        code: 0,
        stdout: now ? `Default application for ?${mime}?: ${now}\n` : `No default applications for ?${mime}?\n`,
      };
    };
    await keepOpeners(run, ours, [...opens.keys(), board.mime], async () => {
      for (const mime of ["application/pdf", board.mime]) opens.set(mime, ours);
    });
    expect(set).toEqual(["application/pdf org.reader.desktop"]);
    const none = async () => Promise.reject(new Error("no such program: gio"));
    let registered = false;
    await keepOpeners(none, ours, ["application/pdf"], async () => {
      registered = true;
    });
    expect(registered).toBe(true);
  });
});

describe("file types on Windows", () => {
  const exe = "C:\\Users\\u\\AppData\\Local\\Sample\\sample.exe";
  const id = progId(app.id, board);
  const registry = (start: Record<string, string> = {}) => {
    const values = new Map(Object.entries(start));
    const added: string[] = [];
    const asked: string[] = [];
    const run = async (argv: string[]) => {
      const [, verb, key = ""] = argv;
      const name = argv.includes("/v") ? argv[argv.indexOf("/v") + 1] : "";
      if (verb === "add") {
        added.push(`${key}|${name}`);
        values.set(`${key}|${name}`, argv[argv.indexOf("/d") + 1] ?? "");
        return { code: 0, stdout: "" };
      }
      const at = `${key}|${name}`;
      asked.push(at);
      if (!argv.includes("/v") && !argv.includes("/ve"))
        return { code: values.has(at.replace("HKEY_CLASSES_ROOT", "HKCU\\Software\\Classes")) ? 0 : 1, stdout: "" };
      const value = values.get(at) ?? values.get(at.replace("HKEY_CLASSES_ROOT", "HKCU\\Software\\Classes"));
      return value === undefined
        ? { code: 1, stdout: "" }
        : { code: 0, stdout: `\r\n${key}\r\n    ${name || "(Default)"}    REG_SZ    ${value}\r\n\r\n` };
    };
    return { values, added, asked, run };
  };
  const register = (run: ReturnType<typeof registry>["run"]) =>
    registerDeepLinks(app, [], { platform: "win32", exe, run, types: [board, pdf] });

  test("a program id is letters, digits and dots, at most 39, and another one for each app and type", () => {
    expect(id).toMatch(/^Akan\.[0-9a-f]{16}\.board$/);
    expect(id.length).toBeLessThanOrEqual(39);
    expect(progId(app.id, { mime: "a/b", extensions: ["a-very_long-name1"] })).toMatch(
      /^Akan\.[0-9a-f]{16}\.averylongnam$/,
    );
    expect(progId("com.other", board)).not.toBe(id);
  });

  test("the app joins the open-with list of each type, and opens its own by default while no other app does", async () => {
    const { values, added, run } = registry({
      "HKEY_CLASSES_ROOT\\.pdf|": "MSEdgePDF",
      "HKEY_CLASSES_ROOT\\.board|": "(값 설정 안 됨)",
    });
    await register(run);
    const classes = "HKCU\\Software\\Classes";
    expect(values.get(`${classes}\\${id}|`)).toBe("Board & plan");
    expect(values.get(`${classes}\\${id}\\shell\\open\\command|`)).toBe(`"${exe}" "%1"`);
    expect(values.get(`${classes}\\.board\\OpenWithProgids|${id}`)).toBe("");
    expect(values.get(`${classes}\\.pdf\\OpenWithProgids|${progId(app.id, pdf)}`)).toBe("");
    expect(values.get(`${classes}\\.board|`)).toBe(id);
    expect(values.has(`${classes}\\.pdf|`)).toBe(false);
    expect(added).toHaveLength(11);
  });

  test("a second start writes nothing, and an own type another app opens stays with it", async () => {
    const { values, added, asked, run } = registry({
      "HKCU\\Software\\Classes\\.board|": "Other.board",
      "HKCU\\Software\\Classes\\Other.board|": "Board",
    });
    await register(run);
    const first = added.length;
    asked.length = 0;
    await register(run);
    expect(added).toHaveLength(first);
    expect(asked).toHaveLength(2);
    expect(values.get("HKCU\\Software\\Classes\\.board|")).toBe("Other.board");
  });

  test("a second start writes nothing for a name and a profile folder that reg.exe answers in another code page", async () => {
    const { added, run } = registry();
    const start = () =>
      registerDeepLinks(app, [], {
        platform: "win32",
        exe: "C:\\Users\\민선\\AppData\\Local\\Sample\\sample.exe",
        run: async (argv) => {
          const { code, stdout } = await run(argv);
          return { code, stdout: stdout.replace(/[^\0-\x7f]/g, "\ufffd") };
        },
        types: [{ ...board, name: "보드" }],
      });
    await start();
    const first = added.length;
    await start();
    expect(added).toHaveLength(first);
  });

  test("an own type is free when the app that opened it was removed and left its name behind", async () => {
    const { values, run } = registry({ "HKCU\\Software\\Classes\\.board|": "Gone.board" });
    await register(run);
    expect(values.get("HKCU\\Software\\Classes\\.board|")).toBe(id);
  });
});
