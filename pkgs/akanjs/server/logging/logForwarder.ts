import { Logger, type LogRecord, logSeverity } from "akanjs/common";
import type { AkanIpcMessage } from "akanjs/service";
import { isEnvEnabled } from "../serverEnv";

export interface LogForwarderOptions {
  flushMs?: number;
  maxRecords?: number;
  maxBytes?: number;
  maxQueue?: number;
  /** Batches handed to the channel that the other process has not taken yet; past it, records wait in the queue. */
  maxUnsent?: number;
  maxMessageChars?: number;
}

export class LogForwarder {
  static readonly defaultFlushMs = 20;
  static readonly defaultMaxRecords = 64;
  static readonly defaultMaxBytes = 32 * 1024;
  static readonly defaultMaxQueue = 1_000;
  static readonly defaultMaxUnsent = 256;
  static readonly defaultMaxMessageChars = 16 * 1024;
  static readonly closeTimeoutMs = 1_000;

  readonly #send: (message: AkanIpcMessage, onSent?: () => void) => void;
  readonly #flushMs: number;
  readonly #maxRecords: number;
  readonly #maxBytes: number;
  readonly #maxQueue: number;
  readonly #maxUnsent: number;
  readonly #maxMessageChars: number;
  readonly #alwaysOn = isEnvEnabled("AKAN_LOG_STREAM");
  // In an ndjson deployment this process writes nothing itself, so what the stdout level admits must go up.
  readonly #baseSev: number | null = Logger.isNdjson ? logSeverity[Logger.level] : null;
  #queue: LogRecord[] = [];
  #dropped = 0;
  #unsent = 0;
  #onAllSent: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #removeSink: (() => void) | null = null;
  #minSev: number | null = null;

  constructor(send: (message: AkanIpcMessage, onSent?: () => void) => void, options: LogForwarderOptions = {}) {
    this.#send = send;
    this.#flushMs = options.flushMs ?? LogForwarder.defaultFlushMs;
    this.#maxRecords = options.maxRecords ?? LogForwarder.defaultMaxRecords;
    this.#maxBytes = options.maxBytes ?? LogForwarder.defaultMaxBytes;
    this.#maxQueue = options.maxQueue ?? LogForwarder.defaultMaxQueue;
    this.#maxUnsent = options.maxUnsent ?? LogForwarder.defaultMaxUnsent;
    this.#maxMessageChars = options.maxMessageChars ?? LogForwarder.defaultMaxMessageChars;
    if (this.minSev !== null) this.setMinSev(null);
  }

  get minSev(): number | null {
    const base = this.#alwaysOn ? 0 : this.#baseSev;
    if (base === null) return this.#minSev;
    return this.#minSev === null ? base : Math.min(base, this.#minSev);
  }

  get active() {
    return this.#removeSink !== null;
  }

  setMinSev(minSev: number | null) {
    this.#minSev = minSev;
    const floor = this.minSev;
    this.#removeSink?.();
    this.#removeSink = null;
    if (floor === null) {
      this.flush();
      return;
    }
    this.#removeSink = Logger.addSink((entry) => this.push(entry.record), {
      minLevel: Logger.levelAtOrAbove(floor),
    });
  }

  push(record: LogRecord) {
    const floor = this.minSev;
    if (floor === null) return;
    if (record.level !== null && record.sev < floor && !Logger.isPromoted(record)) return;
    if (this.#queue.length >= this.#maxQueue) {
      this.#queue.shift();
      this.#dropped += 1;
    }
    this.#queue.push(this.#clip(record));
    if (this.#queue.length >= this.#maxRecords) this.#sendWaiting();
    else this.#timer ??= setTimeout(() => this.#sendWaiting(), this.#flushMs);
  }

  /** `dropped` counts the records that were lost on their way here. */
  pushMany(records: LogRecord[], dropped = 0) {
    this.#dropped += dropped;
    for (const record of records) this.push(record);
  }

  /** Sends all that is queued, however much is still under way: for a process about to end. */
  flush() {
    this.#sendWaiting(Number.POSITIVE_INFINITY);
  }

  //? The channel itself has no limit: what it is handed while the other process is busy stays in this one's memory.
  #sendWaiting(maxUnsent = this.#maxUnsent) {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    while (this.#queue.length && this.#unsent < maxUnsent) this.#sendBatch();
  }

  #sendBatch() {
    const batch: LogRecord[] = [];
    let bytes = 0;
    while (this.#queue.length && batch.length < this.#maxRecords) {
      const next = this.#queue[0] as LogRecord;
      const size = next.message.length + 200;
      if (batch.length && bytes + size > this.#maxBytes) break;
      batch.push(next);
      bytes += size;
      this.#queue.shift();
    }
    const dropped = this.#dropped;
    this.#dropped = 0;
    this.#unsent += 1;
    this.#send({ type: "log.records", records: batch, ...(dropped ? { dropped } : {}), pid: process.pid }, () => {
      this.#unsent -= 1;
      if (!this.#timer) this.#sendWaiting();
      if (!this.#unsent) this.#onAllSent?.();
    });
  }

  // Bun IPC loses a large message, and every one queued behind it, when the process exits right after sending it.
  close(): Promise<void> {
    this.#removeSink?.();
    this.#removeSink = null;
    this.flush();
    if (!this.#unsent) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, LogForwarder.closeTimeoutMs);
      timer.unref?.();
      this.#onAllSent = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  #clip(record: LogRecord): LogRecord {
    if (record.message.length <= this.#maxMessageChars) return record;
    const cut = record.message.length - this.#maxMessageChars;
    return { ...record, message: `${record.message.slice(0, this.#maxMessageChars)}…[truncated ${cut} chars]` };
  }
}
