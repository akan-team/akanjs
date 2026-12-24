import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

/** server-output.log moves to server-output.log.1 past this size. */
export const OUTPUT_LOG_LIMIT = 1 << 20;

export class ServerOutputLog {
  readonly folder: string;
  readonly #file: string;
  #size = -1;

  constructor(dataDir: string) {
    this.folder = join(dataDir, "runtime", "logs");
    this.#file = join(this.folder, "server-output.log");
  }

  record(line: string): void {
    try {
      if (this.#size < 0) {
        mkdirSync(this.folder, { recursive: true });
        this.#size = existsSync(this.#file) ? statSync(this.#file).size : 0;
      }
      if (this.#size > OUTPUT_LOG_LIMIT) {
        renameSync(this.#file, `${this.#file}.1`);
        this.#size = 0;
      }
      const text = `${new Date().toISOString()} ${line}\n`;
      appendFileSync(this.#file, text);
      this.#size += Buffer.byteLength(text);
    } catch {
      // The console still has the line.
    }
  }
}
