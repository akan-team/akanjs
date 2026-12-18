import { describe, expect, test } from "bun:test";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { tempDirs } from "../test/testHelpers";
import { NativeBuildFolder } from "./nativeBuildFolder";

const makeTempRoot = tempDirs("akan-native-build-folder-");

describe("NativeBuildFolder", () => {
  test("finds nothing held in a folder no build has made yet, or whose app is not running", async () => {
    const root = await makeTempRoot();
    expect(await NativeBuildFolder.heldFile(path.join(root, "build", "windows"))).toBeNull();

    const appDir = path.join(root, "build", "windows", "Board");
    await mkdir(appDir, { recursive: true });
    await writeFile(path.join(appDir, "board.exe"), "MZ");
    await writeFile(path.join(appDir, "akan_native_desktop.dll"), "MZ");
    expect(await NativeBuildFolder.heldFile(path.join(root, "build", "windows"))).toBeNull();
    await NativeBuildFolder.assertFree(path.join(root, "build", "windows"));
  });

  test("names the .exe beside a held .dll as the program to quit", async () => {
    const appDir = path.join(await makeTempRoot(), "ZiPR");
    await mkdir(appDir, { recursive: true });
    await writeFile(path.join(appDir, "akan_native_desktop.dll"), "MZ");
    expect(await NativeBuildFolder.programOf(path.join(appDir, "akan_native_desktop.dll"))).toBe(
      path.join(appDir, "akan_native_desktop.dll"),
    );

    await writeFile(path.join(appDir, "zipr.exe"), "MZ");
    expect(await NativeBuildFolder.programOf(path.join(appDir, "akan_native_desktop.dll"))).toBe(
      path.join(appDir, "zipr.exe"),
    );
    expect(await NativeBuildFolder.programOf(path.join(appDir, "zipr.exe"))).toBe(path.join(appDir, "zipr.exe"));
  });

  test.skipIf(process.platform !== "win32")("names the running .exe before anything builds", async () => {
    const root = await makeTempRoot();
    const outDir = path.join(root, "build", "windows");
    const exe = path.join(outDir, "Board", "board.exe");
    await mkdir(path.dirname(exe), { recursive: true });
    await copyFile(path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "PING.EXE"), exe);
    const running = Bun.spawn([exe, "-n", "30", "127.0.0.1"], { stdout: "ignore", stderr: "ignore" });
    try {
      await Bun.sleep(500);
      expect(await NativeBuildFolder.heldFile(outDir)).toBe(exe);
      await expect(NativeBuildFolder.assertFree(outDir)).rejects.toThrow(`${exe} is in use`);
    } finally {
      running.kill();
      await running.exited;
    }
  });
});
