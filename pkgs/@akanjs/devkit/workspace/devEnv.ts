import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { resolveRepoName } from "./repoIdentity";
import type { BaseDevEnv } from "./types";

//? As Bun's .env loader reads it (1.4.4), which fills process.env too: `#` ends an unquoted value mid-word, `\$` is `$`.
const parseEnvValue = (value: string) => {
  const [, quote, inner] = value.match(/^(["'`])((?:\\.|(?!\1)[^\\])*)\1/) ?? [];
  const text = !quote
    ? value.replace(/#.*/, "").trim()
    : quote !== '"'
      ? inner
      : inner.replace(/\\(.)/g, (pair, char: string) => (char === "n" ? "\n" : char === "r" ? "\r" : pair));
  return text.replaceAll("\\$", "$");
};

export const parseEnvFile = (envPath: string): Record<string, string> => {
  const env: Record<string, string> = {};
  const content = (() => {
    try {
      return readFileSync(envPath, "utf8");
    } catch {
      return "";
    }
  })();
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const normalized = trimmed.startsWith("export ") ? trimmed.slice("export ".length).trim() : trimmed;
    const separatorIndex = normalized.indexOf("=");
    if (separatorIndex <= 0) continue;
    const key = normalized.slice(0, separatorIndex).trim();
    env[key] = parseEnvValue(normalized.slice(separatorIndex + 1).trim());
  }
  return env;
};

export class DevEnv {
  /** The public env a native build was told to reproduce (`--public-env`): it outranks the shell, which outranks `.env`. */
  static publicEnvPin: Record<string, string> | null = null;
  static readonly localServeDomain = "localhost";
  static read(envPath?: string) {
    // Bun auto-loads .env, so we use process.env directly
    const sourceEnv = {
      ...(envPath ? parseEnvFile(envPath) : {}),
      //? An empty export reads as unset, unlike in dotenv, so it can't blank a key the .env sets.
      ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => value)),
      ...DevEnv.publicEnvPin,
    };

    const appName = sourceEnv.AKAN_PUBLIC_APP_NAME;
    const workspaceRoot = sourceEnv.AKAN_WORKSPACE_ROOT;
    const workspaceId = sourceEnv.AKAN_WORKSPACE_ID;

    const repoName =
      sourceEnv.AKAN_PUBLIC_REPO_NAME ||
      resolveRepoName(envPath ? path.dirname(envPath) : (workspaceRoot ?? process.cwd()));
    const serveDomain = sourceEnv.AKAN_PUBLIC_SERVE_DOMAIN || DevEnv.localServeDomain;
    const defaulted = (["AKAN_PUBLIC_REPO_NAME", "AKAN_PUBLIC_SERVE_DOMAIN"] as const).filter((key) => !sourceEnv[key]);

    const portOffset = parseInt(sourceEnv.PORT_OFFSET ?? "0");

    const env = (sourceEnv.AKAN_PUBLIC_ENV ?? "debug") as
      | "testing"
      | "debug"
      | "develop"
      | "main"
      | "local"
      | undefined;
    if (!env) throw new Error("AKAN_PUBLIC_ENV is not set");
    return {
      ...(appName ? { appName } : {}),
      workspaceRoot,
      repoName,
      serveDomain,
      env,
      portOffset,
      workspaceId,
      defaulted,
    };
  }
  //? A clone has no `.env` (gitignored for its secrets): it runs local, as a new workspace and env.server.ts do, not debug.
  static defaultCloneToLocal(workspaceRoot: string) {
    if (!existsSync(path.join(workspaceRoot, ".env"))) process.env.AKAN_PUBLIC_ENV ??= "local";
  }
  //? A build or tunnel for a real environment carries these into an image, a bundle or a host name it dials.
  static assertDeployable(baseDevEnv: BaseDevEnv, environment: string, purpose: string) {
    const defaulted = environment === "local" ? [] : (baseDevEnv.defaulted ?? []);
    if (!defaulted.length) return;
    const values = { AKAN_PUBLIC_REPO_NAME: baseDevEnv.repoName, AKAN_PUBLIC_SERVE_DOMAIN: baseDevEnv.serveDomain };
    const standIns = defaulted.map((key) => `${key} (would be "${values[key]}")`).join(" and ");
    throw new Error(
      `${purpose} for the "${environment}" environment needs ${standIns} set, not a local default. ` +
        `Set ${defaulted.length > 1 ? "them" : "it"} in the workspace .env or the shell, or use AKAN_PUBLIC_ENV=local.`,
    );
  }
}
