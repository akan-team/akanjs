import { existsSync, lstatSync, readFileSync, rmdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { AkanCodeEnv, akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { codeAgentDeniedPaths, type CodeAgentProfile } from "../wire";
import { realOrResolved } from "./codePaths";
import { CodeProcessGroup, type CodeProcessOptions, type CodeProcessResult } from "./CodeProcessGroup";

export type CodeSandboxMode = "read-only" | "workspace-write" | "danger-full-access";

export interface OsSandboxOptions {
  mode: CodeSandboxMode;
  workspaceRoot: string;
  writableDirs?: string[];
  allowNetwork?: boolean;
  /** The profile's `paths.deny`: its `~/` entries are hidden as well as the preset list's. */
  deny?: string[];
  home?: string;
  platform?: NodeJS.Platform;
  bwrapPath?: string | null;
  seatbeltPath?: string | null;
}

export interface OsSandboxResult {
  wrapped: boolean;
  backend: "seatbelt" | "bwrap" | "none";
  argv: string[];
  reason?: string;
  tempMountpoints?: string[];
}

const deniedMessagePattern =
  /(?:Operation not permitted|Read-only file system|Permission denied|EPERM|EROFS|sandbox-exec)/i;

//? An allowlist: a provider key, a token or a proxy secret has no name a denylist could predict.
const passedEnv = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TERM",
  "COLORTERM",
  "LANG",
  "LANGUAGE",
  "TZ",
  "TMP",
  "TEMP",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "PATHEXT",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "NO_COLOR",
  "FORCE_COLOR",
  "CI",
  "PI_SESSION_ID",
  "PI_SESSION_FILE",
  "PI_PROVIDER",
  "PI_MODEL",
  "PI_REASONING_LEVEL",
]);

//? What git, Bun, node, Python and Xcode's compilers look up: accounts, logs, the temporary folder, file watching.
const reachableServices = [
  "com.apple.system.opendirectoryd.libinfo",
  "com.apple.system.opendirectoryd.membership",
  "com.apple.system.logger",
  "com.apple.logd",
  "com.apple.system.notification_center",
  "com.apple.bsd.dirhelper",
  "com.apple.FSEvents",
];

const quoteSbpl = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const expandCanonical = (paths: string[]): string[] => {
  const out = new Set<string>();
  for (const entry of paths) {
    const resolved = path.resolve(entry);
    out.add(resolved);
    out.add(realOrResolved(resolved));
  }
  return [...out];
};

const existsOrLstat = (target: string): "dir" | "file" | "dangling" | "missing" => {
  try {
    const lst = lstatSync(target);
    if (lst.isSymbolicLink()) {
      try {
        return statSync(target).isDirectory() ? "dir" : "file";
      } catch {
        return "dangling";
      }
    }
    return lst.isDirectory() ? "dir" : "file";
  } catch {
    return "missing";
  }
};

/**
 * Resolves `.git` (and a worktree's gitdir/commondir when `.git` is a pointer file) across all writable roots so
 * OS sandboxes bind them read-only and prevent sandboxed bash from writing `core.fsmonitor` or hooks.
 */
const resolveGitProtectedPaths = (roots: string[]): { path: string; isDir: boolean }[] => {
  const seen = new Set<string>();
  const out: { path: string; isDir: boolean }[] = [];
  const add = (target: string, isDir: boolean) => {
    for (const candidate of expandCanonical([target])) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        out.push({ path: candidate, isDir });
      }
    }
  };
  for (const rawRoot of roots) {
    const root = path.resolve(rawRoot);
    const dotGit = path.join(root, ".git");
    const kind = existsOrLstat(dotGit);
    if (kind === "missing" || kind === "dir" || kind === "dangling") {
      add(dotGit, kind !== "dangling");
      continue;
    }
    add(dotGit, false);
    try {
      const raw = readFileSync(dotGit, "utf8");
      const match = /^gitdir:\s*(.+)$/m.exec(raw);
      if (match?.[1]) {
        const gitDir = path.resolve(root, match[1].trim());
        add(gitDir, true);
        const commonFile = path.join(gitDir, "commondir");
        if (existsSync(commonFile)) {
          const commonRel = readFileSync(commonFile, "utf8").trim();
          if (commonRel) add(path.resolve(gitDir, commonRel), true);
        }
      }
    } catch {
      add(dotGit, true);
    }
  }
  return out;
};

export class OsSandbox {
  static readonly seatbeltBinary = "/usr/bin/sandbox-exec";
  static readonly #tempMountRefs = new Map<string, number>();
  static #exitHooked: boolean = false;
  static #darwinUserTemp: string[] | undefined;

  static #retainMountpoint(mp: string) {
    const key = path.resolve(mp);
    OsSandbox.#tempMountRefs.set(key, (OsSandbox.#tempMountRefs.get(key) ?? 0) + 1);
    if (!OsSandbox.#exitHooked) {
      OsSandbox.#exitHooked = true;
      process.once("exit", () => {
        for (const leftover of OsSandbox.#tempMountRefs.keys()) {
          try {
            rmdirSync(leftover);
          } catch {}
        }
        OsSandbox.#tempMountRefs.clear();
      });
    }
  }

  static #releaseMountpoint(mp: string) {
    const key = path.resolve(mp);
    const next = (OsSandbox.#tempMountRefs.get(key) ?? 1) - 1;
    if (next > 0) {
      OsSandbox.#tempMountRefs.set(key, next);
      return;
    }
    OsSandbox.#tempMountRefs.delete(key);
    try {
      rmdirSync(key);
    } catch {}
  }

  static modeFromEnv(): CodeSandboxMode | undefined {
    const raw = AkanCodeEnv.get("AKAN_CODE_SANDBOX");
    if (raw === "read-only" || raw === "workspace-write" || raw === "danger-full-access") return raw;
    return undefined;
  }

  static forProfile(profile: CodeAgentProfile, workspaceRoot: string): OsSandboxOptions | undefined {
    const mode = profile.sandbox ?? OsSandbox.modeFromEnv();
    if (mode !== "read-only" && mode !== "workspace-write") return undefined;
    return { mode, workspaceRoot, ...(profile.paths.deny ? { deny: profile.paths.deny } : {}) };
  }

  static isLikelySandboxDenied(stderr: string, exitCode: number): boolean {
    return exitCode !== 0 && deniedMessagePattern.test(stderr);
  }

  static env(source: Record<string, string | undefined>): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(source))
      if (value !== undefined && (passedEnv.has(key.toUpperCase()) || key.startsWith("LC_"))) env[key] = value;
    return env;
  }

  //? A sandboxed `cat` reaches a credential store the file tools' deny list refuses, so the sandbox hides it too.
  static hiddenPaths(deny: string[] = [], home = homedir()): string[] {
    const hidden = new Set([path.resolve(akanCodePaths.globalDir())]);
    for (const pattern of [...codeAgentDeniedPaths, ...deny]) {
      if (!pattern.startsWith("~/")) continue;
      const rest = pattern.endsWith("/**") ? pattern.slice(2, -3) : pattern.slice(2);
      if (rest && !/[*?[{]/.test(rest)) hidden.add(path.join(home, rest));
    }
    return [...hidden];
  }

  //? macOS `mktemp` ignores TMPDIR and always writes here, so a shell with its own TMPDIR would lose it.
  static #darwinUserTempDirs(): string[] {
    if (process.platform !== "darwin") return [];
    OsSandbox.#darwinUserTemp ??= [
      Bun.spawnSync(["/usr/bin/getconf", "DARWIN_USER_TEMP_DIR"], { stderr: "ignore" }).stdout.toString().trim(),
    ].filter((dir) => path.isAbsolute(dir));
    return OsSandbox.#darwinUserTemp;
  }

  static buildSeatbeltProfile(options: OsSandboxOptions): string {
    const deniedReads = expandCanonical(OsSandbox.hiddenPaths(options.deny, options.home));
    const roots = [options.workspaceRoot, ...(options.writableDirs ?? [])];
    const writable =
      options.mode === "workspace-write"
        ? expandCanonical([...roots, "/tmp", "/private/tmp", tmpdir(), ...OsSandbox.#darwinUserTempDirs()])
        : [];
    const gitProtected = options.mode === "workspace-write" ? resolveGitProtectedPaths(roots) : [];
    const lines = [
      "(version 1)",
      "(allow default)",
      ...deniedReads.map((dir) => `(deny file-read* (subpath "${quoteSbpl(dir)}"))`),
      "(deny file-write*)",
      //? A bare deny also refuses /dev/null and the fds, which bash redirections and Apple's git shim (xcrun) open.
      '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (regex #"^/dev/fd/[0-9]+$"))',
      ...writable.map((dir) => `(allow file-write* (subpath "${quoteSbpl(dir)}"))`),
      // Placed after workspace allow so Seatbelt's last-match rule denies writes into `.git` and worktree gitdirs.
      ...gitProtected.map((entry) =>
        entry.isDir
          ? `(deny file-write* (subpath "${quoteSbpl(entry.path)}"))`
          : `(deny file-write* (literal "${quoteSbpl(entry.path)}"))`,
      ),
    ];
    if (!options.allowNetwork) lines.push("(deny network-outbound)");
    //? A program another service starts (`open`, Apple events, a simulator) or a setting it saves is outside the sandbox.
    lines.push(
      "(deny job-creation lsopen appleevent-send)",
      "(deny mach-lookup)",
      "(deny signal)",
      "(allow signal (target same-sandbox))",
      `(allow mach-lookup ${reachableServices.map((name) => `(global-name "${name}")`).join(" ")})`,
    );
    return lines.join("\n");
  }

  static wrap(command: string, options: OsSandboxOptions): OsSandboxResult {
    return OsSandbox.wrapArgv(OsSandbox.#bash(command), options);
  }

  //? Not a login shell: ~/.profile is where a person exports their tokens, and PATH already comes from this process.
  static #bash(command: string) {
    return ["bash", "-c", command];
  }

  static wrapArgv(rawArgv: string[], options: OsSandboxOptions): OsSandboxResult {
    if (options.mode === "danger-full-access")
      return { wrapped: false, backend: "none", argv: rawArgv, reason: "danger-full-access disables sandboxing" };

    const platform = options.platform ?? process.platform;
    if (platform === "darwin") {
      const bin =
        options.seatbeltPath !== undefined
          ? options.seatbeltPath
          : existsSync(OsSandbox.seatbeltBinary)
            ? OsSandbox.seatbeltBinary
            : null;
      if (!bin) return { wrapped: false, backend: "none", argv: rawArgv, reason: "sandbox-exec not found" };
      const profile = OsSandbox.buildSeatbeltProfile(options);
      return { wrapped: true, backend: "seatbelt", argv: [bin, "-p", profile, ...rawArgv] };
    }

    if (platform === "linux") {
      const bin = options.bwrapPath !== undefined ? options.bwrapPath : Bun.which("bwrap");
      if (!bin) return { wrapped: false, backend: "none", argv: rawArgv, reason: "bwrap not installed" };
      //? Its own PID namespace dies with it, so nothing it started in the background (setsid, nohup, a dev server)
      //? outlives the call holding the output pipes open.
      const args: string[] = [
        bin,
        "--die-with-parent",
        "--unshare-pid",
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--tmpfs",
        "/tmp",
      ];
      if (!options.allowNetwork) args.push("--unshare-net");
      const tempMountpoints: string[] = [];
      if (options.mode === "workspace-write") {
        const roots = [
          path.resolve(options.workspaceRoot),
          ...(options.writableDirs ?? []).map((d) => path.resolve(d)),
        ];
        for (const root of roots) args.push("--bind", root, root);
        const bound = new Set<string>();
        for (const entry of resolveGitProtectedPaths(roots)) {
          const canonical = realOrResolved(entry.path);
          if (bound.has(canonical)) continue;
          bound.add(canonical);
          const resolvedKey = path.resolve(entry.path);
          const kind = existsOrLstat(entry.path);
          if (
            OsSandbox.#tempMountRefs.has(resolvedKey) ||
            (kind === "missing" && existsSync(path.dirname(entry.path)))
          ) {
            args.push("--tmpfs", entry.path, "--remount-ro", entry.path);
            tempMountpoints.push(entry.path);
          } else if (kind === "dir" || kind === "file") {
            args.push("--ro-bind", entry.path, entry.path);
          }
        }
      }
      for (const hidden of OsSandbox.hiddenPaths(options.deny, options.home)) {
        const kind = existsOrLstat(hidden);
        if (kind === "dir") args.push("--tmpfs", hidden);
        else if (kind === "file") args.push("--ro-bind", "/dev/null", hidden);
      }
      args.push("--", ...rawArgv);
      return {
        wrapped: true,
        backend: "bwrap",
        argv: args,
        ...(tempMountpoints.length ? { tempMountpoints } : {}),
      };
    }

    return { wrapped: false, backend: "none", argv: rawArgv, reason: `OS sandbox unsupported on ${platform}` };
  }

  static async run(
    argv: string[],
    options: OsSandboxOptions,
    child: CodeProcessOptions,
    setEnv: Record<string, string> = {},
  ): Promise<CodeProcessResult> {
    const wrapped = OsSandbox.wrapArgv(argv, options);
    if (
      !wrapped.wrapped &&
      options.mode !== "danger-full-access" &&
      AkanCodeEnv.get("AKAN_CODE_SANDBOX_ALLOW_FALLBACK") !== "1"
    ) {
      throw new Error(
        `OS sandbox (${options.mode}) unavailable: ${wrapped.reason ?? "no backend"}. Set AKAN_CODE_SANDBOX_ALLOW_FALLBACK=1 to allow unsandboxed fallback.`,
      );
    }
    const retained = wrapped.tempMountpoints ?? [];
    for (const mp of retained) OsSandbox.#retainMountpoint(mp);
    try {
      return await CodeProcessGroup.run(wrapped.argv, { ...child, env: { ...OsSandbox.env(child.env), ...setEnv } });
    } finally {
      for (const mp of retained) OsSandbox.#releaseMountpoint(mp);
    }
  }

  static createBashOperations(options: OsSandboxOptions): BashOperations {
    return {
      exec: async (command, cwd, execOptions) => {
        if (execOptions.signal?.aborted) throw new Error("aborted");
        const { timeout } = execOptions;
        const result = await OsSandbox.run(OsSandbox.#bash(command), options, {
          cwd,
          env: execOptions.env ?? process.env,
          onData: (chunk) => execOptions.onData(chunk),
          ...(execOptions.signal ? { signal: execOptions.signal } : {}),
          ...(timeout && timeout > 0 ? { timeoutMs: timeout * 1_000 } : {}),
        });
        if (result.timedOut) throw new Error(`timeout:${timeout}`);
        if (result.aborted) throw new Error("aborted");
        return { exitCode: result.exitCode };
      },
    };
  }
}
