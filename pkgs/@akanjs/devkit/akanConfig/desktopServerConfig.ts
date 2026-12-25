import { serverPolicyOfSetting } from "akanjs/native/config";
import { ServerEnvProfile } from "../transforms/serverEnvProfile";
import type { AkanNativeDesktopConfig, AkanNativeDesktopServerConfig } from "./types";

export class DesktopServerConfig {
  //? `true` or `{ omit, profile, modules }`: lists trimmed once, so two targets that agree on them stage one server.
  static resolve<T extends { server?: AkanNativeDesktopConfig["server"] }>(
    desktop: T,
    where: string,
    configPath: string,
  ): T {
    const { server } = desktop;
    if (server === undefined || typeof server === "boolean") return desktop;
    if (!DesktopServerConfig.#isPlainObject(server))
      throw new Error(`${where} in ${configPath} must be true or { omit, profile, modules }.`);
    const names = (list: unknown, key: string, what: string) => {
      if (list === undefined) return [];
      if (!Array.isArray(list) || list.some((name) => typeof name !== "string" || !name.trim()))
        throw new Error(`${where}.${key} in ${configPath} must be a list of ${what}.`);
      return [...new Set(list.map((name: string) => name.trim()))].sort();
    };
    const { profile } = server;
    if (profile !== undefined && (typeof profile !== "string" || !ServerEnvProfile.namePattern.test(profile)))
      throw new Error(
        `${where}.profile in ${configPath} names env/env.server.<env>.<profile>.ts: a lowercase-first name of letters, digits and dashes.`,
      );
    const modules = names(server.modules, "modules", "module names or @<operationMode> selectors");
    const env = DesktopServerConfig.#env(server.env, where, configPath);
    const migrate = DesktopServerConfig.#migrate(server.migrate, where, configPath);
    const { policy, problems } = serverPolicyOfSetting(server);
    const [problem] = problems;
    if (problem) throw new Error(`${where}.${problem.replace(" ", ` in ${configPath} `)}.`);
    return {
      ...desktop,
      server: {
        omit: names(server.omit, "omit", "package names"),
        ...(profile ? { profile } : {}),
        ...(modules.length ? { modules } : {}),
        ...(Object.keys(env).length ? { env } : {}),
        ...policy,
        ...(migrate ? { migrate } : {}),
      },
    };
  }
  //? The stage owns these: the operation mode, the database mode, what is served and the shutdown budget the shell's
  //? quit waits on are what make it the carried server.
  static readonly #stagedEnv = new Set([
    "AKAN_PUBLIC_OPERATION_MODE",
    "AKAN_DATABASE_MODE",
    "AKAN_DATABASE_MODES",
    "AKAN_SSR",
    "AKAN_CSR",
    "AKAN_MCP",
    "AKAN_SHUTDOWN_TIMEOUT_MS",
    "AKAN_MODULES",
    "AKAN_MIGRATE_AT_START",
  ]);
  static #migrate(migrate: unknown, where: string, configPath: string): AkanNativeDesktopServerConfig["migrate"] {
    if (migrate === undefined || typeof migrate === "boolean") return migrate;
    const { from, ...others } = DesktopServerConfig.#isPlainObject(migrate) ? migrate : {};
    if (typeof from !== "string" || !from.trim() || Object.keys(others).length)
      throw new Error(`${where}.migrate in ${configPath} must be true or { from: "<id of a migration>" }.`);
    return { from: from.trim() };
  }
  static #env(env: unknown, where: string, configPath: string): Record<string, string> {
    if (env === undefined) return {};
    if (!DesktopServerConfig.#isPlainObject(env) || Object.values(env).some((value) => typeof value !== "string"))
      throw new Error(`${where}.env in ${configPath} must be an object of strings.`);
    const staged = Object.keys(env).filter((key) => DesktopServerConfig.#stagedEnv.has(key.toUpperCase()));
    if (staged.length)
      throw new Error(
        `${where}.env in ${configPath} sets ${staged.join(", ")}, which the carried server's stage owns (modules: desktop.server.modules).`,
      );
    const secrets = ServerEnvProfile.secretPaths(env);
    if (secrets.length)
      throw new Error(
        `${where}.env in ${configPath} holds secret-named values (${secrets.join(", ")}), and the app carries its env where anyone on the computer reads it. Leave them out.`,
      );
    return env as Record<string, string>;
  }
  static #isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}
