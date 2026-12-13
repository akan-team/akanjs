import path from "node:path";

export class HostPlatform {
  static keepsModeBits(platform: NodeJS.Platform = process.platform): boolean {
    return platform !== "win32";
  }

  static hasPosixSignals(platform: NodeJS.Platform = process.platform): boolean {
    return platform !== "win32";
  }

  static system32(...parts: string[]): string {
    return path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", ...parts);
  }

  static tar(platform: NodeJS.Platform = process.platform): string {
    return platform === "win32" ? HostPlatform.system32("tar.exe") : "tar";
  }

  static treeKillCommand(pid: number): string[] {
    return [HostPlatform.system32("taskkill.exe"), "/PID", String(pid), "/T", "/F"];
  }

  static isPlainShellWord(word: string, platform: NodeJS.Platform = process.platform): boolean {
    return (platform === "win32" ? /^[\w@%+=:,./\\-]+$/ : /^[\w@%+=:,./-]+$/).test(word);
  }

  static shellWord(word: string, platform: NodeJS.Platform = process.platform): string {
    if (HostPlatform.isPlainShellWord(word, platform)) return word;
    if (platform === "win32") return `"${word.replaceAll('"', '\\"')}"`;
    return `'${word.replaceAll("'", "'\\''")}'`;
  }
}
