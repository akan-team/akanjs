import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { BashOperations } from "@earendil-works/pi-coding-agent";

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
}

const deniedMessagePattern =
  /(?:Operation not permitted|Read-only file system|Permission denied|EPERM|EROFS|sandbox-exec)/i;

const quoteSbpl = (value: string) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export class OsSandbox {
  static readonly seatbeltBinary = "/usr/bin/sandbox-exec";

  static modeFromEnv(): CodeSandboxMode | undefined {
    const raw = process.env.AKAN_CODE_SANDBOX;
    if (raw === "read-only" || raw === "workspace-write" || raw === "danger-full-access") return raw;
    return undefined;
  }

  static isLikelySandboxDenied(stderr: string, exitCode: number): boolean {
    return exitCode !== 0 && deniedMessagePattern.test(stderr);
  }

  static buildSeatbeltProfile(options: OsSandboxOptions): string {
    const home = homedir();
    const deniedReads = [
      path.join(home, ".ssh"),
      path.join(home, ".aws"),
      path.join(home, ".kube"),
      path.join(home, ".akan", "code"),
    ];
    const writable =
      options.mode === "workspace-write"
        ? [
            path.resolve(options.workspaceRoot),
            ...(options.writableDirs ?? []).map((d) => path.resolve(d)),
            "/tmp",
            "/private/tmp",
          ]
        : [];
    const lines = [
      "(version 1)",
      "(allow default)",
      ...deniedReads.map((dir) => `(deny file-read* (subpath "${quoteSbpl(dir)}"))`),
      "(deny file-write*)",
      ...writable.map((dir) => `(allow file-write* (subpath "${quoteSbpl(dir)}"))`),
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
      if (options.mode === "workspace-write") {
        const roots = [
          path.resolve(options.workspaceRoot),
          ...(options.writableDirs ?? []).map((d) => path.resolve(d)),
        ];
        for (const root of roots) args.push("--bind", root, root);
      }
      const home = homedir();
      for (const secret of [".ssh", ".aws", ".kube", ".akan/code"]) {
        const dir = path.join(home, secret);
        if (existsSync(dir)) args.push("--tmpfs", dir);
      }
      args.push("--", ...rawArgv);
      return { wrapped: true, backend: "bwrap", argv: args };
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
          process.env.AKAN_CODE_SANDBOX_ALLOW_FALLBACK !== "1"
        ) {
          throw new Error(
            `OS sandbox (${options.mode}) unavailable: ${wrapped.reason ?? "no backend"}. Set AKAN_CODE_SANDBOX_ALLOW_FALLBACK=1 to allow unsandboxed fallback.`,
          );
        }
        const proc = Bun.spawn(wrapped.argv, {
          cwd,
          stdout: "pipe",
          stderr: "pipe",
          env: execOptions.env ?? process.env,
        });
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
        await Promise.all([pump(proc.stdout), pump(proc.stderr)]);
        const exitCode = await proc.exited;
        if (timer) clearTimeout(timer);
        execOptions.signal?.removeEventListener("abort", onAbort);
        if (timedOut) throw new Error(`timeout:${execOptions.timeout}`);
        if (aborted) throw new Error("aborted");
        return { exitCode };
      },
    };
  }
}
