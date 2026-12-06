import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { AkanError, type PromiseOrObject } from "akanjs/base";
import { type Logger, trimSlashes } from "akanjs/common";
import { resolveRuntimeDir } from "../lifecycle/runtimeDir";
import { WsUpgrade } from "../routing/wsUpgrade";
import type { HttpRoutes } from "../types";
import { HostedApp, type HostedAppSpec } from "./hostedApp";
import { type HostedAdmission, HostedAppRelay } from "./hostedAppRelay";
import { HostedAppSocket, type HostedWsUpgrade } from "./hostedAppSocket";
import { HostedAppWake } from "./hostedAppWake";

export interface HostedAppsOption {
  /** Where the apps sit: `/apps` puts the app named `ticket` at `/apps/ticket`, which that app sees as `/`. */
  path: string;
  /** The apps by name, or a lookup asked for a name not seen before; a name it does not know answers 404. */
  apps: Record<string, HostedAppSpec> | ((name: string) => HostedAppSpec | null | undefined);
  /**
   * Runs before each request and socket reaches an app: a `Response` answers it here, and an admission adds headers
   * or names the caller for the app. The request the app gets is the browser's own, its cookies and `Authorization`
   * included.
   */
  admit?: (req: Request, name: string) => PromiseOrObject<Response | HostedAdmission | undefined>;
}

interface HostedGroup {
  path: string;
  option: HostedAppsOption;
  apps: Map<string, HostedApp>;
}

export class HostedApps {
  readonly #groups: HostedGroup[];
  readonly #logger: Logger;
  readonly #runtimeDir: string;

  private constructor(options: HostedAppsOption[], logger: Logger, runtimeDir: string) {
    this.#logger = logger;
    this.#runtimeDir = runtimeDir;
    this.#groups = options.map((option) => ({ path: HostedApps.#pathOf(option.path), option, apps: new Map() }));
  }

  static from(
    options: HostedAppsOption[],
    logger: Logger,
    replica = process.env.AKAN_REPLICA,
    runtimeDir = resolveRuntimeDir(),
  ): HostedApps | null {
    if (!options.length) return null;
    //? Each traffic replica would start its own copy of an app, and two copies split its sockets' rooms between them.
    const [federation = 0, , all = 0] = (replica ?? "0,0,1").split(",").map((count) => Number.parseInt(count, 10) || 0);
    if (federation + all > 1)
      throw new AkanError(
        "invalidConfig",
        `Hosted apps run under one traffic replica, and AKAN_REPLICA=${replica} starts ${federation + all}. Run the host with one (a batch replica beside it is fine).`,
      );
    const hosted = new HostedApps(options, logger, runtimeDir);
    const paths = hosted.paths;
    const repeated = paths.find((path, idx) => paths.indexOf(path) !== idx);
    if (repeated) throw new AkanError("invalidConfig", `Two hostApps options share the path ${repeated}.`);
    return hosted;
  }

  static #pathOf(path: string): string {
    const normalized = `/${trimSlashes(path.trim())}`;
    if (normalized === "/")
      throw new AkanError("invalidConfig", "hostApps needs a path of its own, such as /apps: `/` is the host's.");
    return normalized;
  }

  get paths(): string[] {
    return this.#groups.map(({ path }) => path);
  }

  get running(): string[] {
    return this.#groups.flatMap(({ apps }) => [...apps.values()].filter((app) => app.running).map(({ name }) => name));
  }

  routes(upgrade: HostedWsUpgrade): NonNullable<HttpRoutes> {
    return Object.fromEntries(
      this.#groups.map((group) => [`${group.path}/*`, (req: Request) => this.#handle(group, req, upgrade)]),
    ) as NonNullable<HttpRoutes>;
  }

  //* The wake times apps left behind when they were stopped, so a host that restarts still starts them for their jobs.
  async restore() {
    const files = (await readdir(this.#runtimeDir).catch(() => [])).filter((file) => HostedAppWake.file.test(file));
    for (const file of files) {
      const filePath = path.join(this.#runtimeDir, file);
      const saved = (await Bun.file(filePath)
        .json()
        .catch(() => null)) as { mount?: unknown; wakeAt?: unknown } | null;
      const mount = typeof saved?.mount === "string" ? saved.mount : "";
      const group = this.#groups.find(({ path: groupPath }) => mount.startsWith(`${groupPath}/`));
      const app = group ? this.#appOf(group, mount.slice(group.path.length + 1)) : null;
      if (app && typeof saved?.wakeAt === "number") app.restoreWake(saved.wakeAt);
      else await rm(filePath, { force: true });
    }
  }

  async stop(killAfterMs?: number) {
    await Promise.all(this.#groups.flatMap(({ apps }) => [...apps.values()].map((app) => app.stop(killAfterMs))));
  }

  async #handle(group: HostedGroup, req: Request, upgrade: HostedWsUpgrade): Promise<Response | undefined> {
    const url = new URL(req.url);
    const [name = ""] = url.pathname.slice(group.path.length + 1).split("/", 1);
    const app = this.#appOf(group, name);
    if (!app) return new Response("Not Found", { status: 404 });
    const mount = `${group.path}/${name}`;
    const target = `${url.pathname.slice(mount.length) || "/"}${url.search}`;
    const admitted = await group.option.admit?.(req, name);
    if (admitted instanceof Response) return admitted;
    const headers = HostedAppRelay.headers(req, app, mount, admitted);
    if (WsUpgrade.isRequested(req)) return await HostedAppSocket.upgrade(req, app, target, headers, upgrade);
    return await HostedAppRelay.http(req, app, target, headers, mount);
  }

  #appOf(group: HostedGroup, name: string): HostedApp | null {
    if (!HostedApp.validName.test(name)) return null;
    const known = group.apps.get(name);
    if (known) return known;
    const { apps } = group.option;
    const spec = typeof apps === "function" ? apps(name) : Object.hasOwn(apps, name) ? apps[name] : null;
    if (!spec) return null;
    const app = new HostedApp(name, `${group.path}/${name}`, spec, this.#runtimeDir, this.#logger);
    group.apps.set(name, app);
    return app;
  }
}
