import { appendFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { getEnv } from "akanjs/base";
import dayjs from "dayjs";
import { envOctalMode, envPositiveNumber, isEnvOff } from "../serverEnv";

interface RotatingLogWriterState {
  date: string;
  sequence: number;
  sizeBytes: number;
}

interface WaitingChunk {
  date: string;
  text: string;
  bytes: number;
}

interface ProcessLines {
  waiting: WaitingChunk[];
  bytes: number;
  writing: Promise<void> | null;
}

interface RotatingLogWriterFile {
  fileName: string;
  date: string;
  sequence: number;
}

export interface RotatingLogWriterOptions {
  logDir: string;
  appName: string;
  environment: string;
  operationMode: string;
  maxSizeBytes?: number;
  maxFiles?: number;
  /** Text one process may have waiting for the disk; what comes past it is lost and counted. */
  maxWaitingBytes?: number;
  fileMode?: number;
  now?: () => Date;
  warn?: (message: string) => void;
}

export class RotatingLogWriter {
  static readonly defaultMaxSizeBytes = 50 * 1024 * 1024;
  static readonly defaultMaxFiles = 100;
  static readonly defaultMaxWaitingBytes = 16 * 1024 * 1024;
  static readonly warnEveryMs = 60_000;
  static readonly defaultFileMode = 0o600;

  readonly #logDir: string;
  readonly #basePrefix: string;
  readonly #maxSizeBytes: number;
  readonly #maxFiles: number;
  readonly #maxWaitingBytes: number;
  readonly #fileMode: number;
  readonly #now: () => Date;
  readonly #warn: (message: string) => void;
  readonly #states = new Map<string, RotatingLogWriterState>();
  readonly #lines = new Map<string, ProcessLines>();
  #ready: Promise<void> | null = null;
  #lost = 0;
  #lostTo = "";
  #warnedAt = Number.NEGATIVE_INFINITY;

  constructor(options: RotatingLogWriterOptions) {
    this.#logDir = options.logDir;
    this.#basePrefix = [
      RotatingLogWriter.sanitizeFilePart(options.appName),
      RotatingLogWriter.sanitizeFilePart(options.environment),
      RotatingLogWriter.sanitizeFilePart(options.operationMode),
    ].join("-");
    this.#maxSizeBytes = options.maxSizeBytes ?? RotatingLogWriter.defaultMaxSizeBytes;
    this.#maxFiles = options.maxFiles ?? RotatingLogWriter.defaultMaxFiles;
    this.#maxWaitingBytes = options.maxWaitingBytes ?? RotatingLogWriter.defaultMaxWaitingBytes;
    this.#fileMode = options.fileMode ?? RotatingLogWriter.defaultFileMode;
    this.#now = options.now ?? (() => new Date());
    this.#warn = options.warn ?? RotatingLogWriter.#defaultWarn;
  }

  static fromRuntimeDir(runtimeDir: string): RotatingLogWriter | null {
    if (isEnvOff("AKAN_LOG_TO_FILE")) return null;
    try {
      const env = getEnv();
      return new RotatingLogWriter({
        logDir: path.resolve(process.env.AKAN_LOG_DIR ?? path.join(runtimeDir, "logs")),
        appName: env.appName,
        environment: env.environment,
        operationMode: env.operationMode,
        maxSizeBytes: RotatingLogWriter.#maxSizeBytesFromEnv(),
        maxFiles: envPositiveNumber("AKAN_LOG_MAX_FILES", { integer: true }) ?? RotatingLogWriter.defaultMaxFiles,
        fileMode: RotatingLogWriter.fileMode(),
      });
    } catch (error) {
      RotatingLogWriter.#defaultWarn(
        `File logging disabled because runtime env could not be resolved: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return null;
    }
  }

  static sanitizeFilePart(value: string) {
    return value.replace(/[^a-zA-Z0-9._-]/g, "_");
  }

  write(processKey: string, chunk: string) {
    if (!chunk) return;
    const safeProcessKey = RotatingLogWriter.sanitizeFilePart(processKey);
    const lines = this.#lines.get(safeProcessKey) ?? { waiting: [], bytes: 0, writing: null };
    this.#lines.set(safeProcessKey, lines);
    const bytes = Buffer.byteLength(chunk);
    if (lines.waiting.length && lines.bytes + bytes > this.#maxWaitingBytes) {
      this.#lose(1, "they come faster than the disk takes them");
      return;
    }
    lines.waiting.push({ date: dayjs(this.#now()).format("YYYY-MM-DD"), text: chunk, bytes });
    lines.bytes += bytes;
    lines.writing ??= this.#writeWaiting(safeProcessKey, lines);
  }

  async close() {
    await Promise.all([...this.#lines.values()].map((lines) => lines.writing));
    this.#warnedAt = Number.NEGATIVE_INFINITY;
    this.#tellLost();
  }

  async #writeWaiting(processKey: string, lines: ProcessLines) {
    while (lines.waiting.length) {
      try {
        await this.#writeBatch(processKey, lines);
        this.#tellLost();
      } catch (error) {
        //? Forgotten, so a folder that was removed or could not be made is made for the next lines.
        this.#ready = null;
        this.#lose(lines.waiting.length, error instanceof Error ? error.message : String(error));
        lines.waiting = [];
        lines.bytes = 0;
      }
    }
    lines.writing = null;
  }

  //? One append for all that waits: each opens the file anew, which costs more than the line it writes.
  async #writeBatch(processKey: string, lines: ProcessLines) {
    this.#ready ??= mkdir(this.#logDir, { recursive: true }).then(() => undefined);
    await this.#ready;
    const [first] = lines.waiting;
    let state = this.#states.get(processKey);
    let createdState = false;

    if (
      !state ||
      state.date !== first.date ||
      (state.sizeBytes > 0 && state.sizeBytes + first.bytes > this.#maxSizeBytes)
    ) {
      state = await this.#createState(processKey, first.date);
      this.#states.set(processKey, state);
      createdState = true;
    }

    const fits = this.#fitting(lines.waiting, state);
    const filePath = this.#getFilePath(processKey, state.date, state.sequence);
    await appendFile(filePath, fits.map(({ text }) => text).join(""), { mode: this.#fileMode });
    const bytes = fits.reduce((sum, chunk) => sum + chunk.bytes, 0);
    state.sizeBytes += bytes;
    lines.bytes -= bytes;
    lines.waiting.splice(0, fits.length);
    if (!createdState) return;
    await this.#cleanupRetention(processKey).catch((error: unknown) =>
      this.#warn(`Old Akan log files were not removed: ${error instanceof Error ? error.message : String(error)}`),
    );
  }

  #fitting(waiting: WaitingChunk[], { date, sizeBytes }: RotatingLogWriterState) {
    let size = sizeBytes;
    const end = waiting.findIndex((chunk, index) => {
      if (index > 0 && (chunk.date !== date || size + chunk.bytes > this.#maxSizeBytes)) return true;
      size += chunk.bytes;
      return false;
    });
    return end < 0 ? [...waiting] : waiting.slice(0, end);
  }

  #lose(count: number, to: string) {
    this.#lost += count;
    this.#lostTo = to;
    this.#tellLost();
  }

  #tellLost() {
    const now = performance.now();
    if (!this.#lost || now - this.#warnedAt < RotatingLogWriter.warnEveryMs) return;
    this.#warn(
      `${this.#lost} log ${this.#lost === 1 ? "line is" : "lines are"} missing from the files in ${this.#logDir}: ${this.#lostTo}`,
    );
    this.#lost = 0;
    this.#warnedAt = now;
  }

  async #createState(processKey: string, date: string): Promise<RotatingLogWriterState> {
    const sequence = await this.#getNextSequence(processKey, date);
    const filePath = this.#getFilePath(processKey, date, sequence);
    const sizeBytes = await stat(filePath).then(
      (file) => file.size,
      () => 0,
    );
    return { date, sequence, sizeBytes };
  }

  async #getNextSequence(processKey: string, date: string) {
    const files = await this.#listProcessFiles(processKey);
    const latestSequence = files
      .filter((file) => file.date === date)
      .reduce((latest, file) => Math.max(latest, file.sequence), 0);
    return latestSequence + 1;
  }

  async #cleanupRetention(processKey: string) {
    const files = await this.#listProcessFiles(processKey);
    const staleFiles = files
      .sort((a, b) => b.date.localeCompare(a.date) || b.sequence - a.sequence)
      .slice(this.#maxFiles);
    await Promise.all(staleFiles.map((file) => rm(path.join(this.#logDir, file.fileName), { force: true })));
  }

  async #listProcessFiles(processKey: string): Promise<RotatingLogWriterFile[]> {
    let fileNames: string[];
    try {
      fileNames = await readdir(this.#logDir);
    } catch {
      return [];
    }
    return fileNames.flatMap((fileName) => {
      if (!fileName.startsWith(`${this.#basePrefix}-`)) return [];
      const rest = fileName.slice(this.#basePrefix.length + 1);
      const match = /^(\d{4}-\d{2}-\d{2})-(.+)-(\d{4})\.log$/.exec(rest);
      if (!match) return [];
      const [, date, fileProcessKey, sequenceRaw] = match;
      if (fileProcessKey !== processKey || !sequenceRaw) return [];
      return [{ fileName, date, sequence: Number(sequenceRaw) }];
    });
  }

  #getFilePath(processKey: string, date: string, sequence: number) {
    return path.join(
      this.#logDir,
      `${this.#basePrefix}-${date}-${processKey}-${String(sequence).padStart(4, "0")}.log`,
    );
  }

  static #maxSizeBytesFromEnv() {
    const mb = envPositiveNumber("AKAN_LOG_MAX_SIZE_MB");
    return mb ? Math.floor(mb * 1024 * 1024) : RotatingLogWriter.defaultMaxSizeBytes;
  }

  static fileMode(
    value = process.env.AKAN_LOG_FILE_MODE,
    warn: (message: string) => void = RotatingLogWriter.#defaultWarn,
  ) {
    return envOctalMode("AKAN_LOG_FILE_MODE", { value, fallback: RotatingLogWriter.defaultFileMode, warn });
  }

  static #defaultWarn(message: string) {
    process.stderr.write(`[AkanLog] ${message}\n`);
  }
}
