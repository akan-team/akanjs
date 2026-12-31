/** @internal What is told of a start that failed, in this process or in a replica, which sends it to its gateway. */
export interface StartFailure {
  message: string;
  name: string;
  stack: string;
  /** The code of each `AkanError` behind it, `null` for any other error. */
  codes: (string | null)[];
  /** The env file whose own code was running. */
  envFile?: string;
}

type ToldFailure = Pick<StartFailure, "message"> & Partial<StartFailure>;

/**
 * @internal
 * A start that ends for what was set or declared, or for a database that is away, and not for a bug: its message says
 * what to mend, and a stack would lead to the check that found it.
 */
export class StartRefusal {
  /** The `Symbol.for` key under which a built env file names itself while it is loaded: a bundle's stack names no file. */
  static readonly envFileKey = "akan.serverEnv.loading";
  static readonly #codes: ReadonlySet<string | null> = new Set([
    "secretEnvMissing",
    "secretEnvInvalid",
    "serverEnvUnbuilt",
    "envProfileUnbuilt",
    "invalidDatabaseMode",
    "noDatabaseMode",
    "databaseModeNotBuilt",
    "databaseModeUnset",
    "invalidConfig",
    "directoryNotWritable",
    "unixSocketPathTooLong",
    "redisUriMissing",
    "storageNotShared",
    "searchMisconfigured",
    "missingHandler",
    "unguardedEndpoint",
    "routeConflict",
    "invalidSignal",
    "invalidSchema",
    "duplicateRegistration",
    "circularDependency",
    "databaseUnreachable",
  ]);

  //? Refers to nothing outside itself: a replica runs its source, and may fail before it has loaded any module.
  static readonly read = (error: unknown): StartFailure => {
    const failed = (error ?? {}) as { code?: string; errors?: unknown[] };
    const causes = failed.code === "stageFailed" && failed.errors?.length ? failed.errors : [error];
    const codeOf = (cause: unknown) => {
      const { code, [Symbol.for("akan.error")]: isAkanError } = (cause ?? {}) as { [key: string | symbol]: unknown };
      return isAkanError === true && typeof code === "string" ? code : null;
    };
    const envFile = (globalThis as { [key: symbol]: unknown })[Symbol.for("akan.serverEnv.loading")];
    return {
      message: error instanceof Error ? error.message : String(error),
      name: error instanceof Error ? error.name : "",
      stack: [...new Set([error, ...causes])].flatMap((cause) => (cause as Error | null)?.stack ?? []).join("\n"),
      codes: causes.map(codeOf),
      ...(typeof envFile === "string" ? { envFile } : {}),
    };
  };

  /** What to tell whoever started the server; `null` for an error whose stack is worth more than its message. */
  static messageOf(failure: ToldFailure, env: NodeJS.ProcessEnv = process.env): string | null {
    const { message, name, codes, envFile } = failure;
    if (codes?.length && codes.every((code) => StartRefusal.#codes.has(code))) return message;
    if (!envFile) return null;
    const app = env.AKAN_PUBLIC_APP_NAME || "this server";
    const where = env.AKAN_PUBLIC_ENV ? ` in the ${env.AKAN_PUBLIC_ENV} environment` : "";
    //? Security: a parser quotes a piece of what it read, which no comparison with the values finds.
    const said =
      name === "SyntaxError"
        ? "a value it parses is not in the form it expects."
        : StartRefusal.#withoutValues(message, env);
    return `${envFile} threw as it was loaded, so ${app} does not start${where}: ${said}\nWhat the file reads from process.env is set in this server's environment: the deployment's, or that of the shell it is started from.`;
  }

  /** Whether the next start may do better: a database that was away may be up by then. */
  static mayPass({ codes }: ToldFailure) {
    return !!codes?.length && codes.every((code) => code === "databaseUnreachable");
  }

  static #withoutValues(text: string, env: NodeJS.ProcessEnv) {
    const names = new Map(
      Object.entries(env).flatMap(([name, value]) => {
        const held = value?.trim() ?? "";
        return held.length >= 4 && !name.startsWith("AKAN_PUBLIC_") ? [[held, name] as const] : [];
      }),
    );
    if (!names.size) return text;
    const values = [...names.keys()].sort((a, b) => b.length - a.length).map((value) => RegExp.escape(value));
    return text.replace(new RegExp(values.join("|"), "g"), (value) => `<${names.get(value)}>`);
  }
}
