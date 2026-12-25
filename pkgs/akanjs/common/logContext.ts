import type { LogRecord } from "./Logger";

/** A per-request ring of every record; the trace decides at its end whether any of it is shown. */
export interface LogFlightRecorder {
  minSev: number;
  capture(record: LogRecord, written: boolean): void;
}

/** @internal */
export interface LogContextSnapshot {
  traceId: string | null;
  endpoint: string | null;
  origin: string | null;
  link?: string | null;
  flight?: LogFlightRecorder | null;
  /** A per-request floor below the process level (`x-akan-debug`); `null` when the request asked for nothing. */
  debugSev?: number | null;
}

/** @internal */
export type LogContextReader = () => LogContextSnapshot | undefined;

// Pinned to `process`: the worker evaluates the app bundle and the framework runtime as separate module realms.
const slot: { __akanLogContextReader?: LogContextReader | null } =
  typeof process === "undefined" ? {} : (process as { __akanLogContextReader?: LogContextReader | null });

/** @internal */
export const registerLogContextReader = (reader: LogContextReader | null) => {
  slot.__akanLogContextReader = reader;
};

/** @internal */
export const readLogContext = () => slot.__akanLogContextReader?.();
