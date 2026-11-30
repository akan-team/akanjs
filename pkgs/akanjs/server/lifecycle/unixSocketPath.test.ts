import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { AkanError } from "../../base/akanError";
import { UnixSocketPath, UnixSocketPathTooLongError } from "./unixSocketPath";

const windowsTemp = "C:\\Users\\someone\\AppData\\Local\\Temp";
const windows = { platform: "win32", tempDir: windowsTemp } as const;
const childName = "akan-child-0a1b2c3d-00.sock";
const controlName = "akan-control.sock";

const windowsFolderOf = (length: number) => {
  const base = "C:\\Users\\someone\\Documents\\work\\";
  return `${base}${"w".repeat(length - base.length - "\\runtime".length)}\\runtime`;
};

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("UnixSocketPath", () => {
  test("holds only Windows to a limit, where Bun binds past sun_path elsewhere", () => {
    expect(UnixSocketPath.limitOf("win32")).toBe(107);
    expect(UnixSocketPath.limitOf("darwin")).toBeNull();
    expect(UnixSocketPath.limitOf("linux")).toBeNull();
  });

  test("keeps a socket in its runtime folder up to 107 bytes on Windows and moves it from 108", () => {
    const fits = windowsFolderOf(107 - childName.length - 1);
    const over = windowsFolderOf(108 - childName.length - 1);

    expect(UnixSocketPath.pathFor(fits, childName, windows)).toBe(`${fits}\\${childName}`);
    expect(UnixSocketPath.pathFor(fits, childName, windows)).toHaveLength(107);
    expect(UnixSocketPath.dirFor(over, childName, windows)).toBe(UnixSocketPath.fallbackDirOf(over, windows));
  });

  test("moves a 150-character Windows runtime folder's sockets to a short folder of its own under temp", () => {
    const runtimeDir = windowsFolderOf(150);
    const child = UnixSocketPath.pathFor(runtimeDir, childName, windows);
    const control = UnixSocketPath.pathFor(runtimeDir, controlName, windows);

    expect(child).toMatch(
      /^C:\\Users\\someone\\AppData\\Local\\Temp\\akan-[0-9a-f]{12}\\akan-child-0a1b2c3d-00\.sock$/,
    );
    expect(UnixSocketPath.lengthOf(child)).toBeLessThanOrEqual(107);
    expect(path.win32.dirname(control)).toBe(path.win32.dirname(child));
    expect(path.win32.basename(control)).toBe(controlName);
    expect(() => UnixSocketPath.assertFits(child, windows)).not.toThrow();
  });

  test("gives each runtime folder its own fallback, whichever case its path is spelled in", () => {
    const runtimeDir = windowsFolderOf(150);
    const other = runtimeDir.replace("\\work\\", "\\play\\");

    expect(UnixSocketPath.fallbackDirOf(runtimeDir, windows)).toBe(UnixSocketPath.fallbackDirOf(runtimeDir, windows));
    expect(UnixSocketPath.fallbackDirOf(runtimeDir.toLowerCase(), windows)).toBe(
      UnixSocketPath.fallbackDirOf(runtimeDir, windows),
    );
    expect(UnixSocketPath.fallbackDirOf(other, windows)).not.toBe(UnixSocketPath.fallbackDirOf(runtimeDir, windows));
  });

  test("leaves a long runtime folder alone on macOS and Linux", () => {
    const runtimeDir = `/Users/someone/${"w".repeat(150)}/runtime`;

    for (const platform of ["darwin", "linux"] as const)
      expect(UnixSocketPath.pathFor(runtimeDir, childName, { platform })).toBe(`${runtimeDir}/${childName}`);
  });

  test("falls back within macOS's own sun_path when a POSIX limit is set", () => {
    const site = {
      platform: "darwin",
      limit: 103,
      tempDir: "/var/folders/xy/abcdefghijklmnopqrstuvwxyz0000/T",
    } as const;
    const socketPath = UnixSocketPath.pathFor(`/Users/someone/${"w".repeat(150)}/runtime`, childName, site);

    expect(socketPath.startsWith(`${site.tempDir}/akan-`)).toBe(true);
    expect(UnixSocketPath.lengthOf(socketPath)).toBeLessThanOrEqual(103);
  });

  test("refuses a path still too long in temp, naming the path, its length and the limit", () => {
    const site = { platform: "win32", tempDir: `C:\\${"t".repeat(80)}` } as const;
    const socketPath = UnixSocketPath.pathFor(windowsFolderOf(150), childName, site);

    expect(socketPath.startsWith(site.tempDir)).toBe(true);
    let refused: unknown;
    try {
      UnixSocketPath.assertFits(socketPath, site);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(UnixSocketPathTooLongError);
    expect(AkanError.is(refused, "unixSocketPathTooLong")).toBe(true);
    const error = refused as UnixSocketPathTooLongError;
    expect(error.length).toBe(socketPath.length);
    expect(error.message).toContain(socketPath);
    expect(error.message).toContain(`is ${socketPath.length} bytes long`);
    expect(error.message).toContain("Windows allows at most 107");
  });

  test("counts bytes, so a non-ASCII folder name reaches the limit sooner", () => {
    const runtimeDir = `C:\\Users\\${"한".repeat(25)}\\runtime`;

    expect(runtimeDir.length + 1 + childName.length).toBeLessThan(107);
    expect(UnixSocketPath.dirFor(runtimeDir, childName, windows)).toBe(
      UnixSocketPath.fallbackDirOf(runtimeDir, windows),
    );
  });

  test("prepares the fallback as a folder only its user enters, and refuses before creating anything", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "akan-sockpath-"));
    roots.push(root);
    const runtimeDir = path.join(root, "w".repeat(120), "runtime");
    const limit = spyOn(UnixSocketPath, "limitOf").mockReturnValue(107);
    try {
      const fallback = UnixSocketPath.fallbackDirOf(runtimeDir);
      roots.push(fallback);
      const socketPath = await UnixSocketPath.prepare(runtimeDir, childName);

      expect(socketPath).toBe(path.join(fallback, childName));
      expect(statSync(fallback).isDirectory()).toBe(true);
      if (process.platform !== "win32") expect(statSync(fallback).mode & 0o077).toBe(0);

      limit.mockReturnValue(20);
      const other = path.join(root, "other", "runtime");
      expect(await UnixSocketPath.prepare(other, childName).catch((error: unknown) => error)).toBeInstanceOf(
        UnixSocketPathTooLongError,
      );
      expect(existsSync(UnixSocketPath.fallbackDirOf(other))).toBe(false);
    } finally {
      limit.mockRestore();
    }
  });
});
