import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BunRuntime } from "./bunRuntime";

const binary = process.platform === "win32" ? "bun.exe" : "bun";
const roots: string[] = [];
const dirOf = async (bins: string[] = []) => {
  const root = await mkdtemp(path.join(tmpdir(), "akan-vscode-bun-"));
  roots.push(root);
  for (const bin of bins) {
    await mkdir(path.join(root, bin), { recursive: true });
    await writeFile(path.join(root, bin, binary), "");
  }
  return root;
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("BunRuntime", () => {
  test("looks in the workspace, then BUN_INSTALL, then the home install, then the PATH, and skips what is missing", async () => {
    const root = await dirOf(["node_modules/.bin"]);
    const home = await dirOf([".bun/bin", "install/bin", "path-a"]);
    const env = {
      BUN_INSTALL: path.join(home, "install"),
      PATH: [path.join(home, "missing"), path.join(home, "path-a"), path.join(home, ".bun", "bin")].join(
        path.delimiter,
      ),
    };
    expect(BunRuntime.candidatesOf({ root, env, home })).toEqual([
      path.join(root, "node_modules", ".bin", binary),
      path.join(home, "install", "bin", binary),
      path.join(home, ".bun", "bin", binary),
      path.join(home, "path-a", binary),
    ]);
    expect(BunRuntime.candidatesOf({ root: await dirOf(), env: {}, home: await dirOf() })).toEqual([]);
  });

  test("takes a configured path alone, relative to the workspace or to the home folder", async () => {
    const root = await dirOf(["node_modules/.bin"]);
    const home = await dirOf([".bun/bin"]);
    const search = { root, env: {}, home };
    expect(BunRuntime.candidatesOf({ ...search, configured: "tools/bun" })).toEqual([path.join(root, "tools", "bun")]);
    expect(BunRuntime.candidatesOf({ ...search, configured: "~/bin/bun" })).toEqual([path.join(home, "bin", "bun")]);
    expect(BunRuntime.candidatesOf({ ...search, configured: path.join(home, "bun") })).toEqual([
      path.join(home, "bun"),
    ]);
  });

  test("accepts Bun 1.5.0 and later", () => {
    expect(["1.5.0", "1.5.1", "1.10.0", "2.0.0"].map(BunRuntime.isSupported)).toEqual([true, true, true, true]);
    expect(["1.4.5", "1.4.99", "0.9.0"].map(BunRuntime.isSupported)).toEqual([false, false, false]);
  });

  test("uses the first Bun new enough and asks each binary for its version once", async () => {
    const root = await dirOf(["node_modules/.bin"]);
    const home = await dirOf([".bun/bin"]);
    const [old, current] = [path.join(root, "node_modules", ".bin", binary), path.join(home, ".bun", "bin", binary)];
    const asked: string[] = [];
    const runtime = new BunRuntime(async (bunPath) => {
      asked.push(bunPath);
      return bunPath === old ? "1.4.5" : "1.5.0";
    });
    const search = { root, env: {}, home };
    expect(await runtime.resolve(search)).toEqual({ ok: true, path: current, version: "1.5.0" });
    expect(await runtime.resolve(search)).toEqual({ ok: true, path: current, version: "1.5.0" });
    expect(asked).toEqual([old, current]);
  });

  test("names the version it found when no Bun is new enough, and asks again once the binary changes", async () => {
    const root = await dirOf(["node_modules/.bin"]);
    const home = await dirOf([".bun/bin"]);
    const [broken, old] = [path.join(root, "node_modules", ".bin", binary), path.join(home, ".bun", "bin", binary)];
    const versions = new Map<string, string | null>([
      [broken, null],
      [old, "1.4.5"],
    ]);
    const runtime = new BunRuntime(async (bunPath) => versions.get(bunPath) ?? null);
    const search = { root, env: {}, home };
    expect(await runtime.resolve(search)).toEqual({ ok: false, path: old, version: "1.4.5" });

    versions.set(old, "1.5.2");
    expect(await runtime.resolve(search)).toEqual({ ok: false, path: old, version: "1.4.5" });
    await writeFile(old, "upgraded");
    expect(await runtime.resolve(search)).toEqual({ ok: true, path: old, version: "1.5.2" });
  });

  test("reports a configured path that is no Bun, and nothing at all when no bun exists", async () => {
    const root = await dirOf();
    const runtime = new BunRuntime(async () => null);
    expect(await runtime.resolve({ root, env: {}, home: root, configured: "tools/bun" })).toEqual({
      ok: false,
      path: path.join(root, "tools", "bun"),
      version: null,
    });
    expect(await runtime.resolve({ root, env: {}, home: root })).toEqual({ ok: false, path: null, version: null });
  });

  test("reads the version of a real Bun and null from anything else", async () => {
    expect(await BunRuntime.versionOf(process.execPath)).toBe(Bun.version);
    expect(await BunRuntime.versionOf(path.join(await dirOf(), binary))).toBeNull();
  });

  test("keeps the message and position of an error and drops the source line quoted above it", () => {
    const stderr = [
      '1 | const token = "s3cr3t" +;',
      "                           ^",
      "error: Unexpected token",
      "    at apps/shop/lib/memo/memo.service.ts:1:26",
      "",
      "error: apps/shop/ui/Card.tsx: sortTailwindcss could not find the order of some classes. It was not formatted.",
    ].join("\n");
    expect(BunRuntime.errorsOf(stderr)).toEqual([
      { message: "Unexpected token", line: 1, column: 26 },
      {
        message:
          "apps/shop/ui/Card.tsx: sortTailwindcss could not find the order of some classes. It was not formatted.",
      },
    ]);
    expect(BunRuntime.errorsOf("")).toEqual([]);
  });

  test("gives a file's path inside the workspace, and none for the root or a file outside it", () => {
    const root = path.join(tmpdir(), "ws");
    expect(BunRuntime.relativeOf(root, path.join(root, "apps", "shop", "a.ts"))).toBe(
      path.join("apps", "shop", "a.ts"),
    );
    expect(BunRuntime.relativeOf(root, root)).toBeNull();
    expect(BunRuntime.relativeOf(root, path.join(tmpdir(), "elsewhere", "a.ts"))).toBeNull();
  });

  test("stops the process when the run is cancelled", async () => {
    const abort = new AbortController();
    const run = BunRuntime.exec(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { signal: abort.signal });
    abort.abort();
    expect(
      await run.then(
        () => "finished",
        () => "stopped",
      ),
    ).toBe("stopped");
  });
});
