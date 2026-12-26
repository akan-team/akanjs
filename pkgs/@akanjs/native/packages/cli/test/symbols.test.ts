import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LogEvent } from "../src/lib/log.ts";
import { withLogSink } from "../src/lib/log.ts";
import type { BuildContext } from "../src/lib/prepare.ts";
import { shipShell, symbolsFolder } from "../src/lib/symbols.ts";

describe("the debug symbols of a release", () => {
  let root = "";
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "akan-native-symbols-"));
    for (const dir of ["cargo/deps", "out"]) mkdirSync(join(root, dir), { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const build = (dev = false) => ({ dev, outDir: join(root, "out") }) as BuildContext;
  const library = (name: string) => {
    const lib = join(root, "cargo", name);
    writeFileSync(lib, "library");
    return lib;
  };
  const warnings = async (run: () => Promise<void>) => {
    const events: LogEvent[] = [];
    await withLogSink((event) => events.push(event), run);
    return events.filter((event) => event.level === "warn").map((event) => event.message);
  };

  test("a macOS build keeps the shell's dSYM itself, not cargo's link to it", async () => {
    const lib = library("libshell.dylib");
    mkdirSync(join(root, "cargo/deps/libshell.dylib.dSYM"));
    writeFileSync(join(root, "cargo/deps/libshell.dylib.dSYM/dwarf"), "symbols");
    symlinkSync(join(root, "cargo/deps/libshell.dylib.dSYM"), `${lib}.dSYM`);
    const ctx = build();

    expect(await warnings(() => shipShell(ctx, "macos", lib, join(root, "out/libshell.dylib")))).toEqual([]);

    const kept = join(root, "out/symbols/libshell.dylib.dSYM");
    expect(ctx.symbols).toBe(join(root, "out/symbols"));
    expect(lstatSync(kept).isDirectory()).toBe(true);
    expect(readFileSync(join(kept, "dwarf"), "utf8")).toBe("symbols");
    expect(readFileSync(join(root, "out/libshell.dylib"), "utf8")).toBe("library");
  });

  test("a Windows build keeps the PDB, and one that is missing is said and stops nothing", async () => {
    const lib = library("shell.dll");
    expect(await warnings(() => shipShell(build(), "windows", lib, join(root, "out/shell.dll")))).toEqual([
      `no debug symbols of the desktop shell were made (${join(root, "cargo/shell.pdb")})`,
    ]);
    writeFileSync(join(root, "cargo/shell.pdb"), "symbols");
    expect(await warnings(() => shipShell(build(), "windows", lib, join(root, "out/shell.dll")))).toEqual([]);
    expect(readFileSync(join(root, "out/symbols/shell.pdb"), "utf8")).toBe("symbols");
  });

  test("a Linux build ships the library without them and names the file that has them", async () => {
    const lib = library("libshell.so");
    const shipped = join(root, "out/libshell.so");
    const debug = join(root, "out/symbols/libshell.so.debug");
    const bin = join(root, "bin");
    mkdirSync(bin);
    const [other, prefix] = process.arch === "arm64" ? (["x64", "x86_64"] as const) : (["arm64", "aarch64"] as const);
    for (const tool of ["objcopy", `${prefix}-linux-gnu-objcopy`]) {
      writeFileSync(join(bin, tool), `#!/bin/sh\necho "\${0##*/} $@" >> ${join(root, "calls")}\n`);
      chmodSync(join(bin, tool), 0o755);
    }
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    try {
      expect(await warnings(() => shipShell(build(), "linux", lib, shipped))).toEqual([]);
      expect(await warnings(() => shipShell({ ...build(), arch: other }, "linux", lib, shipped))).toEqual([]);
      const calls = (tool: string) => [
        `${tool} --only-keep-debug ${lib} ${debug}`,
        `${tool} --strip-all --add-gnu-debuglink=${debug} ${lib} ${shipped}`,
      ];
      expect(readFileSync(join(root, "calls"), "utf8").trim().split("\n")).toEqual([
        ...calls("objcopy"),
        ...calls(`${prefix}-linux-gnu-objcopy`),
      ]);
      writeFileSync(join(bin, "objcopy"), "#!/bin/sh\necho no such format >&2\nexit 1\n");
      const [said] = await warnings(() => shipShell(build(), "linux", lib, shipped));
      expect(said).toContain("ships with its debug symbols inside");
      expect(readFileSync(shipped, "utf8")).toBe("library");
    } finally {
      process.env.PATH = path;
    }
  });

  test("a debug build keeps none, and a release starts with an empty folder", async () => {
    const ctx = build(true);
    await shipShell(ctx, "macos", library("libshell.dylib"), join(root, "out/libshell.dylib"));
    expect(ctx.symbols).toBeUndefined();

    writeFileSync(join(symbolsFolder(build(), join(root, "out")), "of-an-older-build"), "");
    const kept = symbolsFolder(build(), join(root, "out"));
    expect([...new Bun.Glob("**").scanSync({ cwd: kept })]).toEqual([]);
  });
});
