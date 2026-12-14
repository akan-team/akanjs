import { existsSync, lstatSync, readFileSync, rmdirSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { AkanCodeEnv } from "@akanjs/devkit/codeAgent";
import type { BashOperations } from "@earendil-works/pi-coding-agent";
import { realOrResolved } from "./codePaths";

export type CodeSandboxMode = "read-only" | "workspace-write" | "danger-full-access";

export interface OsSandboxOptions {
  mode: CodeSandboxMode;
  workspaceRoot: string;
  writableDirs?: string[];
  allowNetwork?: boolean;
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

  static isLikelySandboxDenied(stderr: string, exitCode: number): boolean {
    return exitCode !== 0 && deniedMessagePattern.test(stderr);
  }

  static buildSeatbeltProfile(options: OsSandboxOptions): string {
    const home = homedir();
    const deniedReads = expandCanonical([
      path.join(home, ".ssh"),
      path.join(home, ".aws"),
      path.join(home, ".kube"),
      path.join(home, ".akan", "code"),
    ]);
    const roots = [options.workspaceRoot, ...(options.writableDirs ?? [])];
    const writable =
      options.mode === "workspace-write" ? expandCanonical([...roots, "/tmp", "/private/tmp", tmpdir()]) : [];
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
    return lines.join("\n");
  }

  static wrap(command: string, options: OsSandboxOptions): OsSandboxResult {
    const rawArgv = ["bash", "-lc", command];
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
      const args: string[] = [
        bin,
        "--die-with-parent",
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
      const home = homedir();
      for (const secret of [".ssh", ".aws", ".kube", ".akan/code"]) {
        const dir = path.join(home, secret);
        if (existsSync(dir)) args.push("--tmpfs", dir);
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

  static createBashOperations(options: OsSandboxOptions): BashOperations {
    return {
      exec: async (command, cwd, execOptions) => {
        if (execOptions.signal?.aborted) throw new Error("aborted");
        const wrapped = OsSandbox.wrap(command, options);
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
        let proc: ReturnType<typeof Bun.spawn>;
        try {
          proc = Bun.spawn(wrapped.argv, {
            cwd,
            stdout: "pipe",
            stderr: "pipe",
            env: execOptions.env ?? process.env,
          });
        } catch (error: unknown) {
          for (const mp of retained) OsSandbox.#releaseMountpoint(mp);
          throw error;
        }
        let timedOut = false;
        let aborted = false;
        const terminate = () => {
          try {
            proc.kill("SIGTERM");
          } catch {}
          const killTimer = setTimeout(() => {
            try {
              proc.kill("SIGKILL");
            } catch {}
          }, 1_500);
          killTimer.unref?.();
        };
        const onAbort = () => {
          aborted = true;
          terminate();
        };
        execOptions.signal?.addEventListener("abort", onAbort, { once: true });
        const timer =
          execOptions.timeout && execOptions.timeout > 0
            ? setTimeout(() => {
                timedOut = true;
                terminate();
              }, execOptions.timeout * 1_000)
            : undefined;
        timer?.unref?.();
        const pump = async (stream: ReadableStream<Uint8Array>) => {
          try {
            for await (const chunk of stream) execOptions.onData(Buffer.from(chunk));
          } catch {}
        };
        try {
          await Promise.all([
            pump(proc.stdout as ReadableStream<Uint8Array>),
            pump(proc.stderr as ReadableStream<Uint8Array>),
          ]);
          const exitCode = await proc.exited;
          if (timedOut) throw new Error(`timeout:${execOptions.timeout}`);
          if (aborted) throw new Error("aborted");
          return { exitCode };
        } finally {
          if (timer) clearTimeout(timer);
          execOptions.signal?.removeEventListener("abort", onAbort);
          for (const mp of retained) OsSandbox.#releaseMountpoint(mp);
        }
      },
    };
  }
}
