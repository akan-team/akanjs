import fs from "node:fs";
import path from "node:path";
import { LayoutCheck } from "../workspace/layoutCheck";

/** The migrations a dev backend is asked to name, until one that was asked has started. */
export class DevMigrations {
  readonly #dir: string;
  #told = false;

  constructor(appPath: string) {
    this.#dir = path.join(appPath, LayoutCheck.migrationDir);
  }

  /** For the backend about to start: each migration with the time its file came into this checkout. */
  env(): Record<string, string> {
    if (this.#told || !fs.existsSync(this.#dir)) return {};
    const arrivals = fs
      .readdirSync(this.#dir)
      .filter((file) => file.endsWith(".ts"))
      .map((file) => [file.slice(0, -".ts".length), fs.statSync(path.join(this.#dir, file)).mtimeMs]);
    return { AKAN_DEV_MIGRATIONS: JSON.stringify(Object.fromEntries(arrivals)) };
  }

  tell(): void {
    this.#told = true;
  }
}
