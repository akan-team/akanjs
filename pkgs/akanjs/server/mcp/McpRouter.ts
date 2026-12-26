import { AkanError, type BackendEnv } from "akanjs/base";
import { Logger, MCP_FAILURE_META, type McpFailure } from "akanjs/common";
import { DictionaryLookup } from "akanjs/dictionary";
import { CacheAdaptorRole, type InjectRegistry, type LiveRegistry } from "akanjs/service";
import {
  MCP_LEGACY_VERSION,
  MCP_META_CLIENT_CAPABILITIES,
  MCP_META_PROTOCOL_VERSION,
  MCP_MODERN_VERSION,
  MCP_SUPPORTED_VERSIONS,
  MCP_UI_EXTENSION,
  McpDocument,
  type McpEra,
  McpErrorCode,
  type McpJsonRpcRequest,
  type McpJsonRpcResponse,
  type McpPrompt,
  type McpProtocolVersion,
  type McpTool,
} from "../../signal/mcp";
import type { PagePromptSource } from "../../signal/mcp/pagePrompt";
import type { MiddlewareCls } from "../../signal/middleware";
import { FetchSerializer } from "../../signal/serializer";
import type { HttpRoutes } from "../routeTypes";
import { McpApps, type McpAppShellSource } from "./McpApps";
import { McpAuth } from "./McpAuth";
import { McpAuthRequiredError, McpDispatcher } from "./McpDispatcher";
import type { McpFoundToolsStore } from "./McpFoundTools";
import { McpPages } from "./McpPages";
import { McpRateLimiter, type McpSharedCounter } from "./McpRateLimiter";
import { type McpCacheHint, type McpCall, McpReply } from "./McpReply";
import { McpSearch } from "./McpSearch";
import type { McpServerOption } from "./mcpServerOption";
import { McpShelves, type McpSurface } from "./McpShelves";
import { McpStartReport } from "./McpStartReport";
import { McpToolCalls } from "./McpToolCalls";
import { McpUiSession, type McpUiSessionStore } from "./McpUiSession";
import { McpWire } from "./McpWire";

export interface McpRouterProps extends Omit<McpServerOption, "enabled"> {
  registry: InjectRegistry;
  env: BackendEnv;
  live: LiveRegistry;
  middleware: Map<string, MiddlewareCls>;
  pagePrompts?: PagePromptSource;
  appShell?: McpAppShellSource;
}

const notAllowed = () => new Response("Method Not Allowed", { status: 405, headers: { Allow: "POST" } });
const defaultPageSize = 100;
// Explicit: `DictionaryLookup`'s own fallback is whichever language happened to register first.
const defaultLanguage = "en";
// `private`: the listing is filtered per credential, so a shared cache would hand one caller another's view.
const listCache: McpCacheHint = { ttlMs: 300_000, cacheScope: "private" };
// Capabilities do not vary by caller and change only with the binary.
const discoverCache: McpCacheHint = { ttlMs: 3_600_000, cacheScope: "public" };
//? The revision requires a hint on every read and list; this one says what leaving it out said, ask again each time.
const staleAtOnce: McpCacheHint = { ttlMs: 0, cacheScope: "private" };

// Stateless in both eras. The one session a legacy client is issued stores nothing: its id carries the UI capability
// the client declared at `initialize`, which no later legacy request repeats.
export class McpRouter {
  static readonly logger = new Logger("McpRouter");
  static readonly listingWarnBytes = 1000 * 1024;
  static readonly #legacyVersions = MCP_SUPPORTED_VERSIONS.filter((version) => version !== MCP_MODERN_VERSION);

  readonly #props: McpRouterProps;
  readonly #dispatcher: McpDispatcher;
  readonly #auth: McpAuth;
  readonly #limiter: McpRateLimiter | null;
  readonly #apps: McpApps | null;
  readonly #pages: McpPages;
  readonly #root: McpSurface;
  readonly #shelves: McpSurface[];
  readonly #search: McpSearch | null;
  readonly #reply: McpReply;
  readonly #toolCalls: McpToolCalls;
  readonly #startReport: McpStartReport;
  #document: McpDocument | null = null;

  constructor(props: McpRouterProps) {
    this.#props = props;
    // Clients validate `structuredContent` only against a declared `outputSchema`, so with none the text block stays.
    const legacyTextBlock = props.outputSchema === "none" ? undefined : props.legacyTextBlock;
    // Resolved here so a call's domain error reads in the language its tool was described in.
    this.#dispatcher = new McpDispatcher({ ...props, legacyTextBlock, language: props.language ?? defaultLanguage });
    const path = props.path ?? "/mcp";
    this.#auth = new McpAuth({ ...props.auth, path });
    this.#root = { shelf: null, path, auth: this.#auth, instructions: props.instructions, endpoints: null };
    this.#shelves = McpShelves.surfaces(props.shelves, { path, auth: props.auth, root: this.#auth });
    this.#apps =
      props.apps && props.pagePrompts
        ? new McpApps(props.appShell ?? null, { readOnly: props.readOnly, staticHtml: !!props.pagePrompts.render })
        : null;
    const cache = props.registry.adaptor.get(CacheAdaptorRole) as
      | (McpSharedCounter & McpUiSessionStore & McpFoundToolsStore)
      | undefined;
    this.#pages = new McpPages({
      source: props.pagePrompts,
      apps: this.#apps,
      sessions: new McpUiSession(cache ?? null),
      dispatcher: this.#dispatcher,
      document: () => this.#getDocument(),
      publicOrigin: async (req) => (await this.#auth.at(req)).origin,
      logger: McpRouter.logger,
      promptBudget: props.promptBudget,
      language: props.language,
      readOnly: props.readOnly,
    });
    this.#limiter = props.rateLimit === false ? null : new McpRateLimiter(props.rateLimit, cache ?? null);
    this.#search = props.search ? new McpSearch(props.search, cache ?? null) : null;
    this.#reply = new McpReply(props.version);
    this.#toolCalls = new McpToolCalls({
      auth: this.#auth,
      dispatcher: this.#dispatcher,
      pages: this.#pages,
      search: this.#search,
      reply: this.#reply,
      structuredContent: props.structuredContent,
      logger: McpRouter.logger,
    });
    this.#startReport = new McpStartReport({
      option: props,
      document: () => this.#getDocument(),
      root: this.#root,
      shelves: this.#shelves,
      search: this.#search,
      pages: this.#pages,
      limiter: this.#limiter,
      listingWarnBytes: McpRouter.listingWarnBytes,
      logger: McpRouter.logger,
    });
  }

  // claude.ai renders a view only for a server it reached through `initialize`; over `server/discover` it reads the
  // resource and never mounts it. Refusing discovery sends a modern client down that path, which only an app needs,
  // so it stays refused until the worker has listed no `.app()`.
  //? Refused under `search` too: that revision forbids a listing that changes as a side effect of another request, which
  //? is how a tool `findTools` found gets listed, and most clients let a model call only what is listed.
  get #versions(): readonly McpProtocolVersion[] {
    const listed = this.#pages.listed;
    const views = !!this.#apps?.rendersUi && (listed === null || listed.some((entry) => entry.kind === "app"));
    const modern = this.#props.modern ?? (!views && !this.#search);
    return modern ? MCP_SUPPORTED_VERSIONS : McpRouter.#legacyVersions;
  }

  createRoutes(): HttpRoutes {
    const routes: HttpRoutes = {};
    for (const surface of [this.#root, ...this.#shelves]) {
      const serve = (answer: (req: Request) => Promise<Response>) => (req: Request) =>
        surface.auth.serve(req, () => answer(req));
      Object.assign(routes, {
        [surface.path]: {
          POST: serve(async (req) => await this.#cors(req, await this.#post(req, surface))),
          OPTIONS: serve((req) => this.#preflight(req)),
          // No server stream in either era, and the one session stores nothing to end; still CORS-labelled so a browser
          // can tell 405 from a refusal.
          GET: serve((req) => this.#cors(req, notAllowed())),
          DELETE: serve((req) => this.#cors(req, notAllowed())),
        },
        ...surface.auth.createRoutes(),
      });
    }
    return routes;
  }

  // The only place a refusal is explained: it turns on resolved types and guards, which no source scan can read.
  // Called by the mounter, not `createRoutes`, so a router built for one request (tests, tooling) logs nothing.
  report() {
    this.#startReport.write();
  }

  /** For the server hosting this app, once `report` ran: guarded tools whose callers only that server can sign in. */
  get unsigned(): { path: string; tools: number } | undefined {
    return this.#startReport.unsigned;
  }

  #getDocument() {
    if (this.#document) return this.#document;
    const lookup = new DictionaryLookup(this.#props.language ?? defaultLanguage);
    this.#document = new McpDocument(FetchSerializer.serializeRegistry(this.#props.live).signal, {
      resolveDescription: (key) => lookup.text(key),
      readOnly: this.#props.readOnly,
      excludeSignals: this.#props.excludeSignals,
      excludeEndpoints: this.#props.excludeEndpoints,
      outputSchema: this.#props.outputSchema,
      apps: !!this.#apps?.rendersUi,
    });
    return this.#document;
  }

  async #post(req: Request, surface: McpSurface) {
    if (!(await this.#originAllowed(req))) return new Response("Forbidden", { status: 403 });
    // Security: the spec's only credential is `Authorization`; an ambient cookie would let a same-site page drive
    // tools/call past `CrossSiteGuard`. Deleted in place so the `BunRequest` keeps its peer address.
    req.headers.delete("cookie");
    const rejected = (await surface.auth.challengeAnonymous(req)) ?? (await surface.auth.reject(req));
    if (rejected) return rejected;
    let body: McpJsonRpcRequest;
    try {
      body = (await req.json()) as McpJsonRpcRequest;
    } catch {
      return McpWire.error(null, McpErrorCode.parse, "Invalid JSON body.", { status: 400 });
    }
    if (body === null)
      return McpWire.error(null, McpErrorCode.invalidRequest, "A JSON-RPC request is an object.", { status: 400 });
    const id = body.id ?? null;
    const method = body.method;
    if (typeof method !== "string")
      return McpWire.error(id, McpErrorCode.invalidRequest, "Missing JSON-RPC method.", { status: 400 });
    // A notification carries no id and expects no body back.
    if (method.startsWith("notifications/")) return new Response(null, { status: 202 });

    const params = (body.params ?? {}) as Record<string, unknown>;
    // Keyed on the modern version key, not on `_meta` itself: legacy `_meta` exists too (it carries `progressToken`).
    const meta = McpWire.meta(params);
    const era: McpEra = method !== "initialize" && meta && MCP_META_PROTOCOL_VERSION in meta ? "modern" : "legacy";
    const discoverable = method !== "server/discover" || this.#versions.includes(MCP_MODERN_VERSION);
    const rejection =
      era === "modern" && discoverable ? this.#validateModern(req, method, params, meta ?? {}, id) : null;
    if (rejection) return rejection;

    const started = Date.now();
    try {
      const ui = !surface.endpoints && (await this.#pages.uiCapable(era, meta, req));
      const call: McpCall = { id, method, params, era, req, ui, surface };
      const res = await this.#dispatch(call);
      const subject = typeof params.name === "string" ? params.name : typeof params.uri === "string" ? params.uri : "";
      const client = `${era}${this.#apps ? (call.ui ? ", ui" : ", text") : ""}`;
      McpRouter.logger.verbose(
        `MCP ${method}${subject ? ` ${subject}` : ""} (${client}) → ${res.status} (${Date.now() - started}ms)`,
      );
      return res;
    } catch (error) {
      if (error instanceof McpAuthRequiredError) return await surface.auth.unauthorized(req);
      McpRouter.logger.error(
        `MCP ${method} failed: ${error instanceof Error ? (error.stack ?? error.message) : error}`,
      );
      return McpWire.error(id, McpErrorCode.internal, "Internal server error.", McpWire.coded("internalError"));
    }
  }

  async #dispatch(call: McpCall) {
    const document = this.#getDocument();
    switch (call.method) {
      case "initialize":
        // Legacy only. A client that renders no views is issued no `Mcp-Session-Id`.
        return this.#reply.result(
          call,
          {
            protocolVersion: this.#negotiate(call.params.protocolVersion),
            capabilities: this.#capabilities(document, call),
            serverInfo: this.#reply.serverInfo(),
            ...(call.surface.instructions ? { instructions: call.surface.instructions } : {}),
          },
          undefined,
          call.surface.endpoints ? undefined : await this.#pages.uiSession(call.params.capabilities),
        );
      case "ping":
        // Both eras keep it, and a client that uses it as a liveness check reads a `-32601` as a dead connection.
        return this.#reply.result(call, {});
      case "server/discover":
        //? At 200, as a legacy-only server answers it: that is the reply claude.ai was seen to fall back from.
        if (!this.#versions.includes(MCP_MODERN_VERSION))
          return McpWire.error(call.id, McpErrorCode.methodNotFound, this.#methodNotFound(call.method));
        return this.#reply.result(
          call,
          {
            supportedVersions: this.#versions,
            capabilities: this.#capabilities(document, call),
            ...(call.surface.instructions ? { instructions: call.surface.instructions } : {}),
          },
          discoverCache,
        );
      case "tools/list":
        return await this.#list(call, "tools", () => this.#toolsOf(call, document));
      case "resources/list":
        return await this.#list(call, "resources", async () =>
          call.surface.endpoints ? [] : [...document.resources, ...(await this.#pages.resources(call.ui, call.req))],
        );
      case "resources/templates/list":
        return await this.#list(call, "resourceTemplates", () =>
          call.surface.endpoints ? [] : document.resourceTemplates,
        );
      case "prompts/list":
        return await this.#list(call, "prompts", () => (call.surface.endpoints ? [] : this.#pages.prompts(call.req)));
      case "tools/call": {
        const slot = await this.#acquire(call);
        return "refused" in slot ? slot.refused : await this.#toolCalls.answer(call, document, slot.release);
      }
      case "prompts/get":
        return await this.#limited(call, () => this.#promptsGet(call, document));
      case "resources/read":
        return await this.#limited(call, () => this.#resourcesRead(call, document));
      default:
        // Legacy clients read a 404 as "session gone" and would re-handshake in a loop, so they get the error at 200.
        return McpWire.error(call.id, McpErrorCode.methodNotFound, this.#methodNotFound(call.method), {
          status: call.era === "modern" ? 404 : 200,
        });
    }
  }

  // Filter first, then page: an offset has to address the list the caller can actually see.
  //? Rate-limited like a call, as a listing runs the account and route guards; `listFor` (in-process) is not.
  async #list<T extends { name: string }>(call: McpCall, key: string, itemsOf: () => Promise<T[]> | T[]) {
    const list = async () => {
      const visible = await this.#dispatcher.filterForAccount(await itemsOf(), call.req);
      const page = McpWire.page(visible, call.params.cursor, this.#props.pageSize ?? defaultPageSize);
      if (!page) return McpWire.error(call.id, McpErrorCode.invalidParams, "Invalid cursor.");
      const result = { [key]: page.items, ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) };
      return this.#reply.result(call, result, listCache);
    };
    return call.inProcess ? await list() : await this.#limited(call, list);
  }

  async #toolsOf(call: McpCall, document: McpDocument): Promise<McpTool[]> {
    const endpoints = call.surface.endpoints;
    if (endpoints) return document.tools.filter((tool) => endpoints.has(tool.name));
    const pages = await this.#pages.tools(call.ui, document, call.req);
    if (!this.#search) return [...document.tools, ...pages];
    return await this.#search.listing(
      document,
      McpToolCalls.growsListing(call) ? this.#auth.callerKey(call.req) : null,
      pages,
    );
  }

  /** The catalogue as built, before any caller filter: refusals, undescribed entries, `findTool`. */
  get document(): McpDocument {
    return this.#getDocument();
  }

  /**
   * Every page `tools/list` and `prompts/list` answer `req`'s caller, dispatched in-process past the transport's gate
   * (origin, token audience, protocol headers); the account still resolves from `req` through the middleware chain.
   * `ui` lists as for a client that renders MCP Apps views, which only a server drawing them tells apart.
   */
  async listFor(
    req: Request,
    { ui = false }: { ui?: boolean } = {},
  ): Promise<{ tools: McpTool[]; prompts: McpPrompt[] }> {
    const rendersUi = ui && !!this.#apps?.rendersUi;
    return {
      tools: (await this.#listAll("tools/list", "tools", req, rendersUi)) as McpTool[],
      prompts: (await this.#listAll("prompts/list", "prompts", req, rendersUi)) as McpPrompt[],
    };
  }

  async #listAll(method: string, key: string, req: Request, ui: boolean) {
    const items: unknown[] = [];
    let cursor: string | undefined;
    do {
      const call: McpCall = {
        id: 0,
        method,
        params: cursor ? { cursor } : {},
        era: "legacy",
        req,
        ui,
        surface: this.#root,
        inProcess: true,
      };
      const body = (await (await this.#dispatch(call)).json()) as McpJsonRpcResponse;
      const result = body.result as Record<string, unknown> | undefined;
      if (!result) throw new AkanError("listFailed", `MCP ${method} failed: ${body.error?.message ?? "no result"}`);
      items.push(...((result[key] as unknown[] | undefined) ?? []));
      cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
    } while (cursor);
    return items;
  }

  // Counted before the tool lookup, so a loop over an unknown name is throttled too.
  async #limited(call: McpCall, run: () => Promise<Response>): Promise<Response> {
    const slot = await this.#acquire(call);
    if ("refused" in slot) return slot.refused;
    try {
      return await run();
    } finally {
      slot.release();
    }
  }

  async #acquire(call: McpCall): Promise<{ refused: Response } | { release: () => void }> {
    if (!this.#limiter) return { release: () => {} };
    const verdict = await this.#limiter.acquire(this.#auth.callerKey(call.req), Date.now(), call.req.signal);
    if (verdict.ok) return { release: verdict.release };
    const seconds = Math.max(1, Math.ceil(verdict.retryAfterMs / 1000));
    const { calls, windowMs, concurrent, running } = this.#limiter;
    const message = {
      calls: `Rate limit exceeded: ${calls} calls per ${Math.round(windowMs / 1000)}s. Retry in ${seconds}s.`,
      concurrent: `Too many calls in flight: at most ${concurrent} at once. Retry in ${seconds}s.`,
      running: `Too many calls still running after their client hung up: at most ${running} in all. Retry in ${seconds}s.`,
    }[verdict.reason];
    return {
      refused: McpWire.error(call.id, McpErrorCode.rateLimited, message, {
        ...McpWire.coded(AkanError.codeOfStatus(429)),
        status: 429,
        headers: { "retry-after": String(seconds) },
      }),
    };
  }

  // Unfiltered on purpose: per-credential capabilities would contradict themselves across a cached handshake.
  #capabilities(document: McpDocument, call: McpCall) {
    if (call.surface.endpoints) return { tools: {} };
    const ui = !!this.#apps?.rendersUi;
    return {
      ...(document.tools.length || this.#apps || this.#search
        ? { tools: this.#search && McpToolCalls.growsListing(call) ? { listChanged: true } : {} }
        : {}),
      ...(document.resources.length || document.resourceTemplates.length || ui ? { resources: {} } : {}),
      ...(this.#props.pagePrompts ? { prompts: {} } : {}),
      //? A modern-era host treats an extension as negotiated only when both sides declare it, and renders nothing otherwise.
      ...(ui ? { extensions: { [MCP_UI_EXTENSION]: {} } } : {}),
    };
  }

  async #promptsGet(call: McpCall, document: McpDocument) {
    const name = call.params.name;
    if (typeof name !== "string")
      return McpWire.error(call.id, McpErrorCode.invalidParams, "Missing prompt name.", McpWire.invalid);
    const unknown = McpWire.coded("unknownPrompt");
    const entry = call.surface.endpoints ? null : await this.#pages.prompt(name);
    if (!entry) return McpWire.error(call.id, McpErrorCode.invalidParams, `Unknown prompt: ${name}.`, unknown);
    const page = await this.#pages.run(call, document, entry, McpWire.arguments(call.params));
    if ("badArguments" in page) return McpWire.badArgumentsError(call.id);
    if ("refusal" in page)
      return McpWire.error(call.id, McpErrorCode.invalidParams, page.refusal, McpWire.coded(page.failure.code));
    return this.#reply.result(call, { description: entry.description, messages: page.messages });
  }

  async #resourcesRead(call: McpCall, document: McpDocument) {
    const uri = call.params.uri;
    if (typeof uri !== "string")
      return McpWire.error(call.id, McpErrorCode.invalidParams, "Missing resource uri.", McpWire.invalid);
    const unknown = McpWire.coded("unknownResource");
    if (this.#apps && !call.surface.endpoints && uri.startsWith(McpApps.scheme)) {
      const contents = await this.#apps.read(uri, (await this.#auth.at(call.req)).origin);
      if (!contents) return McpWire.error(call.id, McpErrorCode.invalidParams, `Unknown resource: ${uri}.`, unknown);
      return this.#reply.result(call, { contents: [contents] }, staleAtOnce);
    }
    const resolved = call.surface.endpoints ? null : document.resolveResource(uri);
    if (!resolved) return McpWire.error(call.id, McpErrorCode.invalidParams, `Unknown resource: ${uri}.`, unknown);
    const result = await this.#dispatcher.call(resolved.exposed, resolved.args, call.req, { structured: true });
    const [first] = result.content;
    const firstText = first?.type === "text" ? first.text : undefined;
    // An explicit error: a client reads an empty `contents` array as "this exists and is empty".
    if (result.isError) {
      const failure = result._meta?.[MCP_FAILURE_META] as McpFailure | undefined;
      const code = failure?.code ?? AkanError.codeOfStatus(500);
      return McpWire.error(call.id, McpErrorCode.invalidParams, firstText ?? "Read failed.", McpWire.coded(code));
    }
    // `ReadResourceResult` has no `structuredContent`, so the text is the resource's only channel.
    const text =
      result.structuredContent === undefined ? (firstText ?? "null") : JSON.stringify(result.structuredContent);
    return this.#reply.result(call, { contents: [{ uri, mimeType: "application/json", text }] }, staleAtOnce);
  }

  // MCP clients normally send no `Origin`. Matching our own host stops other sites but not DNS rebinding (another
  // site's name resolves here, so Origin and host agree), so the host also has to be one this app answers to.
  async #originAllowed(req: Request) {
    const origin = req.headers.get("origin");
    if (!origin) return true;
    if ((this.#props.allowedOrigins ?? []).includes(origin)) return true;
    try {
      // The public host: behind a proxy `req.url` names the internal child; a configured resource pins it.
      const site = await this.#auth.at(req);
      return new URL(origin).host === new URL(site.origin).host && site.answers;
    } catch {
      return false;
    }
  }

  // JSON bodies and `mcp-*` mirror headers force a preflight. Requested headers are echoed, not fixed: the origin
  // is the decision, and a fixed list only breaks clients that send one more header.
  async #preflight(req: Request) {
    if (!req.headers.get("origin") || !(await this.#originAllowed(req)))
      return new Response("Forbidden", { status: 403 });
    return await this.#cors(
      req,
      new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-methods": "POST, GET, DELETE, OPTIONS",
          "access-control-allow-headers":
            req.headers.get("access-control-request-headers") ?? "authorization, content-type",
          "access-control-max-age": "600",
        },
      }),
    );
  }

  // Never `access-control-allow-credentials`: ambient cookies would let a permitted origin ride a signed-in session.
  async #cors(req: Request, res: Response) {
    const origin = req.headers.get("origin");
    if (!origin || !(await this.#originAllowed(req))) return res;
    res.headers.set("access-control-allow-origin", origin);
    res.headers.set("vary", "origin");
    if (res.headers.has("mcp-session-id")) res.headers.set("access-control-expose-headers", "mcp-session-id");
    return res;
  }

  // An unknown proposal newer than ours gets our newest, an older one our oldest: the spec's "latest supported" would
  // strand old clients. Revision names are ISO dates, so they order as strings.
  #negotiate(requested: unknown) {
    if (typeof requested !== "string") return MCP_LEGACY_VERSION;
    if (this.#versions.includes(requested as McpProtocolVersion)) return requested;
    const [newest] = this.#versions;
    return requested > newest ? newest : this.#versions[this.#versions.length - 1];
  }

  #methodNotFound(method: string) {
    return `Method not found: ${method}. This server speaks MCP ${this.#versions.join(", ")}.`;
  }

  // Security: a header/body mismatch is rejected, not resolved for the body — a gateway in front judged the header.
  #validateModern(
    req: Request,
    method: string,
    params: Record<string, unknown>,
    meta: Record<string, unknown>,
    id: string | number | null,
  ) {
    const version = meta[MCP_META_PROTOCOL_VERSION];
    if (typeof version !== "string" || !(MCP_META_CLIENT_CAPABILITIES in meta))
      return McpWire.error(id, McpErrorCode.invalidParams, "Missing required `_meta` fields.", { status: 400 });
    if (!this.#versions.includes(version as McpProtocolVersion))
      return McpWire.error(id, McpErrorCode.unsupportedProtocolVersion, "Unsupported protocol version.", {
        status: 400,
        data: { requested: version, supported: this.#versions },
      });
    const named = params.name ?? params.uri;
    const mismatch =
      McpWire.headerMismatch(req, "mcp-protocol-version", version) ??
      McpWire.headerMismatch(req, "mcp-method", method) ??
      (typeof named === "string" ? McpWire.headerMismatch(req, "mcp-name", named) : undefined);
    return mismatch ? McpWire.error(id, McpErrorCode.headerMismatch, mismatch, { status: 400 }) : null;
  }
}
