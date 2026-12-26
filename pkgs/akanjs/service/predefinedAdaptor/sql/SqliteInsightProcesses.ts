import path from "node:path";
import { toError } from "akanjs/common";
import { timerMs } from "../../../common/timerMs";
import { InsightQueryError } from "../../insightQueryError";
import { type InsightAnswer, type InsightCell, insightProcessCode, type InsightQuestion } from "./insightProcessCode";

/**
 * Runs each insight query in a process of its own: `bun:sqlite` holds the thread it runs on until the statement ends,
 * and a statement in it cannot be ended, a process can.
 */
export class SqliteInsightProcesses {
  //? Where SQLite sorts what does not fit in memory, what Windows needs to start a process, and what 'localtime' reads.
  static readonly #env = ["SystemRoot", "TMPDIR", "TEMP", "TMP", "SQLITE_TMPDIR", "TZ"];
  //? SQLITE_ERROR, READONLY, TOOBIG, MISMATCH, AUTH and RANGE are about the statement, the others about the database.
  static readonly #refusals = new Set([1, 8, 18, 20, 23, 25]);

  readonly #atOnce: number;
  readonly #longestMs: number;
  readonly #stopped = new AbortController();
  readonly #waiting: (() => void)[] = [];
  readonly #asked = new Set<Promise<unknown>>();
  #running = 0;

  /**
   * `writePatienceMs` is given for a database without WAL, where a query keeps every commit waiting until it ends: one
   * runs at a time then, and it ends before a write gives up.
   */
  constructor({ writePatienceMs = 0 }: { writePatienceMs?: number } = {}) {
    this.#atOnce = writePatienceMs ? 1 : 2;
    this.#longestMs = writePatienceMs ? writePatienceMs * 0.8 : Number.POSITIVE_INFINITY;
  }

  /** The rows of `question`; the time it waits for its turn counts toward `timeoutMs`. */
  async ask(question: InsightQuestion, timeoutMs: number, closed: AbortSignal): Promise<Record<string, unknown>[]> {
    const limitMs = Math.min(timeoutMs, this.#longestMs);
    const late = new AbortController();
    const timer = setTimeout(
      () => late.abort(new InsightQueryError("insightTimeout", `Insight query exceeded ${limitMs}ms.`)),
      timerMs(limitMs),
    );
    const answer = this.#answer(question, AbortSignal.any([this.#stopped.signal, closed, late.signal]));
    const settled = answer.catch(() => undefined);
    this.#asked.add(settled);
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
      this.#asked.delete(settled);
    }
  }

  /** Ends every process, and answers once none is left. */
  async stop() {
    this.#stopped.abort(new InsightQueryError("insightUnavailable", "The database is closed."));
    await Promise.all(this.#asked);
  }

  async #answer(question: InsightQuestion, signal: AbortSignal) {
    await this.#turn(signal);
    try {
      return SqliteInsightProcesses.#rowsOf(await SqliteInsightProcesses.#run(question, signal));
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running -= 1;
    }
  }

  async #turn(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#running < this.#atOnce) {
      this.#running += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        signal.removeEventListener("abort", leave);
        resolve();
      };
      const leave = () => {
        this.#waiting.splice(this.#waiting.indexOf(enter), 1);
        reject(signal.reason);
      };
      this.#waiting.push(enter);
      signal.addEventListener("abort", leave, { once: true });
    });
  }

  static #start() {
    try {
      return Bun.spawn([process.execPath, "--no-env-file", "-e", insightProcessCode], {
        //? Bun reads a bunfig.toml of the folder it starts in, which could load code: the app's folder may hold one, and
        //? anybody can put one into a temp folder.
        cwd: path.dirname(process.execPath),
        env: {
          ...Object.fromEntries(
            SqliteInsightProcesses.#env.flatMap((key) => (process.env[key] ? [[key, process.env[key]]] : [])),
          ),
          //? The executable of a desktop app that carries its server is the app, and Bun only with this set.
          BUN_BE_BUN: "1",
        },
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
        windowsHide: true,
      });
    } catch (error) {
      throw SqliteInsightProcesses.#unavailable(`could not start: ${toError(error).message}`, error);
    }
  }

  static async #run(question: InsightQuestion, signal: AbortSignal): Promise<InsightAnswer> {
    signal.throwIfAborted();
    const child = SqliteInsightProcesses.#start();
    const kill = () => child.kill("SIGKILL");
    signal.addEventListener("abort", kill, { once: true });
    try {
      void SqliteInsightProcesses.#tell(child.stdin, question);
      const [answer, complaint] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
      signal.throwIfAborted();
      if (child.exitCode !== 0 || !answer)
        throw SqliteInsightProcesses.#unavailable(
          `ended ${child.signalCode ? `on ${child.signalCode}` : `with ${child.exitCode}`}: ${complaint.trim().slice(-500)}`,
        );
      return JSON.parse(answer) as InsightAnswer;
    } finally {
      signal.removeEventListener("abort", kill);
      kill();
      await child.exited;
    }
  }

  //? The input stays open: the process ends itself once it closes. One that is already gone tells why by its exit.
  static async #tell(input: Bun.FileSink, question: InsightQuestion) {
    try {
      await input.write(`${JSON.stringify(question)}\n`);
      await input.flush();
    } catch {
      return;
    }
  }

  static #rowsOf({ rows = [], failure }: InsightAnswer) {
    if (!failure) {
      for (const row of rows as Record<string, unknown>[])
        for (const [column, cell] of Object.entries(row))
          if (cell && typeof cell === "object") row[column] = SqliteInsightProcesses.#valueOf(cell as InsightCell);
      return rows as Record<string, unknown>[];
    }
    if (failure.at === "query" && SqliteInsightProcesses.#refusals.has((failure.errno ?? 0) & 0xff))
      throw new InsightQueryError("invalidInsightQuery", `SQLite refused the insight query: ${failure.message}`);
    throw SqliteInsightProcesses.#unavailable(`failed: ${failure.message}`);
  }

  static #valueOf(cell: InsightCell) {
    if (!cell || typeof cell !== "object") return cell;
    return "bytes" in cell ? Uint8Array.fromBase64(cell.bytes) : Number(cell.number);
  }

  static #unavailable(what: string, cause?: unknown) {
    return new InsightQueryError("insightUnavailable", `The process of an insight query ${what}`, { cause });
  }
}
