import type { DatabaseMode } from "./baseEnv";
import { ConfigValueError } from "./configValueError";
import { isOneOf } from "./isOneOf";

/** @internal */
export interface DatabaseModeRequest {
  /** `AKAN_DATABASE_MODE`: the mode a deployment names. */
  requested: string | undefined;
  /** `AKAN_DATABASE_MODES`: what the build carries drivers for, first one the default. Unset allows any. */
  declared: string | undefined;
  /** A developer machine, which may leave the mode unnamed when the build carries several. */
  local: boolean;
}

/** @internal Shared by the CLI and the server. */
export class DatabaseModes {
  static readonly all = ["single", "multiple", "cluster"] as const satisfies readonly DatabaseMode[];
  /** Packages a mode imports at runtime. A build carries them for every mode the app declares. */
  static readonly drivers: { [mode in DatabaseMode]: readonly string[] } = {
    single: [],
    multiple: ["bullmq", "ioredis"],
    cluster: ["bullmq", "ioredis", "postgres"],
  };
  static readonly #stores: { [mode in DatabaseMode]: string } = {
    single: "sqlite · solid",
    multiple: "sqlite · redis",
    cluster: "postgres · redis",
  };

  static describe(mode: DatabaseMode) {
    return `${mode} (${DatabaseModes.#stores[mode]})`;
  }

  static parse(value: string, source: string): DatabaseMode {
    const mode = value.trim();
    if (isOneOf(DatabaseModes.all, mode)) return mode;
    throw new ConfigValueError(
      "invalidDatabaseMode",
      `${source} must be one of ${DatabaseModes.all.join(", ")}, and it holds something else.`,
    );
  }

  static parseList(value: string, source: string): DatabaseMode[] {
    const modes = value
      .split(",")
      .filter((mode) => mode.trim())
      .map((mode) => DatabaseModes.parse(mode, source));
    if (!modes.length) throw new ConfigValueError("noDatabaseMode", `${source} names no database mode`);
    return [...new Set(modes)];
  }

  /**
   * Throws when a build carrying several modes names none: the fallback would be a SQLite file in each container,
   * which a cluster deployment would discover only once its instances disagreed.
   */
  static resolve({ requested, declared, local }: DatabaseModeRequest): DatabaseMode {
    const modes = declared?.trim() ? DatabaseModes.parseList(declared, "AKAN_DATABASE_MODES") : null;
    if (requested?.trim()) {
      const mode = DatabaseModes.parse(requested, "AKAN_DATABASE_MODE");
      if (modes && !modes.includes(mode))
        throw new ConfigValueError(
          "databaseModeNotBuilt",
          `AKAN_DATABASE_MODE is ${mode}, but this build carries only ${modes.join(", ")}. Add "${mode}" to database.modes in akan.config.ts and rebuild.`,
        );
      return mode;
    }
    if (!modes) return "single";
    if (modes.length === 1 || local) return modes[0];
    throw new ConfigValueError(
      "databaseModeUnset",
      `This build runs in ${modes.join(" or ")} mode, and AKAN_DATABASE_MODE names neither. Set it to say which this deployment is.`,
    );
  }

  /** `resolve` for readers that cannot fail a boot; the boot itself resolves again and reports the reason. */
  static settle(request: DatabaseModeRequest): DatabaseMode | undefined {
    try {
      return DatabaseModes.resolve(request);
    } catch {
      return undefined;
    }
  }
}
