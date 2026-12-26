import { envList, envPositiveNumber, isEnvEnabled, isEnvOff } from "../serverEnv";
import type { McpAuthOption } from "./McpAuth";
import type { McpStructuredContentMode } from "./McpDispatcher";
import type { McpRateLimitOption } from "./McpRateLimiter";
import type { McpSearchOption } from "./McpSearch";
import type { McpShelfOption } from "./McpShelves";

export interface McpServerOption {
  enabled?: boolean;
  /** Drops every mutation from the catalogue whatever its guards allow; off by default, reported per endpoint. */
  readOnly?: boolean;
  /**
   * Signals (`refName`) whose every entry stays off `/mcp`, such as a mounted lib's; HTTP still serves them. Each
   * `setMcp` adds to the list rather than replacing it, so an app cannot drop a lib's exclusion by naming another.
   */
  excludeSignals?: string[];
  /** Entry names kept off `/mcp` the same way, generated ones (`createUser`, `userListInOrg`) included. */
  excludeEndpoints?: string[];
  /** Mount path, `/mcp` by default; the OAuth resource id (the `aud` a token must carry) follows it. */
  path?: string;
  /** Reported as `serverInfo.version`; `0.0.0` by default. */
  version?: string;
  /** Guidance handed to the model with the tool list; defaults to a one-liner naming the app. */
  instructions?: string;
  /** Origins let past the DNS-rebinding check beyond the server's own host (only browser-hosted clients send one). */
  allowedOrigins?: string[];
  pageSize?: number;
  /** Language of the catalogue and its error text, `en` by default; server-wide because clients cache the document. */
  language?: string;
  /** Repeat structured results as JSON in the text block, per spec; `true` by default. `AKAN_MCP_LEGACY_TEXT`. */
  legacyTextBlock?: boolean;
  /**
   * `shallow` (default) names nested models, `full` inlines the whole closure, `none` publishes no `outputSchema` and
   * keeps the text block on. `AKAN_MCP_OUTPUT_SCHEMA`.
   */
  outputSchema?: "full" | "shallow" | "none";
  auth?: McpAuthOption;
  /**
   * Per-caller budget for tools/call, resources/read and prompts/get: 120/min and 8 in flight per process by default;
   * `false` disables. A client that hangs up frees its place, and its caller may have four times as many handlers still
   * running. `AKAN_MCP_RATE_LIMIT` (`<calls>[/<seconds>]` or `off`), `AKAN_MCP_CONCURRENT`.
   */
  rateLimit?: McpRateLimitOption | false;
  /** Characters a page prompt may attach before its lists are cut; 60,000 by default. `AKAN_MCP_PROMPT_BUDGET`. */
  promptBudget?: number;
  /**
   * MCP Apps: each `.app()` is a read-only tool whose result a host speaking the extension draws with that app's own
   * view, and a `.prompt()` page a text tool; an endpoint kept off the shelf by `mcp: false` stays callable by a view.
   * `false` publishes no page tools. `true` by default. `AKAN_MCP_APPS`.
   */
  apps?: boolean;
  /**
   * Speak the modern `2026-07-28` revision (`server/discover`) beside the legacy ones. On unless the build serves views
   * and a page declares `.app()`, since claude.ai renders a view only for a server it reached through `initialize`, or
   * `search` is set, since that revision forbids a listing that grows. `AKAN_MCP_MODERN`.
   */
  modern?: boolean;
  /**
   * More listings, each at `<path>/<name>` with only the named endpoints and its own `instructions`, for a client that
   * needs a few tools; same auth, guards and rate limit, and its own OAuth resource. Merged by name across `setMcp`.
   */
  shelves?: Record<string, McpShelfOption>;
  /**
   * The root lists only `listed`, plus `findTools`, which adds the tools it finds to that caller's listing (announced
   * with `notifications/tools/list_changed`), and `readTool`, which runs any read-only tool by name. Under `modern: true`
   * a client of that revision keeps the listing it was first given.
   */
  search?: McpSearchOption;
  /** `declared` ships `structuredContent` only for a tool publishing an `outputSchema`; `always` (default) for every one. */
  structuredContent?: McpStructuredContentMode;
}

export type McpEnvOption = Omit<McpServerOption, "enabled" | "readOnly" | "auth">;

export class McpServerEnv {
  static enabled() {
    return !isEnvOff("AKAN_MCP", "AKAN_PUBLIC_MCP");
  }

  static forced() {
    return isEnvEnabled("AKAN_MCP", "AKAN_PUBLIC_MCP");
  }

  static readOnly() {
    return isEnvEnabled("AKAN_MCP_READONLY", "AKAN_PUBLIC_MCP_READONLY");
  }

  static auth(): McpAuthOption {
    const authorizationServers = envList("AKAN_MCP_AUTH_SERVERS");
    const scopes = envList("AKAN_MCP_SCOPES");
    return {
      ...(authorizationServers?.length ? { authorizationServers } : {}),
      ...(scopes?.length ? { scopes } : {}),
      ...(process.env.AKAN_MCP_RESOURCE ? { resource: process.env.AKAN_MCP_RESOURCE } : {}),
    };
  }

  static option(): McpEnvOption {
    const allowedOrigins = envList("AKAN_MCP_ALLOWED_ORIGINS");
    const pageSize = envPositiveNumber("AKAN_MCP_PAGE_SIZE", { integer: true });
    const promptBudget = envPositiveNumber("AKAN_MCP_PROMPT_BUDGET", { integer: true });
    return {
      ...McpServerEnv.#path(),
      ...(process.env.AKAN_MCP_VERSION ? { version: process.env.AKAN_MCP_VERSION } : {}),
      ...(process.env.AKAN_MCP_INSTRUCTIONS ? { instructions: process.env.AKAN_MCP_INSTRUCTIONS } : {}),
      ...(allowedOrigins?.length ? { allowedOrigins } : {}),
      ...(pageSize ? { pageSize } : {}),
      ...(promptBudget ? { promptBudget } : {}),
      ...(process.env.AKAN_MCP_LANGUAGE ? { language: process.env.AKAN_MCP_LANGUAGE } : {}),
      ...(isEnvOff("AKAN_MCP_LEGACY_TEXT") ? { legacyTextBlock: false } : {}),
      ...(isEnvOff("AKAN_MCP_APPS") ? { apps: false } : {}),
      ...McpServerEnv.#modern(),
      ...McpServerEnv.#outputSchema(),
      ...McpServerEnv.rateLimit(),
    };
  }

  static rateLimit(): { rateLimit?: McpRateLimitOption | false } {
    const raw = process.env.AKAN_MCP_RATE_LIMIT?.trim().toLowerCase();
    if (raw === "off" || isEnvOff("AKAN_MCP_RATE_LIMIT")) return { rateLimit: false };
    const option: McpRateLimitOption = {};
    if (raw) {
      const [calls, seconds] = raw.split("/").map((part) => Number(part));
      if (Number.isInteger(calls) && calls > 0) option.calls = calls;
      if (Number.isInteger(seconds) && seconds > 0) option.windowMs = seconds * 1000;
    }
    const concurrent = Number(process.env.AKAN_MCP_CONCURRENT?.trim() || Number.NaN);
    if (Number.isInteger(concurrent) && concurrent >= 0) option.concurrent = concurrent;
    return Object.keys(option).length ? { rateLimit: option } : {};
  }

  static #modern(): Pick<McpServerOption, "modern"> {
    if (isEnvEnabled("AKAN_MCP_MODERN")) return { modern: true };
    return isEnvOff("AKAN_MCP_MODERN") ? { modern: false } : {};
  }

  static #outputSchema(): Pick<McpServerOption, "outputSchema"> {
    const value = process.env.AKAN_MCP_OUTPUT_SCHEMA;
    return value === "full" || value === "shallow" || value === "none" ? { outputSchema: value } : {};
  }

  // The route key and the RFC 9728 metadata path both concatenate it, so a missing leading slash is normalized.
  static #path() {
    const path = process.env.AKAN_MCP_PATH?.trim();
    if (!path) return {};
    return { path: path.startsWith("/") ? path : `/${path}` };
  }
}
