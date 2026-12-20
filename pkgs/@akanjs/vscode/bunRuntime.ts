import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export interface BunSearch {
  root: string;
  configured?: string;
  env?: Record<string, string | undefined>;
  home?: string;
}

export type BunResolution =
  | { ok: true; path: string; version: string }
  | { ok: false; path: string | null; version: string | null };

export interface BunExec {
  cwd?: string;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface BunRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface BunError {
  message: string;
  line?: number;
  column?: number;
}

const stampOf = (fileName: string) => {
  const stat = statSync(fileName, { throwIfNoEntry: false });
  return stat?.isFile() ? `${stat.mtimeMs}:${stat.size}` : null;
};

const partsOf = (version: string) => {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  return [major, minor, patch];
};

export class BunRuntime {
  //? The floor Akan.js itself runs on; Bun 1.4 takes `lint` for a package.json script name.
  static readonly minimum = "1.5.0";
  static readonly #binary = process.platform === "win32" ? "bun.exe" : "bun";
  static readonly #located = /^\s+at (.+):(\d+):(\d+)$/;

  readonly #probe: (bunPath: string) => Promise<string | null>;
  readonly #versions = new Map<string, Promise<string | null>>();

  constructor(probe: (bunPath: string) => Promise<string | null> = BunRuntime.versionOf) {
    this.#probe = probe;
  }

  //? A configured path stands alone, so a setting that points at the wrong binary is reported instead of passed over.
  static candidatesOf({ root, configured, env = process.env, home = homedir() }: BunSearch) {
    if (configured)
      return [path.resolve(root, configured.startsWith("~/") ? path.join(home, configured.slice(2)) : configured)];
    const dirs = [
      path.join(root, "node_modules", ".bin"),
      ...(env.BUN_INSTALL ? [path.join(env.BUN_INSTALL, "bin")] : []),
      path.join(home, ".bun", "bin"),
      ...(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean),
    ];
    return [...new Set(dirs.map((dir) => path.join(dir, BunRuntime.#binary)))].filter(
      (candidate) => stampOf(candidate) !== null,
    );
  }

  static relativeOf(root: string, fileName: string) {
    const relative = path.relative(root, fileName);
    return relative && !relative.startsWith("..") && !path.isAbsolute(relative) ? relative : null;
  }

  static isSupported(version: string) {
    const needed = partsOf(BunRuntime.minimum);
    for (const [at, found] of partsOf(version).entries()) if (found !== needed[at]) return found > needed[at];
    return true;
  }

  static async versionOf(bunPath: string) {
    try {
      const { code, stdout } = await BunRuntime.exec(bunPath, ["--version"], { timeoutMs: 5000 });
      return code === 0 ? (/^\d+\.\d+\.\d+/.exec(stdout.trim())?.[0] ?? null) : null;
    } catch {
      return null;
    }
  }

  //? stderr quotes the source line above each error; only the message and the position under it are read.
  static errorsOf(stderr: string): BunError[] {
    const lines = stderr.split(/\r?\n/);
    return lines.flatMap((text, index): BunError[] => {
      if (!text.startsWith("error: ")) return [];
      const [, , line, column] = lines[index + 1]?.match(BunRuntime.#located) ?? [];
      const message = text.slice("error: ".length).trim();
      return [line && column ? { message, line: Number(line), column: Number(column) } : { message }];
    });
  }

  static exec(bunPath: string, args: string[], { cwd, input, signal, timeoutMs }: BunExec = {}) {
    return new Promise<BunRun>((resolve, reject) => {
      const child = spawn(bunPath, args, {
        cwd,
        env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
        signal,
        timeout: timeoutMs,
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        stderr += chunk;
      });
      //? A process that exits before reading its input closes the pipe; the exit code already says so.
      child.stdin.on("error", () => undefined);
      child.stdin.end(input ?? "");
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stdout, stderr }));
    });
  }

  async resolve(search: BunSearch): Promise<BunResolution> {
    let rejected: { path: string; version: string | null } | null = null;
    for (const candidate of BunRuntime.candidatesOf(search)) {
      const version = await this.#versionOf(candidate);
      if (version && BunRuntime.isSupported(version)) return { ok: true, path: candidate, version };
      if (!rejected || (rejected.version === null && version !== null)) rejected = { path: candidate, version };
    }
    return { ok: false, path: rejected?.path ?? null, version: rejected?.version ?? null };
  }

  #versionOf(bunPath: string) {
    const key = `${bunPath}:${stampOf(bunPath)}`;
    const known = this.#versions.get(key);
    if (known) return known;
    const version = this.#probe(bunPath);
    this.#versions.set(key, version);
    return version;
  }
}
