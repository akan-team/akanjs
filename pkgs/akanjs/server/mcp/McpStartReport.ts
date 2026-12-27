import { getEnv } from "akanjs/base";
import type { Logger } from "akanjs/common";
import { HostContext } from "../../signal/hostContext";
import type { McpDocument, McpSignalCost } from "../../signal/mcp";
import type { McpPages } from "./McpPages";
import type { McpRateLimiter } from "./McpRateLimiter";
import type { McpSearch } from "./McpSearch";
import type { McpServerOption } from "./mcpServerOption";
import { McpShelves, type McpSurface } from "./McpShelves";

interface McpStartReportProps {
  option: Pick<McpServerOption, "auth" | "readOnly" | "outputSchema" | "legacyTextBlock">;
  document: () => McpDocument;
  root: McpSurface;
  shelves: McpSurface[];
  search: McpSearch | null;
  pages: McpPages;
  limiter: McpRateLimiter | null;
  listingWarnBytes: number;
  logger: Logger;
}

export class McpStartReport {
  readonly #props: McpStartReportProps;
  #unsigned: { path: string; tools: number } | undefined;

  constructor(props: McpStartReportProps) {
    this.#props = props;
  }

  get unsigned() {
    return this.#unsigned;
  }

  write() {
    const { logger } = this.#props;
    try {
      const document = this.#props.document();
      this.#catalogue(document);
      this.#options(document);
      this.#props.pages.report();
      this.#unmatched(document);
      this.#unverifiable(document);
      this.#entries(document);
    } catch (error) {
      // Must not stop the boot; nothing was cached, so the first request rebuilds the catalogue and raises it.
      logger.warn(`MCP catalogue could not be built at boot: ${error instanceof Error ? error.message : error}`);
    }
    this.#checkNames();
  }

  #catalogue({ tools, appTools, resourceTemplates, listingCost: cost }: McpDocument) {
    const { logger, option, limiter } = this.#props;
    const views = appTools.length ? ` appTools=${appTools.length}` : "";
    const counts = `tools=${tools.length}${views} resourceTemplates=${resourceTemplates.length}`;
    const readOnly = option.readOnly ? " (read-only deployment)" : "";
    logger.debug(`MCP catalogue: ${counts}${readOnly} · listing ${McpStartReport.#kb(cost.bytes)}`);
    if (cost.bySignal.length) logger.debug(`MCP catalogue cost: ${McpStartReport.#costLine(cost.bySignal)}`);
    if (limiter) logger.debug(`MCP rate limit: ${limiter.describe()}`);
    else logger.warn("MCP rate limit is off: an authenticated agent may call tools as fast as it likes.");
  }

  #options({ tools, listingCost: cost }: McpDocument) {
    const { logger, option, listingWarnBytes } = this.#props;
    if (cost.bytes > listingWarnBytes)
      logger.warn(
        `MCP listing is ${McpStartReport.#kb(cost.bytes)}, which every agent that connects pays before its first turn. Narrow it with \`mcp: false\` on an endpoint or the \`mcp\` map on \`slice()\`.`,
      );
    if (option.outputSchema === "none" && option.legacyTextBlock === false)
      logger.warn(
        '`outputSchema: "none"` keeps the text block on: a client reads `structuredContent` only against a declared schema, so `legacyTextBlock: false` would hand it nothing.',
      );
    if (!tools.length)
      logger.warn("MCP is enabled but published nothing. Every candidate was refused; see the reasons below.");
  }

  #unmatched(document: McpDocument) {
    const { logger } = this.#props;
    const { signals, endpoints } = document.unmatchedExclusions;
    if (signals.length)
      logger.warn(
        `MCP excludeSignals names ${signals.map((name) => `"${name}"`).join(", ")}, which this server does not serve, so nothing was excluded for them. Check the spelling in option.setMcp.`,
      );
    if (endpoints.length)
      logger.warn(
        `MCP excludeEndpoints names ${endpoints.map((name) => `"${name}"`).join(", ")}, which no served signal has, so nothing was excluded for them. Check the spelling in option.setMcp.`,
      );
  }

  // Security: without `auth` no client can obtain a token for a guarded tool, and a forged one reads as anonymous.
  #unverifiable(document: McpDocument) {
    const { logger, option, root } = this.#props;
    const { verify, resolve, authorizationServers } = option.auth ?? {};
    if (verify || resolve || authorizationServers?.length) return;
    const guarded = document.tools.filter(({ name }) =>
      (document.findTool(name)?.endpoint.guards ?? []).some((guard) => guard !== "Public"),
    ).length;
    if (!guarded) return;
    if (process.env[HostContext.tokenEnv]) {
      this.#unsigned = { path: root.path, tools: guarded };
      logger.verbose(
        `MCP publishes ${guarded} guarded tool(s) and issues no token for them: the server hosting this app signs their callers in.`,
      );
      return;
    }
    const line = `MCP publishes ${guarded} guarded tool(s) but no authorization server is configured: a client cannot obtain a token for them, and a bearer token's signature is not checked here. Set \`auth.verify\` and \`auth.authorizationServers\` through option.setMcp (a module that issues tokens does this), or AKAN_MCP_AUTH_SERVERS.`;
    if (getEnv().operationMode === "local") logger.verbose(line);
    else logger.warn(line);
  }

  #entries({ refusals, appOnly, undescribed }: McpDocument) {
    const { logger } = this.#props;
    for (const { key, reason } of refusals) logger.verbose(`MCP did not expose "${key}": ${reason}`);
    for (const { key, reason } of appOnly)
      logger.verbose(`MCP kept "${key}" for the views an MCP Apps host renders, and shows it to no model: ${reason}`);
    for (const { key, reason } of undescribed) logger.warn(`MCP exposed "${key}" with no description: ${reason}`);
  }

  // Outside `write`'s catch: a misspelt shelf or search name would leave a connector without the tool it was set up for.
  #checkNames() {
    const { root, shelves, search, logger } = this.#props;
    let document: McpDocument;
    try {
      document = this.#props.document();
    } catch {
      return;
    }
    for (const line of McpShelves.report(document, [root, ...shelves], search)) logger.warn(line);
  }

  static #kb(bytes: number) {
    return bytes < 1024 ? `${bytes}B` : `${Math.round(bytes / 1024)}KB`;
  }

  static #costLine(bySignal: McpSignalCost[]) {
    const shown = bySignal.slice(0, 8);
    const rest = bySignal.length - shown.length;
    const line = shown
      .map(({ refName, entries, bytes }) => `${refName} ${entries}/${McpStartReport.#kb(bytes)}`)
      .join(" · ");
    return rest > 0 ? `${line} · +${rest} more` : line;
  }
}
