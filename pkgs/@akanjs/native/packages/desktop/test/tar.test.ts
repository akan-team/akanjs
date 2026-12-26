import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  closeSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packTar, unpackTar } from "../src/tar.ts";

const windows = process.platform === "win32";
const mac = process.platform === "darwin";
/** The tar an app of an earlier release unpacks with. */
const SYSTEM_TAR = windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const BUILT = 1_767_225_600;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const folder = () => {
  const root = mkdtempSync(join(tmpdir(), "akan-native-tar-"));
  roots.push(root);
  return root;
};

const LONG = `${"long-name-".repeat(12)}.txt`;
/** Composed and decomposed, in letters of several code pages: none holds them all. */
const NAMES = ["안내.txt", "안내 2.txt".normalize("NFD"), "é.txt", "ü.txt".normalize("NFD"), "Привет.txt", "日本.txt"];
const LONG_NAME = `${"가나다".repeat(20)}é.txt`;

const write = (path: string, body: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, body);
  utimesSync(path, BUILT, BUILT);
};

/** Every entry below `dir`: a folder as "/", a link as its target, a file as its text. */
const treeOf = (dir: string, prefix = ""): Record<string, string> =>
  Object.assign(
    {},
    ...readdirSync(dir, { withFileTypes: true }).map((entry) => {
      const path = join(dir, entry.name);
      const name = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) return { [name]: `-> ${readlinkSync(path)}` };
      if (entry.isDirectory()) return { [`${name}/`]: "/", ...treeOf(path, `${name}/`) };
      return { [name]: readFileSync(path, "utf8") };
    }),
  );

const system = (args: string[]) => {
  //? A desktop app starts without a locale of its own.
  const { LANG: _lang, LC_ALL: _all, LC_CTYPE: _type, ...env } = process.env;
  const run = Bun.spawnSync([SYSTEM_TAR, ...args], { env, stdout: "pipe", stderr: "pipe" });
  return { code: run.exitCode, errors: run.stderr.toString() };
};

const appWith = (names: string[]) => {
  const app = join(folder(), "Sample");
  write(join(app, "sample"), "exe");
  for (const [i, name] of names.entries()) write(join(app, "resources", "app", name), `file ${i}`);
  mkdirSync(join(app, "resources", "empty"), { recursive: true });
  return app;
};

const ownRound = async (tar: Uint8Array) => {
  const into = folder();
  await unpackTar(tar, into);
  return into;
};

describe("a desktop release's tar", () => {
  test("gives every file its own name back, whatever its alphabet and form", async () => {
    const app = appWith([...NAMES, LONG, LONG_NAME]);
    for (const os of ["macos", "windows", "linux"] as const) {
      const into = await ownRound(packTar(app, "앱", os));
      expect(readdirSync(into)).toEqual(["앱"]);
      expect(treeOf(join(into, "앱"))).toEqual(treeOf(app));
    }
  });

  test("holds a file whose path is longer than Windows' 260 characters", async () => {
    const deep = `${"nested-folder-of-forty-characters-in-all/".repeat(7)}file.txt`;
    const app = appWith([deep]);
    expect(treeOf(join(await ownRound(packTar(app, "Sample", "windows")), "Sample"))).toEqual(treeOf(app));
  });

  test("is the same bytes for the same files", () => {
    const app = appWith(NAMES);
    expect(Buffer.from(packTar(app, "Sample", "linux")).equals(Buffer.from(packTar(app, "Sample", "linux")))).toBe(
      true,
    );
  });

  test.skipIf(windows)("keeps an executable's mode, a link's target and a file's time", async () => {
    const app = appWith(["안내.txt"]);
    chmodSync(join(app, "sample"), 0o755);
    symlinkSync("app/안내.txt", join(app, "resources", "current"));
    symlinkSync("/usr/share", join(app, "resources", "absolute"));
    const unpacked = join(await ownRound(packTar(app, "Sample", "macos")), "Sample");
    expect(lstatSync(join(unpacked, "sample")).mode & 0o777).toBe(0o755);
    expect(lstatSync(join(unpacked, "resources", "app", "안내.txt")).mode & 0o111).toBe(0);
    expect(lstatSync(join(unpacked, "sample")).mtimeMs).toBe(BUILT * 1000);
    expect(treeOf(unpacked)).toEqual(treeOf(app));
  });

  test("is unpacked by the system's tar too, which an app of an earlier release has", () => {
    const app = appWith([LONG, ...(windows ? [] : [...NAMES, LONG_NAME])]);
    const file = join(folder(), "release.tar");
    writeFileSync(file, packTar(app, "Sample", mac ? "macos" : windows ? "windows" : "linux"));
    const into = folder();
    expect(system(["-xf", file, "-C", into])).toEqual({ code: 0, errors: "" });
    expect(treeOf(join(into, "Sample"))).toEqual(treeOf(app));
  });

  test("of an earlier release, packed by the system's tar, is read as well", async () => {
    //? tar.exe packs by the code page as well, so a Windows release that was published has no other names.
    const app = appWith([LONG, ...(windows ? [] : [...NAMES, LONG_NAME])]);
    if (!windows) {
      linkSync(join(app, "sample"), join(app, "sample-again"));
      symlinkSync("sample", join(app, "sample-link"));
    }
    //? A file with holes: macOS' tar stores its parts alone.
    const fd = openSync(join(app, "holes.bin"), "w");
    writeSync(fd, "head", 0);
    writeSync(fd, "tail", 3_000_000);
    closeSync(fd);
    const file = join(folder(), "release.tar");
    expect(system(["-cf", file, "-C", join(app, ".."), "Sample"]).code).toBe(0);
    const into = await ownRound(readFileSync(file));
    const mine = Object.entries(treeOf(into)).filter(([name]) => !name.includes("._"));
    expect(Object.fromEntries(mine)).toEqual(treeOf(join(app, "..")));
  });

  test("writes nothing outside its folder, by a name or through a link", async () => {
    const app = appWith([]);
    const named = (name: string) => packTar(app, name, "linux");
    for (const name of ["../out", "/tmp/out", "a/../../out"])
      await expect(ownRound(named(name))).rejects.toThrow("leads out of the folder");
    if (windows)
      for (const name of ["C:/out", "..\\out"])
        await expect(ownRound(named(name))).rejects.toThrow("leads out of the folder");
    if (windows) return;

    const outside = folder();
    const linked = join(folder(), "Sample");
    mkdirSync(linked);
    symlinkSync(outside, join(linked, "door"));
    const through = join(folder(), "Sample");
    write(join(through, "door", "file.txt"), "x");
    const end = 1024;
    const both = Buffer.concat([
      packTar(linked, "Sample", "linux").subarray(0, -end),
      packTar(through, "Sample", "linux"),
    ]);
    await expect(ownRound(both)).rejects.toThrow("EEXIST");
    expect(readdirSync(outside)).toEqual([]);
  });

  test("cut short is refused", async () => {
    const tar = packTar(appWith([]), "Sample", "linux");
    const at = Buffer.from(tar).lastIndexOf("exe");
    for (const end of [at + 1, at - 100, 512])
      await expect(ownRound(tar.subarray(0, end))).rejects.toThrow("cut short");
  });

  test.skipIf(!mac)("leaves a macOS app's signature whole, in this app and in one of an earlier release", async () => {
    const app = join(folder(), "Sample.app");
    write(
      join(app, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>dev.test.tar</string><key>CFBundleExecutable</key><string>sample</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>
`,
    );
    mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
    writeFileSync(join(app, "Contents", "MacOS", "sample"), readFileSync("/usr/bin/true"), { mode: 0o755 });
    for (const name of [...NAMES, LONG_NAME]) write(join(app, "Contents", "Resources", "app", name), name);
    symlinkSync("app/안내.txt", join(app, "Contents", "Resources", "현재"));
    const codesign = (...args: string[]) => {
      const run = Bun.spawnSync(["/usr/bin/codesign", ...args], { stdout: "pipe", stderr: "pipe" });
      return run.exitCode === 0 ? "ok" : run.stderr.toString();
    };
    expect(codesign("--force", "--sign", "-", app)).toBe("ok");
    const tar = packTar(app, "Sample.app", "macos");
    expect(codesign("--verify", "--deep", "--strict", join(await ownRound(tar), "Sample.app"))).toBe("ok");
    const file = join(folder(), "release.tar");
    writeFileSync(file, tar);
    const into = folder();
    expect(system(["-xf", file, "-C", into])).toEqual({ code: 0, errors: "" });
    expect(codesign("--verify", "--deep", "--strict", join(into, "Sample.app"))).toBe("ok");
  });
});
