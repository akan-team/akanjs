import type { AkanWebConfig, AkanWebOption } from "akanjs";
import { AkanError, type BackendEnv, normalizeRoutePrefix } from "akanjs/base";
import { parseBasePaths } from "akanjs/common";
import { timerMs } from "../common/timerMs";
import type { AkanLib } from "./akanLib";
import type { AkanServerOptions } from "./akanServer";
import { GatewayConfig } from "./gateway/gatewayConfig";
import { LogForwarder } from "./logging/logForwarder";
import { isDevHosted } from "./routing/devBuild";
import { envList, envPositiveNumber, isEnvEnabled, isEnvOff } from "./serverEnv";

const exitMarginMs = 250;

export class ServerConfig {
  static requireRoutePrefix(value: string, field: string) {
    const normalized = normalizeRoutePrefix(value);
    if (!normalized)
      throw new AkanError("invalidConfig", `${field} must be a path segment such as "/api"; "${value}" is not one.`);
    return normalized;
  }

  // A prefix and a basePath that shadow each other silently lose every route on one side.
  static assertPrefixClearsBasePaths(prefix: string) {
    const basePaths = parseBasePaths(process.env.AKAN_PUBLIC_BASE_PATHS);
    const first = prefix.split("/")[1];
    const collision = basePaths.find((basePath) => basePath === first);
    if (!collision) return;
    throw new AkanError(
      "invalidConfig",
      `Route prefix "${prefix}" collides with the "${collision}" basePath; give the API its own.`,
    );
  }

  static splitLibsAndOptions(libsOrOptions: (AkanLib | AkanServerOptions)[]) {
    const last = libsOrOptions.at(-1);
    const options = ServerConfig.isServerOptions(last) ? last : undefined;
    const libs = (options ? libsOrOptions.slice(0, -1) : libsOrOptions) as AkanLib[];
    return { libs, options };
  }

  static isServerOptions(value: AkanLib | AkanServerOptions | undefined): value is AkanServerOptions {
    return Boolean(
      value &&
      !("database" in value) &&
      !("service" in value) &&
      !("scalar" in value) &&
      ("openapi" in value ||
        "mcp" in value ||
        "modules" in value ||
        "enableModules" in value ||
        "disableModules" in value ||
        "disableLibs" in value),
    );
  }

  static isEdge(env: BackendEnv) {
    return ((env as { operationMode?: string }).operationMode ?? process.env.AKAN_PUBLIC_OPERATION_MODE) === "edge";
  }

  static readonly isEnvEnabled = isEnvEnabled;

  static narrowWeb(current: AkanWebConfig, web: AkanWebOption | undefined): AkanWebConfig {
    if (web === undefined || web === true) return current;
    if (web === false) return { ssr: false, csr: false };
    return { ssr: current.ssr, csr: web.csr && current.csr };
  }

  static readonly isEnvOff = isEnvOff;

  // Code wins over the env only for a value: a spread would let `{ path: undefined }` erase what the env supplied.
  static defined<T extends object>(source: T): Partial<T> {
    return Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined)) as Partial<T>;
  }

  static readonly envList = envList;

  // Must finish inside the gateway's child-wait budget, or the layer above SIGKILLs this process.
  static defaultShutdownTimeoutMs() {
    const configured = envPositiveNumber("AKAN_SHUTDOWN_TIMEOUT_MS");
    if (configured) return timerMs(configured);
    return isDevHosted() ? 3_000 : 30_000;
  }

  //? A gateway child is SIGKILLed when the gateway's wait runs out, and the log close after the export needs its own share.
  static exportFlushBudgetMs(stoppingSince: number, capMs: number) {
    if (!process.env.AKAN_CHILD_SOCKET) return capMs;
    const elapsed = performance.now() - stoppingSince;
    const left = GatewayConfig.childShutdownWaitMs() - elapsed - LogForwarder.closeTimeoutMs - exitMarginMs;
    return Math.max(0, Math.min(capMs, left));
  }
}
