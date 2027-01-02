import { join } from "node:path";
import {
  type BackendEnv,
  type BaseEnv,
  type DatabaseMode,
  DatabaseModes,
  INTERNAL_META,
  resetEnvCache,
} from "akanjs/base";
import { Logger, sleep } from "akanjs/common";
import { type AkanLib, AkanServer, type ScheduledJob, ScheduleResolver } from "akanjs/server";
import type { Service } from "akanjs/service";
import type { Internal, InternalCls } from "akanjs/signal";
import { ConformanceEnv } from "./conformance";
import { ServedMcpCatalogue } from "./ServedMcpCatalogue";
import { StallWatch } from "./stallWatch";
import { publishTestBaseEnv } from "./testBaseEnv";
import { TestDataDir } from "./testDataDir";
import { TestFolders } from "./testFolders";
import { TestPort } from "./testPort";

const MAX_RETRY = 5;

type TestStorage = "memory" | "tempFile";

/** `BackendEnv` carries server options only, so a harness that also stamps `process.env` needs the identity beside it. */
export type TestEnv = BaseEnv & BackendEnv;

export interface TestServerOptions {
  workerId?: number;
  port?: number;
  /** Where the SQLite files live. */
  storage?: TestStorage;
  serverMode?: "federation" | "batch" | "all";
  /** Modules to mount whatever their `enabled` or `operationMode` says; `"@edge"` names every module listing that mode. */
  enableModules?: string[];
  /** Keep every cron, interval and timeout job from running by itself; `runInternal` runs one when the test wants it. */
  holdJobs?: boolean;
  listen?: boolean;
  web?: boolean;
}

/** A test agent (`{ fetch }`) or a fetch client: whatever carries the account's access token. */
export type McpCatalogueCaller = { fetch: { jwt: string | null } } | { jwt: string | null };

export interface McpCatalogueOptions {
  as?: McpCatalogueCaller;
  /** List as for a client that renders MCP Apps views; the default is the text-only listing most clients see. */
  ui?: boolean;
}

const TEST_ENV_KEYS = [
  "NODE_ENV",
  "SERVER_MODE",
  "PORT",
  "AKAN_PUBLIC_APP_NAME",
  "AKAN_PUBLIC_REPO_NAME",
  "AKAN_PUBLIC_SERVE_DOMAIN",
  "AKAN_PUBLIC_ENV",
  "AKAN_PUBLIC_OPERATION_MODE",
  "AKAN_PUBLIC_SERVER_PORT",
  "SERVER_HTTP_PROTOCOL",
  "AKAN_DATABASE_MODE",
  "REDIS_URI",
  ...ConformanceEnv.deploymentEnvKeys,
] as const;

const resolveWorkerId = (workerId?: number) => {
  if (workerId !== undefined) return workerId;
  const bunWorkerId = Number(process.env.BUN_WORKER_ID);
  if (Number.isInteger(bunWorkerId) && bunWorkerId > 0) return bunWorkerId;
  return Math.max(process.pid % 1000, 1);
};

const runnableJobs = new Set(["cron", "interval", "timeout", "init", "destroy"]);
const runningServers = new WeakMap<TestServer, AkanServer>();

const runningServerOf = (testServer: TestServer) => {
  const server = runningServers.get(testServer);
  if (!server) throw new Error("The test server is not started: await init() first.");
  return server;
};

export const liveServiceOf = <T = Service>(testServer: TestServer, refName: string): T =>
  runningServerOf(testServer).getService<T>(refName);

export const scheduledJobsOf = (testServer: TestServer): ScheduledJob[] => {
  const server = runningServerOf(testServer);
  return server.inspectConsole().signals.flatMap((signalName) => {
    const refName = signalName.replace(/Signal$/, "");
    const internalCls = server.getAdaptor<Internal>(`${refName}Internal`).constructor as InternalCls;
    return ScheduleResolver.jobsOf(refName, internalCls, server.serverMode);
  });
};

//? A job runs here whatever its `serverMode` or `operationMode` says: those decide only where it is scheduled.
export const runInternalOf = async (testServer: TestServer, refName: string, key: string): Promise<void> => {
  const internal = runningServerOf(testServer).getAdaptor<Internal>(
    refName.endsWith("Internal") ? refName : `${refName}Internal`,
  );
  const jobs = (internal.constructor as InternalCls)[INTERNAL_META];
  const job = jobs[key];
  if (!job?.execFn || !runnableJobs.has(job.type)) {
    const runnable = Object.keys(jobs).filter((name) => runnableJobs.has(jobs[name]?.type ?? ""));
    throw new Error(
      `Internal "${refName}" has no job "${key}" to run; it has ${runnable.length ? runnable.join(", ") : "none"}.`,
    );
  }
  await job.execFn.bind(internal)();
};

export class TestServer {
  readonly #logger = new Logger("TestServer");
  readonly #libs: AkanLib[];
  readonly #env: TestEnv;
  readonly #storage: TestStorage;
  readonly #mode: DatabaseMode = TestServer.#modeFromEnv();
  #dropSchema: (() => Promise<void>) | null = null;
  readonly #serverMode: "federation" | "batch" | "all";
  readonly #enableModules: string[];
  readonly #holdJobs: boolean;
  readonly #listen: boolean;
  readonly #web: boolean;
  readonly #port: number;
  readonly #previousEnv = new Map<(typeof TEST_ENV_KEYS)[number], string | undefined>();
  workerId: number;
  #startAt = Date.now();
  #server?: AkanServer;
  #removeTempDir?: () => Promise<void>;
  #releaseFolders?: () => Promise<void>;
  static initClient(env: BaseEnv, workerId?: number) {
    TestServer.applyProcessEnv(env, {
      workerId,
      port: TestPort.of(resolveWorkerId(workerId)),
      serverMode: "all",
    });
  }
  static applyProcessEnv(
    env: BaseEnv,
    {
      workerId,
      port,
      serverMode = "all",
    }: { workerId?: number; port?: number; serverMode?: "federation" | "batch" | "all" } = {},
  ) {
    TestDataDir.ensure();
    const resolvedPort = port ?? TestPort.of(resolveWorkerId(workerId));
    process.env.NODE_ENV = "test";
    process.env.SERVER_MODE = serverMode;
    process.env.PORT = String(resolvedPort);
    publishTestBaseEnv(env);
    process.env.AKAN_PUBLIC_SERVER_PORT = String(resolvedPort);
    process.env.SERVER_HTTP_PROTOCOL = "http:";
    resetEnvCache();
  }
  constructor(env: TestEnv, libs: AkanLib | AkanLib[], options: TestServerOptions = {}) {
    this.workerId = resolveWorkerId(options.workerId);
    this.#port = options.port ?? TestPort.of(this.workerId);
    this.#env = { ...env };
    this.#libs = Array.isArray(libs) ? libs : [libs];
    this.#storage = options.storage ?? "memory";
    this.#serverMode = options.serverMode ?? "all";
    this.#enableModules = options.enableModules ?? [];
    this.#holdJobs = options.holdJobs ?? false;
    this.#listen = options.listen ?? true;
    this.#web = options.web ?? false;
  }
  async init() {
    await StallWatch.over("The test server's boot", this.#initWithRetry());
  }
  async #initWithRetry() {
    let lastError: unknown;
    for (let i = 0; i < MAX_RETRY; i++) {
      try {
        await this.#init();
        return;
      } catch (e) {
        lastError = e;
        this.#logger.error(e as string);
        await this.terminate();
      }
    }
    throw lastError instanceof Error ? lastError : new Error("TestServer Init Failed");
  }
  async #init() {
    const now = Date.now();
    this.#logger.info(`Test System #${this.workerId} Initializing...`);
    this.#releaseFolders = TestFolders.hold();
    this.#rememberProcessEnv();
    // A developer's shell may point at a real database, and the deployment's env wins over the one a test hands in.
    for (const key of ConformanceEnv.deploymentEnvKeys) delete process.env[key];
    TestServer.applyProcessEnv(this.#env, { workerId: this.workerId, port: this.#port, serverMode: this.#serverMode });
    const { databaseFilePath, solidFilePath } = await this.#makeDatabaseFiles();
    const pragmas =
      this.#storage === "memory"
        ? { journalMode: "MEMORY", synchronous: "OFF" }
        : { journalMode: "WAL", synchronous: "NORMAL" };
    this.#env.port = this.#port;
    this.#env.database = { sqlite: { filePath: databaseFilePath, ...pragmas, foreignKeys: true } };
    this.#env.solid = {
      filePath: solidFilePath,
      ...pragmas,
      cleanupIntervalMs: 60_000,
      //? A delayed or retried job is taken on a poll alone, and a test waits for it by the second.
      queuePollIntervalMs: 100,
      queueLeaseMs: 30_000,
    };
    this.#env.onCleanup = () => this.cleanup();
    await this.#applyDatabaseMode();
    ScheduleResolver.holdClockJobs(this.#holdJobs);
    this.#server = new AkanServer(this.#env.appName, this.#env, this.#serverMode, ...this.#libs, {
      enableModules: this.#enableModules,
    });
    await this.#server.start({ listen: this.#listen, web: this.#web });
    runningServers.set(this, this.#server);
    this.#logger.info(
      `Test System #${this.workerId} Initialized, database mode: ${this.#mode}, SQLite: ${this.#storage}`,
    );
    this.#startAt = Date.now();
    this.#logger.info(`Test System #${this.workerId} Activation Time: ${this.#startAt - now}ms`);
  }
  async cleanup() {
    this.#logger.info("SQLite test database cleanup is handled by server termination.");
  }
  async servedMcpCatalogue({ as, ui = false }: McpCatalogueOptions = {}): Promise<ServedMcpCatalogue> {
    const router = this.#server?.mcpRouter;
    if (!router)
      throw new Error("The test server serves no /mcp: it is not started, not listening, or MCP is off for this app.");
    const jwt = as ? ("fetch" in as ? as.fetch.jwt : as.jwt) : null;
    const req = new Request(`http://127.0.0.1:${this.#port}/mcp`, {
      method: "POST",
      headers: jwt ? { authorization: `Bearer ${jwt}` } : {},
    });
    return new ServedMcpCatalogue(router.document, await router.listFor(req, { ui }));
  }
  async terminate() {
    const now = Date.now();
    await sleep(50);
    await this.#server?.stop();
    ScheduleResolver.holdClockJobs(false);
    this.#server = undefined;
    runningServers.delete(this);
    await this.#dropSchema?.();
    this.#dropSchema = null;
    await this.#removeTempDir?.();
    this.#removeTempDir = undefined;
    this.#restoreProcessEnv();
    await this.#releaseFolders?.();
    this.#logger.info(`System Terminated in ${Date.now() - now}ms`);
  }
  // `single` unless `AKAN_TEST_DATABASE_MODE` names another; never the `AKAN_DATABASE_MODE` of a developer's shell.
  static #modeFromEnv(): DatabaseMode {
    return DatabaseModes.parse(process.env.AKAN_TEST_DATABASE_MODE?.trim() || "single", "AKAN_TEST_DATABASE_MODE");
  }

  async #applyDatabaseMode() {
    process.env.AKAN_DATABASE_MODE = this.#mode;
    resetEnvCache();
    if (this.#mode === "single") return;
    const redisUrl = ConformanceEnv.url("redis");
    const postgresUrl = ConformanceEnv.url("postgres");
    const missing = [
      ...(redisUrl ? [] : ["AKAN_TEST_REDIS_URL"]),
      ...(this.#mode === "cluster" && !postgresUrl ? ["AKAN_TEST_POSTGRES_URL"] : []),
    ];
    if (!redisUrl || missing.length)
      throw new Error(
        `AKAN_TEST_DATABASE_MODE=${this.#mode} needs ${missing.join(" and ")}; \`bun run testConformance --keep\` starts both`,
      );
    // One logical Redis database per worker, emptied first. Pub/sub channels are not per database and every worker
    // runs the same app, so a room two workers both joined would hear the other's events.
    const redis = new URL(redisUrl);
    redis.pathname = `/${this.workerId % 16}`;
    process.env.REDIS_URI = redis.toString();
    const { Redis } = await import("ioredis");
    const client = new Redis(redis.toString(), { lazyConnect: true });
    await client.connect();
    await client.flushdb();
    client.disconnect();
    if (this.#mode === "multiple") return;
    const { url, insightUrl, drop } = await ConformanceEnv.postgresSchema(`akan_test_w${this.workerId}`, {
      insight: true,
    });
    this.#env.database = { ...this.#env.database, postgres: { url, insightUrl } };
    this.#dropSchema = drop;
  }
  #rememberProcessEnv() {
    this.#previousEnv.clear();
    for (const key of TEST_ENV_KEYS) this.#previousEnv.set(key, process.env[key]);
  }
  #restoreProcessEnv() {
    this.#previousEnv.forEach((value, key) => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
    this.#previousEnv.clear();
    resetEnvCache();
  }
  async #makeDatabaseFiles() {
    if (this.#storage === "memory") return { databaseFilePath: ":memory:", solidFilePath: ":memory:" };
    const { dir, remove } = TestFolders.make(`akan-${this.#env.appName}-${this.workerId}`);
    this.#removeTempDir = remove;
    return {
      databaseFilePath: join(dir, `${this.#env.appName}.db`),
      solidFilePath: join(dir, `${this.#env.appName}.solid.db`),
    };
  }
}
