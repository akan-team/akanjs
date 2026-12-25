import path from "node:path";

export const keepsModeBits = (platform: NodeJS.Platform = process.platform): boolean => platform !== "win32";

export const hasPosixSignals = (platform: NodeJS.Platform = process.platform): boolean => platform !== "win32";

export const system32Path = (...parts: string[]): string =>
  path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);

export const tarCommand = (platform: NodeJS.Platform = process.platform): string =>
  platform === "win32" ? system32Path("tar.exe") : "tar";

//? `git archive` writes a UTF-8 name with no header that says so, and Windows' tar reads such a name in the OEM code page.
export const gitTarOptions = (platform: NodeJS.Platform = process.platform): string[] =>
  platform === "win32" ? ["--options", "hdrcharset=UTF-8"] : [];

export const treeKillCommand = (pid: number): string[] => [
  system32Path("taskkill.exe"),
  "/PID",
  String(pid),
  "/T",
  "/F",
];

export const isPlainShellWord = (word: string, platform: NodeJS.Platform = process.platform): boolean =>
  (platform === "win32" ? /^[\w@%+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/).test(word);

export const shellWord = (word: string, platform: NodeJS.Platform = process.platform): string => {
  if (isPlainShellWord(word, platform)) return word;
  if (platform === "win32") return `"${word.replaceAll('"', '\\"')}"`;
  return `'${word.replaceAll("'", "'\\''")}'`;
};
