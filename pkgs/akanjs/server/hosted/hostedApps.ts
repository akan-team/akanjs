import { readdir, rm } from "node:fs/promises";
import path from "node:path";
import { AkanError, getEnv, type PromiseOrObject } from "akanjs/base";
import { type Logger, trimSlashes } from "akanjs/common";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { ForwardedPrefix } from "../../signal/forwardedPrefix";
import { resolveRuntimeDir } from "../lifecycle/runtimeDir";
import type { HttpRoutes } from "../routeTypes";
import { EnclosedCall } from "../routing/enclosedCall";
import { WsUpgrade } from "../routing/wsUpgrade";
import { HostedApp, type HostedAppSpec } from "./hostedApp";
import { HostedAppFrame } from "./hostedAppFrame";
import { type HostedAdmission, HostedAppRelay } from "./hostedAppRelay";
import { HostedAppSocket, type HostedWsSite } from "./hostedAppSocket";
import { HostedAppWake } from "./hostedAppWake";

export interface HostedAppsOption {
  /** Where the apps sit: `/apps` puts the app named `ticket` at `/apps/ticket`, which that app sees as `/`. */
  path: string;
  /**
   * The apps by name, or a lookup asked for a name, and a tenant when `admit` named one, not seen before; a name it
   * does not know answers 404.
   */
  apps: Record<string, HostedAppSpec> | ((name: string, tenant: string | null) => HostedAppSpec | null | undefined);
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
  readonly #toldOfMcp = new Set<string>();
  #closed = false;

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
    //? Security: an app named `sub` under `/apps` is mounted at `/apps/sub`, and its cookies would go to every app
    //? of a group at that path.
    const nested = paths.find((path) => paths.some((other) => path.startsWith(`${other}/`)));
    if (nested) throw new AkanError("invalidConfig", `The hostApps path ${nested} lies under another hostApps path.`);
    return hosted;
  }

  static #pathOf(path: string): string {
    const normalized = `/${trimSlashes(path.trim())}`;
    if (normalized === "/")
      throw new AkanError("invalidConfig", "hostApps needs a path of its own, such as /apps: `/` is the host's.");
    //? An app takes its mount only in this shape: under any other path it would read itself as at the root.
    if (!ForwardedPrefix.fits(normalized))
      throw new AkanError(
        "invalidConfig",
        `hostApps path ${normalized} must be path segments of letters, digits, ".", "_", "~" and "-".`,
      );
    return normalized;
  }

  get paths(): string[] {
    return this.#groups.map(({ path }) => path);
  }

  get running(): string[] {
    return this.#groups.flatMap(({ apps }) => [...apps.values()].filter((app) => app.running).map(({ name }) => name));
  }

  routes(sockets: HostedWsSite): NonNullable<HttpRoutes> {
    return Object.fromEntries(
      this.#groups.map((group) => {
        const handle = async (req: Request) => {
          const answer = await this.#handle(group, req, sockets);
          return answer && CrossSiteGuard.withHostWord(req, answer);
        };
        //? Before `admit`, which reads the caller's own token and may set another in its place.
        return [
          `${group.path}/*`,
          (req: Request) =>
            EnclosedCall.hostedCallOf(req, group.path) ? EnclosedCall.answer(req, handle) : handle(req),
        ];
      }),
    );
  }

  //* The wake times apps left behind when they were stopped, so a host that restarts still starts them for their jobs.
  async restore() {
    const files = (await readdir(this.#runtimeDir).catch(() => [])).filter((file) => HostedAppWake.file.test(file));
    for (const file of files) {
      const filePath = path.join(this.#runtimeDir, file);
      const saved = (await Bun.file(filePath)
        .json()
        .catch(() => null)) as { mount?: unknown; tenant?: unknown; wakeAt?: unknown; startMs?: unknown } | null;
      const mount = typeof saved?.mount === "string" ? saved.mount : "";
      const tenant = typeof saved?.tenant === "string" ? saved.tenant : null;
      //? The app's own group, by the whole of its path: `/apps-sub/x` starts with `/apps` too.
      const group = this.#groups.find(({ path: groupPath }) => mount.slice(0, mount.lastIndexOf("/")) === groupPath);
      const startMs = typeof saved?.startMs === "number" ? saved.startMs : 0;
      try {
        const app = group ? this.#appOf(group, mount.slice(group.path.length + 1), tenant) : null;
        if (app && typeof saved?.wakeAt === "number") app.restoreWake(saved.wakeAt, startMs);
        else await rm(filePath, { force: true });
      } catch (error) {
        //? `apps` is the host's own lookup: one name it throws on must not leave the other apps unstarted.
        this.#logger.warn(`hostApps: the wake time of ${mount} was not restored: ${String(error)}`);
      }
    }
  }

  /** `killAfterMs`: how long the apps have at the least, counted from now. */
  leaving(killAfterMs: number) {
    for (const { apps } of this.#groups) for (const app of apps.values()) app.leaving(killAfterMs);
  }

  async stop(killAfterMs?: number) {
    this.#closed = true;
    await Promise.all(this.#groups.flatMap(({ apps }) => [...apps.values()].map((app) => app.stop(killAfterMs))));
  }

  async #handle(group: HostedGroup, req: Request, sockets: HostedWsSite): Promise<Response | undefined> {
    const url = new URL(req.url);
    //? Security: the route matched the path as it was sent, and `req.url` is that path with its dot segments
    //? resolved. `/apps/../x/admin` would reach an app as `/admin` while `admit` read a URL outside the mount.
    if (!url.pathname.startsWith(`${group.path}/`)) return new Response("Not Found", { status: 404 });
    const [name = ""] = url.pathname.slice(group.path.length + 1).split("/", 1);
    if (!HostedApp.validName.test(name)) return new Response("Not Found", { status: 404 });
    //? Before the app is looked up: which copy a request reaches is the tenant `admit` names, and a caller it
    //? refuses learns nothing of which names are hosted.
    const admitted = await group.option.admit?.(req, name);
    if (admitted instanceof Response) return admitted;
    const tenant = admitted?.tenant ?? null;
    if (tenant !== null && (!HostedApp.validTenant.test(tenant) || typeof group.option.apps !== "function")) {
      //? A record's one spec would start every tenant's process on the same data.
      this.#logger.error(
        `hostApps ${group.path}: admit named the tenant "${tenant}", which needs a name of up to 64 letters, digits, - and _ and \`apps\` as a function of (name, tenant).`,
      );
      return new Response("Internal Server Error", { status: 500 });
    }
    const mount = HostedApps.#mountOf(`${group.path}/${name}`, url.pathname, admitted?.segment);
    if (mount === null) {
      this.#logger.error(
        `hostApps ${group.path}: admit named a segment that is not the one after "${name}" in the path, or holds more than letters, digits, ".", "_", "~" and "-".`,
      );
      return new Response("Internal Server Error", { status: 500 });
    }
    if (admitted?.frameAncestors && !HostedAppFrame.fits(admitted.frameAncestors)) {
      this.#logger.error(
        `hostApps ${group.path}: admit named frameAncestors for "${name}" that are not all origins such as https://acme.example.com or app://localhost.`,
      );
      return new Response("Internal Server Error", { status: 500 });
    }
    const target = `${url.pathname.slice(mount.length) || "/"}${url.search}`;
    const app = this.#appOf(group, name, tenant);
    if (!app) return new Response("Not Found", { status: 404 });
    const headers = HostedAppRelay.headers(req, app, mount, admitted);
    if (WsUpgrade.isRequested(req)) return await HostedAppSocket.upgrade(req, app, target, headers, sockets);
    const { frameAncestors } = admitted ?? {};
    const response = await HostedAppRelay.http(req, { app, target, headers, mount, frameAncestors });
    if (!this.#toldOfMcp.has(app.mount)) this.#tellOfMcp(group, app, { req, target, admitted });
    return response;
  }

  //* An app cannot see whether its host signs MCP clients in, and one nobody signs in only misses the guarded tools
  //* from its list. `Authorization` and headers `admit` adds may name the caller too, in the app's own way.
  #tellOfMcp(group: HostedGroup, app: HostedApp, call: { req: Request; target: string; admitted?: HostedAdmission }) {
    const { unsignedMcp } = app;
    if (!unsignedMcp) return;
    const { req, target, admitted } = call;
    const { admit } = group.option;
    //? A browser's preflight carries no credential, so only a call itself says whether its caller was named.
    const isCall = req.method === "POST" && `${target.split("?", 1)[0]}/`.startsWith(`${unsignedMcp.path}/`);
    const isNamed = !!admitted?.headers || (admitted?.context ?? null) !== null || req.headers.has("authorization");
    if (admit && (!isCall || isNamed)) return;
    this.#toldOfMcp.add(app.mount);
    const why = admit ? "`admit` let a call there through without naming its caller" : "hostApps has no `admit`";
    const line = `The app hosted at ${app.mount} publishes ${unsignedMcp.tools} guarded MCP tool(s) at ${app.mount}${unsignedMcp.path} and issues no token for them, and ${why}: a client does not see them and has nowhere to sign in. This server has to sign callers in for that path: in \`admit\`, answer 401 without a valid token, and name the caller in \`context\`.`;
    if (getEnv().operationMode === "local") this.#logger.verbose(line);
    else this.#logger.warn(line);
  }

  static #mountOf(appMount: string, pathname: string, segment: string | undefined): string | null {
    if (segment === undefined) return appMount;
    const mount = `${appMount}/${segment}`;
    if (!segment || segment.includes("/") || !ForwardedPrefix.fits(mount)) return null;
    return pathname === mount || pathname.startsWith(`${mount}/`) ? mount : null;
  }

  #appOf(group: HostedGroup, name: string, tenant: string | null = null): HostedApp | null {
    if (!HostedApp.validName.test(name) || (tenant !== null && !HostedApp.validTenant.test(tenant))) return null;
    const key = tenant ? `${name}@${tenant}` : name;
    const known = group.apps.get(key);
    if (known) return known;
    const { apps } = group.option;
    if (tenant !== null && typeof apps !== "function") return null;
    const spec = typeof apps === "function" ? apps(name, tenant) : Object.hasOwn(apps, name) ? apps[name] : null;
    if (!spec) return null;
    const app = new HostedApp(name, `${group.path}/${name}`, spec, this.#runtimeDir, this.#logger, tenant);
    //? A request `admit` held past the host's stop: the stop reaped the apps it saw, so this one is made stopped.
    if (this.#closed) void app.stop();
    group.apps.set(key, app);
    return app;
  }
}
