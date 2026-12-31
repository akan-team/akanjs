import fs from "node:fs";
import path from "node:path";
import { LayoutCheck } from "../workspace/layoutCheck";

/** Which migrations a dev backend is asked to name: every one at the first start, then only once another has come. */
export class DevMigrations {
  readonly #dir: string;
  readonly #told = new Set<string>();
  #asked: string[] = [];

  constructor(appPath: string) {
    this.#dir = path.join(appPath, LayoutCheck.migrationDir);
  }

  /** For the backend about to start: each migration with the time its file came into this checkout. */
  env(): Record<string, string> {
    const arrivals = this.#arrivals();
    this.#asked = arrivals.map(([id]) => id);
    if (this.#asked.every((id) => this.#told.has(id))) return {};
    return { AKAN_DEV_MIGRATIONS: JSON.stringify(Object.fromEntries(arrivals)) };
  }

  /** The backend that was asked has started. */
  tell(): void {
    for (const id of this.#asked) this.#told.add(id);
  }

  #arrivals(): [string, number][] {
    if (!fs.existsSync(this.#dir)) return [];
    return fs
      .readdirSync(this.#dir)
      .filter((file) => file.endsWith(".ts"))
      .map((file) => [file.slice(0, -".ts".length), fs.statSync(path.join(this.#dir, file)).mtimeMs]);
  }
}
