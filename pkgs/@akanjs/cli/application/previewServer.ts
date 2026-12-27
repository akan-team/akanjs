import { closeSync, openSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { DevHostEvent } from "@akanjs/devkit/akanApp";
import type { App } from "@akanjs/devkit/command";
import { hasPosixSignals, treeKillCommand } from "akanjs/server/lifecycle/hostPlatform";
import { DevSupervisor } from "./devSupervisor";
import { HostProcessProbe } from "./hostProcessProbe";

interface StartedServer {
  proc: Bun.Subprocess;
  logPath: string;
  settled: Promise<{ state: "ready" | "failed" | "exited"; detail?: string }>;
}

export class PreviewServer {
  static readonly stopGraceMs = 15_000;
  static readonly #groupGraceMs = 2_000;

  //? Detached so one group signal stops gateway, builder and replicas; never `--kill`, the port may be the user's.
  static async start(app: App, port: number, previewDir: string, keep: boolean): Promise<StartedServer> {
    await mkdir(previewDir, { recursive: true });
    const logPath = path.join(previewDir, "server.log");
    const { promise: settled, resolve: settle } = Promise.withResolvers<Awaited<StartedServer["settled"]>>();
    //? One descriptor for both streams, as `>log 2>&1` does; two sinks on one path would overwrite each other.
    const fd = openSync(logPath, "w");
    try {
      const proc = Bun.spawn([process.execPath, Bun.main, "start", app.name, "--plain"], {
        cwd: app.workspace.workspaceRoot,
        //? Supervised, so the host reports its boot over IPC: the health route hides readiness outside the local env.
        env: {
          ...process.env,
          AKAN_DEV_PORT: String(port),
          [DevSupervisor.supervisedEnvKey]: "1",
          ...(keep ? { [DevSupervisor.keptEnvKey]: "1" } : {}),
        },
        stdio: ["ignore", fd, fd],
        detached: true,
        ipc: (message: DevHostEvent) => {
          if (!message || typeof message !== "object") return;
          if ("booted" in message) return;
          if (message.state === "ready") settle({ state: "ready" });
          else if (message.state === "failed")
            settle({ state: "failed", ...(message.detail ? { detail: message.detail } : {}) });
        },
        serialization: "advanced",
        onExit: (_proc, exitCode) => settle({ state: "exited", detail: `exit code ${exitCode}` }),
      });
      return { proc, logPath, settled };
    } finally {
      closeSync(fd);
    }
  }

  static async waitBooted({ settled, logPath }: StartedServer) {
    const { state, detail } = await PreviewServer.#raceTimer(settled, DevSupervisor.bootTimeoutMs, {
      state: "timeout" as const,
      detail: undefined,
    });
    if (state === "ready") return;
    const what = {
      failed: "failed to boot",
      exited: "exited before it booted",
      timeout: `did not boot within ${DevSupervisor.bootTimeoutMs / 1000}s`,
    }[state];
    throw new Error(`The dev server this preview started ${what}${detail ? ` (${detail})` : ""}; see ${logPath}`);
  }

  static stopArgvOf(pid: number, platform: NodeJS.Platform = process.platform) {
    return hasPosixSignals(platform) ? ["kill", "-INT", `-${pid}`] : treeKillCommand(pid);
  }

  static async stop(proc: Bun.Subprocess) {
    if (proc.exitCode !== null) return;
    if (!hasPosixSignals()) {
      await HostProcessProbe.run(PreviewServer.stopArgvOf(proc.pid));
      await PreviewServer.#raceTimer(proc.exited, PreviewServer.stopGraceMs, null);
      return;
    }
    PreviewServer.#signalGroup(proc.pid, "SIGINT");
    await PreviewServer.#raceTimer(proc.exited, PreviewServer.stopGraceMs, null);
    //? The server's exit tells nothing of what it started: an app's own process may take longer, or ignore the signal.
    const deadline = Date.now() + PreviewServer.#groupGraceMs;
    while (PreviewServer.#signalGroup(proc.pid, 0)) {
      if (Date.now() > deadline) return void PreviewServer.#signalGroup(proc.pid, "SIGKILL");
      await Bun.sleep(20);
    }
  }

  /** `false` once nothing is left in the group. */
  static #signalGroup(pid: number, signal: NodeJS.Signals | 0) {
    try {
      return process.kill(-pid, signal);
    } catch {
      return false;
    }
  }

  //? A cleared timer, not `Bun.sleep`: a pending sleep keeps this process alive after the work it raced has won.
  static async #raceTimer<T, F>(work: Promise<T>, ms: number, fallback: F): Promise<T | F> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<F>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    });
    try {
      return await Promise.race([work, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}
