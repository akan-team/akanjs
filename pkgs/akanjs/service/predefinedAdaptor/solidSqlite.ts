import type { Dayjs } from "akanjs/base";
import { timerMs } from "../../common/timerMs";
import { defaultSqliteFile } from "./sqlitePath";

export interface SolidConfig {
  filePath?: string;
  journalMode?: "WAL" | "DELETE" | "TRUNCATE" | "PERSIST" | "MEMORY" | "OFF";
  busyTimeoutMs?: number;
  synchronous?: "OFF" | "NORMAL" | "FULL" | "EXTRA";
  cleanupIntervalMs?: number;
  queuePollIntervalMs?: number;
  queueLeaseMs?: number;
  queueFailedRetentionMs?: number;
}

export interface SolidEnv {
  workspaceRoot?: string;
  solid?: SolidConfig;
}

export type SolidValueType = "string" | "number" | "buffer" | "json";

/** @internal */
export const getSolidConfig = (env: SolidEnv): Required<SolidConfig> => {
  return {
    // Where the data lives is the deployment's to say, over whatever the build bundled.
    filePath: process.env.AKAN_SOLID_DB_PATH ?? env.solid?.filePath ?? defaultSqliteFile("_solid", env.workspaceRoot),
    journalMode: env.solid?.journalMode ?? "WAL",
    busyTimeoutMs: env.solid?.busyTimeoutMs ?? 5000,
    synchronous: env.solid?.synchronous ?? "NORMAL",
    cleanupIntervalMs: timerMs(env.solid?.cleanupIntervalMs ?? 60_000),
    queuePollIntervalMs: timerMs(env.solid?.queuePollIntervalMs ?? 2000),
    queueLeaseMs: timerMs(env.solid?.queueLeaseMs ?? 30_000),
    queueFailedRetentionMs: env.solid?.queueFailedRetentionMs ?? 7 * 24 * 60 * 60 * 1000,
  };
};

export const encodeSolidValue = (value: unknown): { type: SolidValueType; value: string | Buffer } => {
  if (Buffer.isBuffer(value)) return { type: "buffer", value };
  if (value instanceof Uint8Array)
    return { type: "buffer", value: Buffer.from(value.buffer, value.byteOffset, value.byteLength) };
  if (typeof value === "number") return { type: "number", value: String(value) };
  if (typeof value === "string") return { type: "string", value };
  return { type: "json", value: JSON.stringify(value ?? null) };
};

export const decodeSolidValue = <T>(type: SolidValueType, value: string | Buffer | null): T | undefined => {
  if (value === null) return undefined;
  if (type === "buffer") return Buffer.isBuffer(value) ? (value as T) : (Buffer.from(value) as T);
  if (type === "number") return Number(value) as T;
  if (type === "json") return JSON.parse(typeof value === "string" ? value : value.toString()) as T;
  return String(value) as T;
};

export const toEpochMs = (value?: Dayjs | number | null) => {
  if (value == null) return null;
  if (typeof value === "number") return value;
  return value.toDate().getTime();
};
