import path from "node:path";

export { isPlainShellWord, shellWord } from "../../common/shellWord";

/** @internal */
export const keepsModeBits = (platform: NodeJS.Platform = process.platform): boolean => platform !== "win32";

/** @internal */
export const hasPosixSignals = (platform: NodeJS.Platform = process.platform): boolean => platform !== "win32";

/** @internal */
export const system32Path = (...parts: string[]): string =>
  path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);

/** @internal */
export const tarCommand = (platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? system32Path("tar.exe") : "tar";

/** @internal */
export const treeKillCommand = (pid: number): string[] => [
  system32Path("taskkill.exe"),
  "/PID",
  String(pid),
  "/T",
  "/F",
];
