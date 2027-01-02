import { randomBytes } from "node:crypto";
import path from "node:path";
import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import type { AkanChildRole, AkanUpstream } from "akanjs/service";
import { getApiPrefix, getWsPrefix, normalizeRoutePrefix } from "../../base/baseEnv";
import type { RestartPolicy } from "../../common/restartSchedule";
import { timerMs } from "../../common/timerMs";
import { OwnCall } from "../../signal/ownCall";
import { getWebConfigFromEnv } from "../buildArtifact";
import { ClientReportId } from "../clientReportId";
import { FetchCap } from "../lifecycle/fetchCap";
import { ListenPort } from "../lifecycle/listenPort";
import { resolveRuntimeDir } from "../lifecycle/runtimeDir";
import { UnixSocketPath } from "../lifecycle/unixSocketPath";
import { isDevHosted } from "../routing/devBuild";

export interface AkanAppOptions {
  replica?: number | string;
  serverPath?: string;
  runtimeDir?: string;
  port?: number;
  wsBasePort?: number;
  openapi?: boolean;
  /** Signal endpoint mount, `/api` by default; handed down as `AKAN_API_PREFIX` (CSR/mobile follow akan.config.ts). */
  prefix?: string;
  /** Where the websocket upgrade sits under `prefix`, `/ws` by default. Handed down as `AKAN_WS_PREFIX`. */
  websocketPrefix?: string;
  /** Boot only these modules and what they reach; omitted or empty mounts every enabled one. `AKAN_MODULES`. */
  modules?: string[];
  /** Mount all but these and whatever reaches them, applied after `modules`. `AKAN_DISABLE_MODULES`. */
  disableModules?: string[];
  /** Like `disableModules`, by owning lib. `AKAN_DISABLE_LIBS`. */
  disableLibs?: string[];
  /** In-process replica; default on for one env-set traffic replica, off if `replica` is passed or AKAN_SOLO=false. */
  solo?: boolean;
}

interface AkanReplicaConfig {
  federation: number;
  batch: number;
  all: number;
  total: number;
  value: string;
}

export interface GatewayUpstream {
  http: Extract<AkanUpstream, { type: "unix" }>;
  ws?: Extract<AkanUpstream, { type: "tcp" }>;
}

export class GatewayConfig {
  static readonly devMaxChildBootFailures = 3;
  static healthPingMs = 2_000;
  static childRestartMinMs = 1_000;

  readonly devHosted = isDevHosted();
  readonly childRestartPolicy: RestartPolicy = {
    min: GatewayConfig.childRestartMinMs,
    max: 30_000,
    ...(this.devHosted ? { maxAttempts: GatewayConfig.devMaxChildBootFailures - 1 } : {}),
  };
  readonly healthTimeoutMs = GatewayConfig.#allowedHealthTimeoutMs();
  readonly upstreamWaitMs = GatewayConfig.#parseUpstreamWaitMs();
  /** Child stderr is mostly bundler/runtime noise, kept to the log file; with none it may be a crash's only trace. */
  readonly printChildStderr = process.env.AKAN_CHILD_STDERR === "1";
  readonly serverPath: string;
  readonly artifactDir: string;
  readonly replica: AkanReplicaConfig;
  readonly runtimeDir: string;
  readonly socketRunId = randomBytes(4).toString("hex");
  readonly childSocketDir: string;
  readonly port: number;
  readonly wsBasePort: number;
  readonly #asked: { port?: number | string; wsBasePort?: number | string };
  readonly openapi?: boolean;
  readonly prefix: string;
  readonly websocketPrefix: string;
  readonly web = getWebConfigFromEnv();
  readonly modules: string[];
  readonly disableModules: string[];
  readonly disableLibs: string[];
  readonly solo: boolean;
  //? Made once per gateway, so its replicas sign a page's report id alike and a respawned one still takes the others'.
  readonly #clientReportKey = ClientReportId.operatorKey() ?? randomBytes(32).toString("base64url");
  //? Never the report key, whose signature over a request's id is handed to its caller.
  readonly ownCallKey = OwnCall.newKey();

  constructor(serverPath: string, options: AkanAppOptions) {
    this.serverPath = GatewayConfig.#resolveServerPath(options.serverPath ?? serverPath);
    this.artifactDir = path.resolve(path.dirname(this.serverPath), ".akan", "artifact");
    this.replica = GatewayConfig.#parseReplicaConfig(options.replica);
    this.runtimeDir = resolveRuntimeDir(options.runtimeDir);
    this.#asked = {
      port: options.port ?? process.env.PORT,
      wsBasePort: options.wsBasePort ?? process.env.AKAN_WS_BASE_PORT,
    };
    this.port = ListenPort.of(this.#asked.port, ListenPort.standard);
    this.wsBasePort = ListenPort.of(this.#asked.wsBasePort, ListenPort.wsBaseOf(this.port));
    this.openapi = options.openapi;
    this.prefix = normalizeRoutePrefix(options.prefix) ?? getApiPrefix();
    this.websocketPrefix = normalizeRoutePrefix(options.websocketPrefix) ?? getWsPrefix();
    this.modules = options.modules ?? [];
    this.disableModules = options.disableModules ?? [];
    this.disableLibs = options.disableLibs ?? [];
    this.solo = GatewayConfig.#resolveSolo(options, this.replica);
    this.childSocketDir = UnixSocketPath.dirFor(this.runtimeDir, this.childSocketName(this.replica.total - 1));
  }

  /** Asked as the app starts, which tells a refusal in one line; one thrown by the constructor comes with a stack. */
  refuseImpossiblePorts() {
    const { port, wsBasePort } = this.#asked;
    const range = `a whole number from 1 to ${ListenPort.highest}`;
    const instead = `Set PORT, or \`port\` in main.ts, to ${range}; with neither it is ${ListenPort.standard}.`;
    //? The number 0 comes from a test, which asks the app for the port it got.
    if (this.port === 0 && this.web.ssr && port !== 0)
      throw new AkanError(
        "invalidConfig",
        `PORT=${port} lets the system pick the port, and a page that calls its own server has to know it. ${instead}`,
      );
    if (this.port !== 0 && !ListenPort.isOne(this.port))
      throw new AkanError("invalidConfig", `This server cannot listen on port "${port}". ${instead}`);
    const isWsAsked = !this.solo && this.wsBasePort !== 0 && this.wsBasePort !== ListenPort.wsBaseOf(this.port);
    if (isWsAsked && !ListenPort.isOne(this.wsBasePort))
      throw new AkanError(
        "invalidConfig",
        `The replicas cannot take websockets on port "${wsBasePort}". Set AKAN_WS_BASE_PORT, or \`wsBasePort\` in main.ts, to ${range}, or leave it out.`,
      );
  }

  // Batch-only never listens (the gateway answers health); `akan start` needs the gateway as builder relay and port holder.
  static #resolveSolo(options: AkanAppOptions, replica: AkanReplicaConfig) {
    if (options.solo !== undefined) return options.solo;
    if (process.env.AKAN_SOLO === "false" || process.env.AKAN_SOLO === "0") return false;
    if (isDevHosted()) return false;
    if (options.replica !== undefined) return false;
    return replica.total === 1 && replica.batch === 0;
  }

  static #resolveServerPath(serverPath: string) {
    const baseDir = path.dirname(Bun.main);
    const resolved = path.isAbsolute(serverPath) ? serverPath : path.resolve(baseDir, serverPath);
    if (path.extname(resolved)) return resolved;
    return Bun.main.endsWith(".js") ? `${resolved}.js` : `${resolved}.ts`;
  }

  static #parseReplicaConfig(value?: number | string): AkanReplicaConfig {
    const configured = value ?? process.env.AKAN_REPLICA;
    const raw = String(configured ?? "0,0,1").trim();
    const [federationRaw, batchRaw, allRaw] = raw.split(",");
    const federation = GatewayConfig.#parseReplicaCount(federationRaw, 0);
    const batch = GatewayConfig.#parseReplicaCount(batchRaw, 0);
    const all = GatewayConfig.#parseReplicaCount(allRaw, configured == null ? 1 : 0);
    const normalizedAll = federation + batch + all > 0 ? all : 1;
    return {
      federation,
      batch,
      all: normalizedAll,
      total: federation + batch + normalizedAll,
      value: `${federation},${batch},${normalizedAll}`,
    };
  }

  static #parseReplicaCount(value: string | undefined, fallback: number) {
    const parsed = Number.parseInt(value ?? "", 10);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : fallback;
  }

  // The command outranks NODE_ENV: a dev child told `production` expects the manifest only `akan build` writes.
  static #defaultChildNodeEnv() {
    if (isDevHosted()) return "development";
    if (process.env.AKAN_COMMAND_TYPE === "build") return "production";
    if (process.env.NODE_ENV) return process.env.NODE_ENV;
    return Bun.main.endsWith(".js") ? "production" : "development";
  }

  // Dev builds and first-touch transpiles stall a child's event loop well past the production pong budget.
  static #parseHealthTimeoutMs() {
    const configured = Number(process.env.AKAN_HEALTH_TIMEOUT_MS);
    if (Number.isFinite(configured) && configured > 0) return configured;
    return isDevHosted() ? 15_000 : 5_000;
  }

  //? Below two pings a replica is given up before the pong of the ping just sent can be read, whatever its state.
  static #allowedHealthTimeoutMs() {
    const least = 2 * GatewayConfig.healthPingMs;
    const asked = GatewayConfig.#parseHealthTimeoutMs();
    if (asked >= least) return asked;
    new Logger("GatewayConfig").warn(
      `AKAN_HEALTH_TIMEOUT_MS=${asked} is shorter than two health pings; using ${least} ms`,
    );
    return least;
  }

  static #parseUpstreamWaitMs() {
    const configured = Number(process.env.AKAN_UPSTREAM_WAIT_MS);
    if (Number.isFinite(configured) && configured >= 0) return timerMs(configured);
    return isDevHosted() ? 15_000 : 5_000;
  }

  // A replica is told of it (`killAt`) and ends within it: a longer `AKAN_SHUTDOWN_TIMEOUT_MS` alone gives it no more.
  static childShutdownWaitMs() {
    const configured = Number(process.env.AKAN_CHILD_SHUTDOWN_WAIT_MS);
    if (Number.isFinite(configured) && configured > 0) return timerMs(configured);
    return isDevHosted() ? 5_000 : 30_000;
  }

  childEnv(idx: number, role: AkanChildRole) {
    return {
      PORT: String(this.port),
      NODE_ENV: GatewayConfig.#defaultChildNodeEnv(),
      AKAN_REPLICA: this.replica.value,
      AKAN_REPLICA_IDX: String(idx),
      AKAN_APP_DIR: path.dirname(this.serverPath),
      AKAN_MAIN_FILE: Bun.main,
      SERVER_MODE: role,
      AKAN_API_PREFIX: this.prefix,
      AKAN_WS_PREFIX: this.websocketPrefix,
      AKAN_CLIENT_REPORT_KEY: this.#clientReportKey,
      ...(this.solo ? {} : { [OwnCall.keyEnv]: this.ownCallKey }),
      ...FetchCap.handed(),
      ...(this.openapi === undefined ? {} : { AKAN_OPENAPI: this.openapi ? "true" : "false" }),
      ...(this.modules.length ? { AKAN_MODULES: this.modules.join(",") } : {}),
      ...(this.disableModules.length ? { AKAN_DISABLE_MODULES: this.disableModules.join(",") } : {}),
      ...(this.disableLibs.length ? { AKAN_DISABLE_LIBS: this.disableLibs.join(",") } : {}),
    };
  }

  roleOf(idx: number): AkanChildRole {
    if (idx < this.replica.federation) return "federation";
    if (idx < this.replica.federation + this.replica.batch) return "batch";
    return "all";
  }

  childSocketName(idx: number) {
    return `akan-child-${this.socketRunId}-${String(idx).padStart(2, "0")}.sock`;
  }

  childUpstreamOf(idx: number, role: AkanChildRole): GatewayUpstream {
    return {
      http: { type: "unix", socketPath: path.join(this.childSocketDir, this.childSocketName(idx)) },
      ws:
        role === "batch" ? undefined : { type: "tcp", host: "127.0.0.1", port: ListenPort.wsOf(this.wsBasePort, idx) },
    };
  }

  isWebSocketPath(pathname: string) {
    return pathname === `${this.prefix}${this.websocketPrefix}` || pathname === "/_akan/hmr";
  }
}
