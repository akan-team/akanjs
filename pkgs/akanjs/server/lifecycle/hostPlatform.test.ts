import { describe, expect, test } from "bun:test";
import {
  gitTarOptions,
  hasPosixSignals,
  isPlainShellWord,
  keepsModeBits,
  shellWord,
  system32Path,
  tarCommand,
  treeKillCommand,
} from "./hostPlatform";

describe("host platform facts", () => {
  test("only Windows lacks mode bits (a file takes its folder's access list) and POSIX signals (no process groups, no SIGTERM to trap)", () => {
    for (const platform of ["linux", "darwin", "freebsd"] as const) {
      expect(keepsModeBits(platform)).toBe(true);
      expect(hasPosixSignals(platform)).toBe(true);
    }
    expect(keepsModeBits("win32")).toBe(false);
    expect(hasPosixSignals("win32")).toBe(false);
  });

  test("a System32 tool is named by its full path, so no same-named program in the current folder or on PATH runs instead", () => {
    const saved = process.env.SystemRoot;
    try {
      process.env.SystemRoot = "D:\\Win";
      expect(system32Path("tar.exe")).toBe("D:\\Win\\System32\\tar.exe");
      expect(system32Path("WindowsPowerShell", "v1.0", "powershell.exe")).toBe(
        "D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      );
      delete process.env.SystemRoot;
      expect(system32Path("tar.exe")).toBe("C:\\Windows\\System32\\tar.exe");
    } finally {
      if (saved === undefined) delete process.env.SystemRoot;
      else process.env.SystemRoot = saved;
    }
  });

  test("Windows tars with its own bsdtar, since a GNU tar ahead of it on PATH (Git's) reads `C:` as a remote host", () => {
    expect(tarCommand("win32")).toBe(system32Path("tar.exe"));
    expect(tarCommand("linux")).toBe("tar");
    expect(tarCommand("darwin")).toBe("tar");
  });

  test("Windows' tar is told that git's file names are UTF-8, by an option GNU tar does not know", () => {
    expect(gitTarOptions("win32")).toEqual(["--options", "hdrcharset=UTF-8"]);
    expect(gitTarOptions("linux")).toEqual([]);
    expect(gitTarOptions("darwin")).toEqual([]);
  });

  test("a tree kill ends the process and everything it started", () => {
    expect(treeKillCommand(4242)).toEqual([system32Path("taskkill.exe"), "/PID", "4242", "/T", "/F"]);
  });

  test("a POSIX shell word is single-quoted, and a backslash, an escape there, forces quoting", () => {
    expect(shellWord("apps/web", "linux")).toBe("apps/web");
    expect(shellWord("it's main", "darwin")).toBe(`'it'\\''s main'`);
    expect(shellWord("C:\\work", "linux")).toBe(`'C:\\work'`);
    expect(isPlainShellWord("C:\\work", "linux")).toBe(false);
  });

  test("a Windows shell word is double-quoted, since cmd and PowerShell take no single quotes, and a backslash path needs none", () => {
    expect(shellWord("C:\\work\\app", "win32")).toBe("C:\\work\\app");
    expect(isPlainShellWord("C:\\work", "win32")).toBe(true);
    expect(shellWord(`say "hi"`, "win32")).toBe(`"say \\"hi\\""`);
    expect(shellWord("it's", "win32")).toBe(`"it's"`);
  });
});
