import type { DatabaseMode } from "akanjs";
import { AkanError, DatabaseModes, getEnv } from "akanjs/base";
import {
  type AdaptorCls,
  BlobStorage,
  BullQueue,
  type CacheAdaptor,
  CacheAdaptorRole,
  type CompressAdaptor,
  CompressAdaptorRole,
  ConsoleLogger,
  type DatabaseAdaptor,
  DatabaseAdaptorRole,
  JsonCompressor,
  type LlmAdaptor,
  LlmAdaptorRole,
  type LoggingAdaptor,
  LoggingAdaptorRole,
  OpenaiLlm,
  type QueueAdaptor,
  QueueAdaptorRole,
  RedisCache,
  type ScheduleAdaptor,
  ScheduleAdaptorRole,
  Scheduler,
  SolidCache,
  SolidPubSub,
  SolidQueue,
  SqliteDatabase,
  type StorageAdaptor,
  StorageAdaptorRole,
  type WebsocketAdaptor,
  WebsocketAdaptorRole,
  WebSocketRedisAdaptor,
} from "akanjs/service";
import { collectAdaptors } from "./resolveHierarchy";

export interface PredefinedAdaptor {
  database: AdaptorCls<DatabaseAdaptor>;
  cache: AdaptorCls<CacheAdaptor>;
  storage: AdaptorCls<StorageAdaptor>;
  queue: AdaptorCls<QueueAdaptor>;
  schedule: AdaptorCls<ScheduleAdaptor>;
  logging: AdaptorCls<LoggingAdaptor>;
  websocket: AdaptorCls<WebsocketAdaptor>;
  compress: AdaptorCls<CompressAdaptor>;
  llm: AdaptorCls<LlmAdaptor>;
}

export const predefinedAdaptorRole = {
  database: DatabaseAdaptorRole,
  cache: CacheAdaptorRole,
  storage: StorageAdaptorRole,
  queue: QueueAdaptorRole,
  schedule: ScheduleAdaptorRole,
  logging: LoggingAdaptorRole,
  websocket: WebsocketAdaptorRole,
  compress: CompressAdaptorRole,
  llm: LlmAdaptorRole,
} satisfies PredefinedAdaptor;

export const predefinedAdaptor = {
  database: SqliteDatabase,
  cache: SolidCache,
  storage: BlobStorage,
  queue: SolidQueue,
  schedule: Scheduler,
  logging: ConsoleLogger,
  websocket: SolidPubSub,
  compress: JsonCompressor,
  llm: OpenaiLlm,
};

export const collectPredefinedDependencies = (adaptors: PredefinedAdaptor): AdaptorCls[] => {
  const roles = new Set<AdaptorCls>(Object.values(predefinedAdaptorRole));
  return [...collectAdaptors(Object.values(adaptors))].filter((adaptor) => !roles.has(adaptor));
};

//? By its file: an `import()` of the barrel puts everything the barrel names in the chunk.
const loadPostgresDatabase = async () =>
  (await import("../../service/predefinedAdaptor/sql/PostgresDatabase")).PostgresDatabase;

// multiple: one SQLite WAL file on a shared host volume, the rest on Redis.
export const getPredefinedAdaptor = async (mode: DatabaseMode = "single"): Promise<PredefinedAdaptor> => {
  if (DatabaseModes.parse(mode, "The database mode") === "single") return predefinedAdaptor;
  return {
    ...predefinedAdaptor,
    ...(mode === "cluster" ? { database: await loadPostgresDatabase() } : {}),
    cache: RedisCache,
    queue: BullQueue,
    websocket: WebSocketRedisAdaptor,
  };
};

// Fails the boot with what to fix, instead of an import error inside an adaptor's init.
export const resolveDatabaseMode = (): DatabaseMode => {
  const { environment, operationMode } = getEnv();
  const mode = DatabaseModes.resolve({
    requested: process.env.AKAN_DATABASE_MODE,
    declared: process.env.AKAN_DATABASE_MODES,
    local: environment === "local" || operationMode === "local",
  });
  const missing = DatabaseModes.drivers[mode].filter((driver) => {
    try {
      import.meta.resolve(driver);
      return false;
    } catch {
      return true;
    }
  });
  if (missing.length)
    throw new AkanError(
      "invalidConfig",
      `The ${mode} database mode imports ${missing.join(", ")}, ${
        process.env.AKAN_DATABASE_MODES?.trim()
          ? `not installed here. In the workspace run \`akan start\` with AKAN_DATABASE_MODE=${mode}, which offers to install the versions Akan.js works with; beside a build run \`bun install\` in its folder.`
          : `which this build does not carry. Declare "${mode}" in database.modes of akan.config.ts: akan build bundles the drivers of every declared mode, and akan start with AKAN_DATABASE_MODE=${mode} installs them.`
      }`,
    );
  return mode;
};
