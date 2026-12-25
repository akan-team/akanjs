import { getEnv } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { DictionaryLookup, DictionaryRegistry } from "akanjs/dictionary";
import { addressOpenApiDocument, createOpenApiDocument } from "../../signal/openapi";
import { FetchSerializer } from "../../signal/serializer";
import type { AkanServer } from "../akanServer";
import { ClientErrorReport } from "../clientErrorReport";
import { DevtoolsRouter } from "../devtools";
import type { DiLifecycle } from "../di/diLifecycle";
import type { ServerLogging } from "../logging/serverLogging";
import { McpRouter } from "../mcp";
import { McpAppFrame } from "../mcp/McpAppFrame";
import { AppInfo } from "../ops/appInfo";
import type { OpsRoute } from "../ops/opsRoute";
import { SqliteFiles } from "../ops/sqliteFiles";
import type { HttpRoutes } from "../routeTypes";
import { ScriptPolicyReport } from "../scriptPolicyReport";
import type { ServerMetrics } from "../serverMetrics";
import type { WebRouter } from "../web/webRouter";
import { PublicAddress } from "./publicAddress";
import type { ServerListener } from "./serverListener";
import { createSoloAppRoutes } from "./soloAppRoutes";

type BuiltinRoutesOwner = Pick<
  AkanServer,
  | "name"
  | "logger"
  | "env"
  | "status"
  | "serverMode"
  | "prefix"
  | "websocketPrefix"
  | "openapi"
  | "mcp"
  | "mcpReadOnly"
  | "mcpAuth"
  | "mcpOption"
>;

interface BuiltinRoutesProps {
  owner: BuiltinRoutesOwner;
  di: DiLifecycle;
  solo: boolean;
  listener: ServerListener;
  metrics: ServerMetrics;
  logging: ServerLogging;
}

export class BuiltinRoutes {
  readonly #owner: BuiltinRoutesOwner;
  readonly #logger: Logger;
  readonly #di: DiLifecycle;
  readonly #solo: boolean;
  readonly #listener: ServerListener;
  readonly #metrics: ServerMetrics;
  readonly #logging: ServerLogging;
  #openApiDocument: ReturnType<typeof createOpenApiDocument> | null = null;
  #mcpRouter: McpRouter | null = null;
  #ops: OpsRoute | null | undefined;

  constructor({ owner, di, solo, listener, metrics, logging }: BuiltinRoutesProps) {
    this.#owner = owner;
    this.#logger = owner.logger;
    this.#di = di;
    this.#solo = solo;
    this.#listener = listener;
    this.#metrics = metrics;
    this.#logging = logging;
  }

  get mcpRouter(): McpRouter | null {
    return this.#mcpRouter;
  }

  async timed(webRouter: WebRouter | null, initTimings: Map<string, number>): Promise<HttpRoutes> {
    const start = performance.now();
    const builtinRoutes = await this.#create(webRouter);
    initTimings.set("builtinRoutes", performance.now() - start);
    return builtinRoutes;
  }

  async #create(webRouter: WebRouter | null): Promise<HttpRoutes> {
    const { appName } = getEnv();
    const openapiRoutes: HttpRoutes = this.#owner.openapi
      ? {
          "/openapi.json": {
            GET: (req: Request) =>
              Response.json(this.#getOpenApiDocument(appName, req), { headers: { vary: PublicAddress.vary } }),
          },
        }
      : {};
    // Mounted at the root, not under the prefix: its URL is the OAuth resource URI clients authenticate against.
    const mcpRouter =
      this.#owner.mcp && this.#owner.serverMode !== "batch"
        ? new McpRouter({
            registry: this.#di.registry,
            env: this.#owner.env,
            live: this.#di.live,
            middleware: new Map(this.#di.modules.middleware),
            instructions: `Domain tools for the ${appName} app.`,
            ...this.#owner.mcpOption,
            readOnly: this.#owner.mcpReadOnly,
            auth: this.#owner.mcpAuth,
            pagePrompts: webRouter?.pagePrompts(),
            apps: this.#owner.mcpOption.apps !== false,
            appShell: this.#owner.mcpOption.apps === false ? undefined : webRouter?.mcpAppShell(),
          })
        : null;
    this.#mcpRouter = mcpRouter;
    const mcpRoutes: HttpRoutes = mcpRouter?.createRoutes() ?? {};
    const soloRoutes: HttpRoutes = this.#solo
      ? createSoloAppRoutes(
          () => ({
            role: this.#owner.serverMode,
            running: this.#owner.status === "running",
            status: this.#owner.status,
            port: this.#listener.port ?? null,
            rscWorker: webRouter?.rscWorkerStatus ?? null,
            metrics: this.#metrics.last,
            families: () => this.#metrics.families(),
            statements: () => this.#metrics.statements(),
          }),
          this.#logging.stream,
          await this.#opsRoute(),
        )
      : {};
    // Built at boot, not on the first agent request, so what MCP published or refused is in this process's boot log.
    mcpRouter?.report();
    this.#reportLocaleCoverage();
    // Registered only when the gate passes, so outside `local` the paths 404 via the SSR catch-all, not "forbidden".
    const devtoolsRoutes = new DevtoolsRouter({
      di: this.#di,
      env: getEnv(),
      name: this.#owner.name,
      serverMode: this.#owner.serverMode,
      prefix: this.#owner.prefix,
      websocketPrefix: this.#owner.websocketPrefix,
      openapi: this.#owner.openapi,
      getStatus: () => this.#owner.status,
      ...DevtoolsRouter.buildsFrom(webRouter),
    }).createRoutes();
    return {
      ...openapiRoutes,
      ...mcpRoutes,
      ...devtoolsRoutes,
      ...soloRoutes,
      ...ClientErrorReport.routes(),
      ...ScriptPolicyReport.routes((pathname) => webRouter?.routeIdOf(pathname)),
      ...McpAppFrame.routes(),
    };
  }

  // A lib's dictionaries fix their own locales, so an app's extra locale silently falls back to the default one.
  #reportLocaleCoverage() {
    for (const { locale, missing, total } of DictionaryRegistry.getLocaleGaps()) {
      const listed = missing.slice(0, 10).join(", ");
      const rest = missing.length > 10 ? `, and ${missing.length - 10} more` : "";
      this.#logger.warn(
        `Locale "${locale}" is configured but ${missing.length}/${total} dictionaries do not declare it, so their keys fall back to the default locale: ${listed}${rest}`,
      );
    }
  }

  //* Loaded only when the key is set, as the gateway does, so a server without an ops channel holds no snapshot code.
  async #opsRoute() {
    if (this.#ops !== undefined || !process.env.AKAN_OPS_PUBLIC_KEY?.trim()) return this.#ops ?? null;
    const { OpsRoute } = await import("../ops/opsRoute");
    this.#ops = OpsRoute.fromEnv({
      detail: () => AppInfo.detail({ serverMode: this.#owner.serverMode, solo: true, replicaIdx: 0 }),
      sources: () => SqliteFiles.ofServer((refName) => this.#di.getAdaptor(refName)),
    });
    return this.#ops;
  }

  #getOpenApiDocument(appName: string, req: Request) {
    this.#openApiDocument ??= createOpenApiDocument(FetchSerializer.serializeRegistry(this.#di.live).signal, {
      title: `${appName} API`,
      version: "0.0.0",
      ...this.#openApiServersAt("."),
      resolveDescription: BuiltinRoutes.#createDescriptionResolver(),
    });
    const root = this.#namedRoot ?? PublicAddress.of(req);
    //? Addressed for each request and never kept: the address is the caller's to write, and so are all its spellings.
    return root ? addressOpenApiDocument(this.#openApiDocument, this.#openApiServersAt(root)) : this.#openApiDocument;
  }

  static #createDescriptionResolver() {
    const lookup = new DictionaryLookup();
    return (key: string) => lookup.text(key);
  }

  get #namedRoot(): string | undefined {
    const { env, prefix } = this.#owner;
    const named = (env as { serverHttpUri?: string }).serverHttpUri?.replace(/\/$/, "");
    return named?.endsWith(prefix) ? named.slice(0, -prefix.length) : named;
  }

  #openApiServersAt(root: string) {
    return { servers: [{ url: `${root}${this.#owner.prefix}` }], rootServers: [{ url: root }] };
  }
}
