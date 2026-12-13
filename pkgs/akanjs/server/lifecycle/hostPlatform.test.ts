import { describe, expect, test } from "bun:test";
import { HostPlatform } from "./hostPlatform";

describe("HostPlatform", () => {
  test("only Windows lacks mode bits (a file takes its folder's access list) and POSIX signals (no process groups, no SIGTERM to trap)", () => {
    for (const platform of ["linux", "darwin", "freebsd"] as const) {
      expect(HostPlatform.keepsModeBits(platform)).toBe(true);
      expect(HostPlatform.hasPosixSignals(platform)).toBe(true);
    }
    expect(HostPlatform.keepsModeBits("win32")).toBe(false);
    expect(HostPlatform.hasPosixSignals("win32")).toBe(false);
  });

  test("a System32 tool is named by its full path, so no same-named program in the current folder or on PATH runs instead", () => {
    const saved = process.env.SystemRoot;
    try {
      process.env.SystemRoot = "D:\\Win";
      expect(HostPlatform.system32("tar.exe")).toBe("D:\\Win\\System32\\tar.exe");
      expect(HostPlatform.system32("WindowsPowerShell", "v1.0", "powershell.exe")).toBe(
        "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      );
      delete process.env.SystemRoot;
      expect(HostPlatform.system32("tar.exe")).toBe("C:\\Windows\\System32\\tar.exe");
    } finally {
      if (saved === undefined) delete process.env.SystemRoot;
      else process.env.SystemRoot = saved;
    }
  });

  test("Windows tars with its own bsdtar, since a GNU tar ahead of it on PATH (Git's) reads `C:` as a remote host", () => {
    expect(HostPlatform.tar("win32")).toBe(HostPlatform.system32("tar.exe"));
    expect(HostPlatform.tar("linux")).toBe("tar");
    expect(HostPlatform.tar("darwin")).toBe("tar");
  });

  test("a tree kill ends the process and everything it started", () => {
    expect(HostPlatform.treeKillCommand(4242)).toEqual([
      HostPlatform.system32("taskkill.exe"),
      "/PID",
      "4242",
      "/T",
      "/F",
    ]);
  });

  test("a POSIX shell word is single-quoted, and a backslash, an escape there, forces quoting", () => {
    expect(HostPlatform.shellWord("apps/web", "linux")).toBe("apps/web");
    expect(HostPlatform.shellWord("it's main", "darwin")).toBe(`'it'\\''s main'`);
    expect(HostPlatform.shellWord("C:\\work", "linux")).toBe(`'C:\\work'`);
    expect(HostPlatform.isPlainShellWord("C:\\work", "linux")).toBe(false);
  });

  test("a Windows shell word is double-quoted, since cmd and PowerShell take no single quotes, and a backslash path needs none", () => {
    expect(HostPlatform.shellWord("C:\\work\\app", "win32")).toBe("C:\\work\\app");
    expect(HostPlatform.isPlainShellWord("C:\\work", "win32")).toBe(true);
    expect(HostPlatform.shellWord(`say "hi"`, "win32")).toBe(`"say \\"hi\\""`);
    expect(HostPlatform.shellWord("it's", "win32")).toBe(`"it's"`);
  });
});
