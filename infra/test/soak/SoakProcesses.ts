import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { SoakReading } from "./probe";

export type SoakReadings = Map<number, SoakReading>;

/** Has every process of one server tell what it holds. */
export class SoakProcesses {
  static readonly #readMs = 60_000;
  readonly #folder: string;

  private constructor(folder: string) {
    this.#folder = folder;
  }

  static async open(): Promise<SoakProcesses> {
    return new SoakProcesses(await mkdtemp(path.join(tmpdir(), "akan-soak-")));
  }

  env({ holders = false, aheadMs = 0 }: { holders?: boolean; aheadMs?: number } = {}): Record<string, string> {
    return {
      BUN_OPTIONS: `--preload=${path.join(import.meta.dir, "probe.ts")}`,
      AKAN_SOAK_DIR: this.#folder,
      AKAN_SOAK_AHEAD_MS: String(aheadMs),
      ...(holders ? { AKAN_SOAK_HOLDERS: "1" } : {}),
    };
  }

  /** For the readings from now on. */
  async setAhead(ms: number) {
    await Bun.write(path.join(this.#folder, "ahead"), String(ms));
  }

  /** Each process collects its garbage first. */
  async read(): Promise<SoakReadings> {
    const before = await this.#files();
    const alive = [...before.values()].filter(({ pid }) => SoakProcesses.#ask(pid));
    const from = performance.now();
    for (;;) {
      const now = await this.#files();
      const read = alive.flatMap(({ pid, nth }) => {
        const reading = now.get(pid);
        return reading && reading.nth > nth ? [[pid, reading] as const] : [];
      });
      if (read.length === alive.length) return new Map(read);
      if (performance.now() - from > SoakProcesses.#readMs)
        throw new Error(`${alive.length - read.length} process(es) did not tell what they hold`);
      await Bun.sleep(50);
    }
  }

  async #files(): Promise<SoakReadings> {
    const names = (await readdir(this.#folder)).filter((name) => name.endsWith(".json"));
    const readings = await Promise.all(
      names.map(async (name) => (await Bun.file(path.join(this.#folder, name)).json()) as SoakReading),
    );
    return new Map(readings.map((reading) => [reading.pid, reading]));
  }

  async close() {
    await rm(this.#folder, { recursive: true, force: true });
  }

  static #ask(pid: number): boolean {
    try {
      process.kill(pid, "SIGUSR2");
      return true;
    } catch {
      return false;
    }
  }
}
