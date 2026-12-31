import { realpathSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ListenPort } from "akanjs/server/lifecycle/listenPort";
import { isPortInUseError } from "akanjs/server/lifecycle/portInUse";
import { ServerLimits } from "akanjs/server/routing/serverLimits";
import { CliError } from "../util/cliError";

interface StartedApp {
  name: string;
  workspace: { workspaceRoot: string };
}

interface DevServer {
  status: string | null;
  pid: number | null;
  appName: string | null;
  workspaceRoot: string | null;
}

interface RunningServer {
  port: number;
  pid: number | null;
}

const textOf = (value: unknown) => (typeof value === "string" ? value : null);

/** The port the gateway of `akan start` is going to listen on, asked about before a build that would end on it. */
export class DevPort {
  static readonly alreadyRunningExitCode = 4;
  static readonly fileName = "dev.port";
  //? A gateway whose `akan start` was just killed still holds the port while it stops.
  static readonly #graceMs = 2_000;
  static readonly #pollMs = 100;

  readonly #port: number | null;
  readonly #hostname: string | undefined;

  constructor(env: { [key: string]: string | undefined }) {
    const port = Number(env.PORT);
    this.#port = Number.isInteger(port) && port > 0 ? port : null;
    this.#hostname = ServerLimits.listenHostname(env);
  }

  /**
   * Resolves once the port is free, and throws who holds it when that is not about to be. Throws as well when `app`
   * runs on another port: both would build into one folder, which a start empties.
   */
  async whenFreeFor(app: StartedApp) {
    const deadline = performance.now() + DevPort.#graceMs;
    while (this.#port !== null && !this.isFree) {
      const server = await DevPort.#devServerOn(this.#port);
      if ((server && server.status !== "stopping") || performance.now() > deadline)
        throw DevPort.#refusal(app, this.#port, server);
      await Bun.sleep(DevPort.#pollMs);
    }
    const running = await DevPort.runningOf(app);
    if (running) throw DevPort.#alreadyRuns(app, running);
  }

  /** Tells the starts after this one where `app` is going to run. */
  async rememberFor(app: StartedApp) {
    if (this.#port === null) return;
    const file = DevPort.#fileOf(app);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `${this.#port}\n`);
  }

  /** The dev server that serves `app` from this checkout now, on whatever port it was started. */
  static async runningOf(app: StartedApp): Promise<RunningServer | null> {
    const port = Number(await readFile(DevPort.#fileOf(app), "utf8").catch(() => ""));
    if (!ListenPort.isOne(port)) return null;
    const server = await DevPort.#devServerOn(port);
    if (!server?.workspaceRoot || server.appName !== app.name || server.status === "stopping") return null;
    return DevPort.#isSameDir(server.workspaceRoot, app.workspace.workspaceRoot) ? { port, pid: server.pid } : null;
  }

  //? Bound as the gateway binds it: a connection would miss a holder that does not answer.
  get isFree() {
    if (this.#port === null) return true;
    try {
      Bun.serve({ port: this.#port, hostname: this.#hostname, fetch: () => new Response(null, { status: 503 }) }).stop(
        true,
      );
      return true;
    } catch (error) {
      if (isPortInUseError(error)) return false;
      throw error;
    }
  }

  static #refusal({ name, workspace }: StartedApp, port: number, server: DevServer | null) {
    if (!server)
      return new CliError(
        "refused",
        `Port ${port} is held by ${DevPort.#listenerOn(port)}, which is no akan dev server. Stop it, or give ${name} another port with AKAN_DEV_PORT.`,
      );
    const elsewhere =
      server.workspaceRoot !== null && !DevPort.#isSameDir(server.workspaceRoot, workspace.workspaceRoot);
    if (server.appName === name && !elsewhere) return DevPort.#alreadyRuns({ name }, { port, pid: server.pid });
    const holder = server.appName
      ? `the dev server of ${server.appName}${elsewhere ? ` in ${server.workspaceRoot}` : ""}`
      : "an akan dev server";
    return new CliError(
      "refused",
      `Port ${port} is held by ${holder}${DevPort.#pidOf(server)}. Stop it (\`akan start ${name} --kill\` does), or give ${name} another port with AKAN_DEV_PORT.`,
    );
  }

  static #alreadyRuns({ name }: Pick<StartedApp, "name">, server: RunningServer) {
    return new CliError(
      "refused",
      `${name} already runs at http://localhost:${server.port}${DevPort.#pidOf(server)}, so nothing was started. Use that server, or replace it with \`akan start ${name} --kill\`.`,
      { exitCode: DevPort.alreadyRunningExitCode },
    );
  }

  static #pidOf({ pid }: { pid: number | null }) {
    return pid === null ? "" : ` (pid ${pid})`;
  }

  static #fileOf({ name, workspace }: StartedApp) {
    return path.join(workspace.workspaceRoot, "local", "apps", name, "runtime", DevPort.fileName);
  }

  static async #devServerOn(port: number): Promise<DevServer | null> {
    const signal = AbortSignal.timeout(DevPort.#graceMs);
    const read = async (route: string) =>
      (await fetch(`http://localhost:${port}/_akan/app/${route}`, { signal })
        .then(async (res) => (res.ok ? await res.json() : null))
        .catch(() => null)) as { [key: string]: unknown } | null;
    const [health, info] = await Promise.all([read("health"), read("info")]);
    if (typeof health?.pid !== "number" && typeof info?.appName !== "string") return null;
    return {
      status: textOf(health?.status),
      pid: typeof health?.pid === "number" ? health.pid : null,
      appName: textOf(info?.appName),
      workspaceRoot: textOf(info?.workspaceRoot),
    };
  }

  //? Windows and a slim Linux image carry no `lsof`: there the holder goes unnamed, and `--kill` lists it.
  static #listenerOn(port: number) {
    try {
      const { stdout } = Bun.spawnSync(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { stderr: "ignore" });
      const [, pid, command] = /^p(\d+)\n(?:.*\n)*?c(.+)$/m.exec(stdout.toString()) ?? [];
      return pid && command ? `pid ${pid} (${command})` : "another program";
    } catch {
      return "another program";
    }
  }

  static #isSameDir(left: string, right: string) {
    const canonical = (dir: string) => {
      try {
        return realpathSync.native(dir);
      } catch {
        return path.resolve(dir);
      }
    };
    return canonical(left) === canonical(right);
  }
}
