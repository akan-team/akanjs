import { Any, type BackendEnv } from "akanjs/base";
import { type AppBuild, clientPortFromHeaders, normalizeIpAddress } from "akanjs/common";
import type { Adaptor, AdaptorCls, InjectRegistry, LiveRegistry } from "akanjs/service";
import { appBuildContract } from "../common/appBuild";
import { websocketRoomContract } from "../common/websocketContract";
import { CallEnd } from "../service/callEnd";
import { ByteStreamAnswer } from "./byteStreamAnswer";
import { CallerHops } from "./callerHops";
import { carriedClientIps } from "./carriedClientIps";
import { CrossSiteGuard } from "./CrossSiteGuard";
import { EndpointCache } from "./endpointCache";
import { EndpointErrorContract } from "./endpointErrorContract";
import { EndpointIdempotency } from "./endpointIdempotency";
import type { EndpointInfo, EndpointType } from "./endpointInfo";
import { EndpointRateLimit } from "./endpointRateLimit";
import { Exception, isExceptionLike } from "./exception";
import { type GuardCls, guardOf, type GuardScope } from "./guard";
import { HttpExecutionContext } from "./httpExecutionContext";
import { HttpPeer } from "./httpPeer";
import { InternalArgValues } from "./internalArgValues";
import { LiveReadCursor } from "./liveReadCursor";
import type { MiddlewareCls } from "./middleware";
import { MiddlewareChain } from "./middlewareChain";
import { ModelUpdate } from "./modelUpdate";
import { OwnFieldsAnswer } from "./ownFieldsAnswer";
import { RequestTrace, type TraceParentRef } from "./requestTrace";
import { ReturnResolver } from "./returnResolver";
import { RoomKey } from "./roomKey";
import { RoomQuery } from "./roomQuery";
import { RowAnswer } from "./rowAnswer";
import { SignalArgs } from "./signalArgs";
import { SignalContractError } from "./signalContractError";
import { SignalFailure } from "./SignalFailure";
import { getCurrentTrace, logCrash, runTraced, SignalTrace, type TraceOrigin, traceSpan } from "./trace";
import { WebSocketExecutionContext, type WebSocketRequest } from "./webSocketExecutionContext";

export type SignalTransportType = "http" | "websocket";

/** The socket a request arrived on: `null` for a unix socket (a local hop), `undefined` when no socket is known. */
export type HttpPeerResolver = (req: Request) => { address: string; port: number } | null | undefined;

export interface ClientIpOption {
  /**
   * The proxies whose recorded addresses count for this answer alone, in the words of `AKAN_TRUSTED_PROXIES`: CIDRs or
   * addresses, `private`, `none` or `*`. One that names none trusts loopback alone.
   */
  proxies: string;
}

const httpEndpointTypes = new Set<EndpointType>(["query", "mutation"]);

/** What `AppWsData` keeps of a socket's handshake. */
interface SocketHandshake {
  headers?: Headers;
  peer?: ReturnType<HttpPeerResolver>;
  hops?: CallerHops | null;
}

/** How a room a socket holds is looked at again. */
export interface RoomLook {
  /** Keeps a room whose look failed (a 5xx, such as a database that is away) rather than refused. */
  failOpen?: boolean;
  /** Builds a live room's query again whatever its arguments: a right was taken away that no token tells of. */
  rebuild?: boolean;
}

interface SignalContextOption<Ctx, Env extends BackendEnv> {
  endpointInfo: EndpointInfo;
  adaptor: Adaptor;
  registry: InjectRegistry;
  env: Env;
  live: LiveRegistry;
  middleware: Map<string, MiddlewareCls>;
  /** A caller-built context: MCP's arguments arrive as one named object, not in a URL. */
  ctx?: Ctx;
  /** Defaults to the transport. */
  origin?: TraceOrigin;
  /** Unset, the context joins the current trace or opens one that `exec()` closes. */
  trace?: SignalTrace | null;
}

export class SignalContext<
  Ctx extends HttpExecutionContext | WebSocketExecutionContext = HttpExecutionContext | WebSocketExecutionContext,
  Env extends BackendEnv = BackendEnv,
> {
  key: string;
  transport: SignalTransportType;
  ctx: Ctx;
  endpointInfo: EndpointInfo;
  adaptor: Adaptor;
  /** `mcp` for a call through the MCP endpoint. Held here, not on the trace: a null trace would let a guard fail open. */
  readonly origin: TraceOrigin;
  internalArgs: unknown[] = [];
  trace: SignalTrace | null = null;
  readonly #request: Bun.BunRequest | WebSocketRequest;
  readonly #option: SignalContextOption<Ctx, Env>;
  readonly #signalArgs = new SignalArgs(this, () => this.#spanned);
  #registry: InjectRegistry;
  #env: Env;
  #live: LiveRegistry;
  #middleware: Map<string, MiddlewareCls>;
  static #reported = new WeakSet<object>();
  constructor(key: string, reqOrWsReq: Bun.BunRequest | WebSocketRequest, option: SignalContextOption<Ctx, Env>) {
    const { endpointInfo, adaptor, registry, env, live, middleware, ctx, origin, trace } = option;
    this.key = key;
    this.#request = reqOrWsReq;
    this.#option = option;
    this.transport = httpEndpointTypes.has(endpointInfo.type) ? "http" : "websocket";
    this.origin = origin ?? this.transport;
    this.endpointInfo = endpointInfo;
    if (ctx) this.ctx = ctx;
    else if (this.transport === "http") this.ctx = new HttpExecutionContext(reqOrWsReq as Bun.BunRequest) as Ctx;
    else this.ctx = new WebSocketExecutionContext(reqOrWsReq as WebSocketRequest, key) as Ctx;
    this.adaptor = adaptor;
    this.#registry = registry;
    this.#env = env;
    this.#live = live;
    this.#middleware = middleware;
    // A trace already open (`SignalContext.run`) is its opener's to close; one started here is closed by `exec()`.
    this.trace =
      trace !== undefined
        ? trace
        : (getCurrentTrace() ?? SignalTrace.create(key, endpointInfo.type, origin ?? this.transport));
    if (this.trace && this.transport === "http")
      this.trace.applyDebugHeader((reqOrWsReq as { headers?: Headers }).headers?.get?.("x-akan-debug"));
    const app = this.trace && this.getAppBuild();
    if (app) this.trace?.setAttr("appBuild", appBuildContract.textOf(app));
  }

  getAdaptor<T extends Adaptor>(adaptorCls: AdaptorCls<T>): T {
    const instance = this.#registry.adaptor.get(adaptorCls);
    if (!instance) {
      throw new Exception.Error(`Adaptor "${adaptorCls.refName}" not found in registry`);
    }
    return instance as T;
  }
  getService<T>(refName: string): T {
    const service = this.#live.service.get(refName);
    if (!service) throw new Exception.Error(`Service "${refName}" not found in live registry`);
    return service as T;
  }
  /** Reads the request but its body and parses no argument: both wait for the account guards in `exec()`. */
  async init() {
    // Before the body is read. Only a mutation: a cross-origin caller cannot read a GET's response, and a websocket
    // frame rides a socket whose upgrade route already refused a cross-site Origin (ApiRouter).
    if (this.endpointInfo.type === "mutation" && this.transport === "http") {
      const httpCtx = this.getHttpContext();
      if (this.endpointInfo.signalOption.crossSite === true) CrossSiteGuard.leaveSession(httpCtx.req);
      else CrossSiteGuard.assertOrigin(httpCtx.req, httpCtx.url, this.key);
    }
    // Leaving a room is never refused: a client held there could not get out.
    const admitting = this.#isLeavingRoom() ? undefined : this.#admit("ip");
    if (admitting) await admitting;
    await this.#signalArgs.read();
    return this;
  }
  #admit(phase: "ip" | "account") {
    return EndpointRateLimit.admit(this, phase, () => OwnFieldsAnswer.isAskedIn(this, this.#live));
  }
  get bodyReadTime(): { ms: number; pending: Promise<void> | null } {
    return this.#signalArgs.bodyRead;
  }
  isBodyReadFailure(error: unknown): boolean {
    return this.#signalArgs.isBodyReadFailure(error);
  }
  /**
   * Parsed on first read, so a guard or middleware that reads one still gets it; a parser runs at most once per call.
   * A body argument is `undefined` until the account guards pass.
   */
  get args(): unknown[] {
    return this.#signalArgs.values;
  }
  set args(args: unknown[]) {
    this.#signalArgs.values = args;
  }
  #isLeavingRoom() {
    return this.transport === "websocket" && this.getWebSocketContext().eventType === "unsubscribe";
  }
  // Sequential, not parallel: a call refused by two guards names the same one every time and stops at the first.
  async #checkGuards(scope?: GuardScope) {
    const guards = this.endpointInfo.signalOption.guards ?? [];
    //? Fails closed: a guard list left out is refused, not open; `[Public]` is how an endpoint is opened on purpose.
    if (!guards.length && scope !== "resource")
      throw new Exception.Forbidden(`Access denied: "${this.key}" declares no guards`);
    for (const GuardCls of guards) {
      if (scope && (GuardCls.scope === "account" ? "account" : "resource") !== scope) continue;
      if (!(await guardOf(GuardCls).canPass(this)))
        throw new Exception.Forbidden(`Access denied by guard: ${GuardCls.name}`);
    }
  }
  /**
   * Re-checks the guards of a subscribed room outside a request; only global middlewares (account resolution) run. On
   * a fresh context, so a guard that memoizes per context cannot replay the verdict it gave at subscribe. `failOpen`
   * passes a guard that failed (a 5xx, such as a database that is away) rather than refused.
   */
  async authorize({ failOpen = false }: { failOpen?: boolean } = {}): Promise<boolean> {
    return (await this.standing({ failOpen })) !== "refused";
  }
  /**
   * @internal `authorize`, and `moved` where a live room's guards let the caller in, but the slice would answer them
   * another query than the one the room is routed by, or none. A live room is looked at within the slice's own
   * middlewares as well, as the subscribe was: one can change the query, or tell the arguments who is asking.
   */
  async standing({ failOpen = false, rebuild = false }: RoomLook = {}): Promise<"held" | "moved" | "refused"> {
    const fresh = new SignalContext<Ctx, Env>(this.key, this.#request, {
      ...this.#option,
      ctx: undefined,
      trace: null,
    });
    fresh.#signalArgs.adopt(this.#signalArgs);
    const { live: isLive, middlewares } = this.endpointInfo.signalOption;
    const found = { isAdmitted: false, isSameCall: false };
    const look = async () => {
      await fresh.#checkGuards();
      found.isAdmitted = true;
      if (!isLive) return;
      //? What is left for the end of the room from here on is kept with it, as after a second subscribe.
      fresh.getWebSocketContext().cleanups = this.getWebSocketContext().cleanups;
      const now = await InternalArgValues.resolve(fresh, this.endpointInfo.internalArgs);
      found.isSameCall = !rebuild && !middlewares?.length && RoomQuery.isBuiltFor(this, now);
      if (found.isSameCall) return;
      return await this.endpointInfo.execFn?.call(this.adaptor, ...fresh.#signalArgs.anew(), ...now);
    };
    try {
      const query = await fresh.#withMiddleware(look, { endpointMiddlewares: !!isLive })();
      return !isLive || found.isSameCall || RoomQuery.isRoutedBy(this, query) ? "held" : "moved";
    } catch (error) {
      if (failOpen && SignalFailure.statusOf(error) >= 500) return "held";
      return found.isAdmitted ? "moved" : "refused";
    }
  }
  /**
   * Evaluates only `scope = "account"` guards, to hide listing entries. Never an access gate: a resource guard fails
   * closed without arguments, so it is left to `#checkGuards` at call time.
   */
  async canListForAccount(): Promise<boolean> {
    const declared = this.endpointInfo.signalOption.guards ?? [];
    if (!declared.length) return false;
    const guards = declared.filter((GuardCls) => GuardCls.scope === "account");
    if (guards.length === 0) return true;
    try {
      // Without logging: a refusal is the expected answer for most of a catalogue, not an `Error …` line per listing.
      await this.#withMiddleware(
        async () => {
          for (const GuardCls of guards) {
            if (!(await this.#canListWith(GuardCls)))
              throw new Exception.Forbidden(`Access denied by guard: ${GuardCls.name}`);
          }
        },
        { endpointMiddlewares: false, skip: ["logging"] },
      )();
      return true;
    } catch {
      return false;
    }
  }
  // An account guard that throws anything but a refusal reached for arguments: a mismarked resource guard.
  async #canListWith(GuardCls: GuardCls): Promise<boolean> {
    try {
      return await guardOf(GuardCls).canPass(this);
    } catch (error) {
      if (!isExceptionLike(error)) this.#warnMismarkedGuard(GuardCls, error);
      throw error;
    }
  }
  static #mismarkedWarned = new WeakMap<GuardCls, Set<string>>();
  #warnMismarkedGuard(GuardCls: GuardCls, error: unknown) {
    const keys = SignalContext.#mismarkedWarned.get(GuardCls) ?? new Set<string>();
    if (keys.has(this.key)) return;
    keys.add(this.key);
    SignalContext.#mismarkedWarned.set(GuardCls, keys);
    this.adaptor.logger.warn(
      `Guard ${GuardCls.name} threw while listing "${this.key}" with no arguments: ${String(error)}. A guard that reads the call's arguments is \`static scope = "resource"\`; until then the entry is hidden from every listing.`,
    );
  }
  #withMiddleware(
    coreExec: (passesAnswer: boolean) => Promise<unknown>,
    { endpointMiddlewares = true, skip = [] as string[] }: { endpointMiddlewares?: boolean; skip?: string[] } = {},
  ): () => Promise<unknown> {
    const chain = MiddlewareChain.of(
      this.#middleware,
      this.getEnv(),
      endpointMiddlewares ? this.endpointInfo : null,
      skip,
    );
    return () => chain.run(this, coreExec);
  }
  /** Registered by the listening `Bun.serve`, the only thing that can answer `requestIP`; unused behind the gateway. */
  static setHttpPeerResolver(resolve: HttpPeerResolver | null) {
    HttpPeer.resolver = resolve;
  }
  async exec() {
    if (!this.trace || getCurrentTrace() === this.trace) return await this.#exec();
    return await runTraced(this.trace, async () => await this.#exec());
  }
  get #spanned() {
    return this.trace?.mode === "full" && (this.trace.aggregated || this.trace.debugSev !== null);
  }
  async #exec() {
    const handler = { hasBegun: false };
    const answer = () => this.#answer(handler);
    try {
      return await (this.transport === "http"
        ? CallEnd.within(() => this.getHttpContext().req.signal, answer)
        : answer());
    } catch (error) {
      if (handler.hasBegun && this.endpointInfo.type === "mutation") SignalFailure.notePartlyDone(error);
      throw error;
    }
  }
  async #answer(handler: { hasBegun: boolean }) {
    if (this.endpointInfo.lacksExec) throw new Exception.Error("Exec function is not set");
    const coreExec = async (passesAnswer: boolean) => {
      const admitting = this.#admit("account");
      if (admitting) await admitting;
      if (this.#spanned) await traceSpan("guards", () => this.#checkGuards("account"));
      else await this.#checkGuards("account");
      if (this.trace) {
        const account = this.get<{ id?: unknown }>("account");
        if (typeof account?.id === "string") this.trace.setAttr("userId", account.id);
      }
      if (this.#signalArgs.bodyPending) await this.#signalArgs.readBody();
      if (this.endpointInfo.type === "mutation") await ModelUpdate.rebase(this, this.#signalArgs);
      // Parsed only now: a caller the account guards refused never reaches an argument parser.
      this.#signalArgs.parseOnce();
      if (this.#spanned) await traceSpan("resourceGuards", () => this.#checkGuards("resource"));
      else await this.#checkGuards("resource");
      ModelUpdate.refuseOverwrite(this);
      const { internalArgs, defaultArgs } = this.endpointInfo;
      if (internalArgs.length > 0) this.internalArgs = await InternalArgValues.resolve(this, internalArgs);
      //? Before the handler, which can change what it is given.
      RoomQuery.keepArgs(this);
      const execArgs = [...this.args, ...this.internalArgs];
      if (defaultArgs.length > 0) execArgs.push(...(await InternalArgValues.resolve(this, defaultArgs)));
      const ownExec = OwnFieldsAnswer.execOf(this);
      const rowExec = ownExec ?? (passesAnswer && !this.#spanned ? RowAnswer.execOf(this) : null);
      const handle = async () => {
        handler.hasBegun = true;
        return await (rowExec ?? this.endpointInfo.execFn)?.call(this.adaptor, ...execArgs);
      };
      const traced = this.#spanned ? () => traceSpan("handler", handle) : handle;
      const run = ByteStreamAnswer.declares(this.endpointInfo)
        ? async () => await ByteStreamAnswer.open(this, await traced())
        : EndpointCache.declares(this.endpointInfo) && !ownExec
          ? () => EndpointCache.through(this, traced)
          : traced;
      if (!EndpointIdempotency.applies(this)) return await run();
      return await EndpointIdempotency.through(this, run, async (result) => {
        const resolved = await this.#resolve(result);
        const wire = async () => HttpExecutionContext.wireOf(resolved, this.endpointInfo);
        return this.#spanned ? await traceSpan("serialize", wire) : await wire();
      });
    };
    const next = this.#withMiddleware(coreExec);
    const result = this.#spanned ? await traceSpan("execChain", () => next()) : await next();
    // A pubsub's return is not sent; a live slice's exec returns the resolved query its room is routed by.
    if (this.endpointInfo.type === "pubsub") {
      RoomQuery.keep(this, result);
      return result;
    }
    if (result instanceof Response) return result;
    if (result instanceof RowAnswer) return LiveReadCursor.stamp(result, result.toResponse());
    if (OwnFieldsAnswer.isOf(this))
      return await OwnFieldsAnswer.respond(this, result, { registry: this.#registry, live: this.#live });
    const resolved = await this.#resolve(result);
    const respond = () => LiveReadCursor.stamp(result, this.ctx.makeResponse(resolved, this.endpointInfo));
    return this.#spanned ? await traceSpan("serialize", async () => respond()) : respond();
  }
  async #resolve(result: unknown) {
    const resolveOption = {
      signalContext: this,
      returnRef: this.endpointInfo.returns.returnRef,
      arrDepth: this.endpointInfo.returns.arrDepth,
      registry: this.#registry,
      live: this.#live,
    };
    const resolved = this.#spanned
      ? await traceSpan("resolveReturn", () => ReturnResolver.resolveReturn(result, resolveOption))
      : await ReturnResolver.resolveReturn(result, resolveOption);
    return this.#settle(resolved);
  }
  #settle(resolved: unknown) {
    this.#refuseBytesThroughAny(resolved);
    return this.#settleUndefined(resolved);
  }
  //? JSON has no bytes: `Response.json` turns an ArrayBuffer into `{}` and a typed array into an index map.
  #refuseBytesThroughAny(resolved: unknown) {
    if (this.endpointInfo.returns.returnRef !== Any) return;
    if (!(resolved instanceof ArrayBuffer) && !ArrayBuffer.isView(resolved)) return;
    throw new SignalContractError(
      "bytesThroughAny",
      `${this.endpointInfo.type} ${this.key} returns bytes through Any, which JSON cannot carry: declare Binary as its return`,
    );
  }
  //? A handler that falls off its end returns `undefined`, which Bun's `Response.json` refuses with an error naming
  //? neither the endpoint nor its return. A nullable or `Any` return answers `null`; any other broke its contract.
  #settleUndefined(resolved: unknown) {
    if (resolved !== undefined) return resolved;
    const { nullable, returnRef } = this.endpointInfo.returns;
    if (nullable || returnRef === Any) return null;
    throw new SignalContractError(
      "undefinedReturn",
      `${this.endpointInfo.type} ${this.key} returned undefined, but its return is not nullable: return a value, or declare { nullable: true } and return null`,
    );
  }
  /** Whether `run` already logged this failure, so a transport's catch does not log it a second time. */
  static wasReported(error: unknown) {
    return typeof error === "object" && error !== null && SignalContext.#reported.has(error);
  }
  /** The 5xx log is written in here, not in the transport, so it carries the call's traceId; rethrows after. */
  static async run<T>(
    endpoint: Adaptor,
    endpointInfo: EndpointInfo,
    key: string,
    origin: TraceOrigin,
    fn: () => Promise<T>,
    parent?: TraceParentRef | null,
  ): Promise<T> {
    const trace = SignalTrace.create(key, endpointInfo.type, origin, parent);
    return await runTraced(trace, async () => {
      try {
        return await fn();
      } catch (error) {
        if (isExceptionLike(error))
          EndpointErrorContract.checkThrown(endpoint, endpointInfo, key, EndpointErrorContract.wireKey(error));
        const status = SignalFailure.statusOf(error);
        if (status >= 500) {
          logCrash(trace, { name: endpoint.logger.name ?? "App", type: endpointInfo.type, key, error, status });
          if (typeof error === "object" && error !== null) SignalContext.#reported.add(error);
        }
        throw error;
      }
    });
  }
  static async try(
    endpoint: Adaptor,
    endpointInfo: EndpointInfo,
    key: string,
    fn: () => Promise<Response | undefined>,
  ): Promise<Response | undefined> {
    const request = RequestTrace.current() ?? RequestTrace.fresh();
    try {
      return await SignalContext.run(endpoint, endpointInfo, key, "http", fn, request);
    } catch (error) {
      if (endpointInfo.type === "message" || endpointInfo.type === "pubsub") throw error;
      return SignalFailure.answer(error, { path: endpointInfo.getPath(key), traceId: request.traceId });
    }
  }
  getHttpContext<Appended = unknown>() {
    if (this.transport !== "http") throw new SignalContractError("wrongTransport", "Transport is not http");
    return this.ctx as HttpExecutionContext<Appended>;
  }
  getWebSocketContext<Appended = unknown>() {
    if (this.transport !== "websocket") throw new SignalContractError("wrongTransport", "Transport is not websocket");
    return this.ctx as WebSocketExecutionContext<Appended>;
  }
  get<T = unknown>(key: string): T | null {
    if (this.transport === "http") return this.getHttpContext<{ [key: string]: T }>().req[key] ?? null;
    return this.getWebSocketContext<{ [key: string]: T }>().ws.data[key] ?? null;
  }
  /** The installed app this call names itself as; `null` for a browser. */
  getAppBuild(): AppBuild | null {
    if (this.transport === "websocket")
      return this.getWebSocketContext<{ appBuild?: AppBuild | null }>().ws.data?.appBuild ?? null;
    return appBuildContract.readAccept(this.getHttpContext().req.headers?.get?.("accept"));
  }
  /**
   * What a proxy recorded before the socket peer (behind the gateway every peer is the gateway), IPv4 unwrapped from
   * `::ffff:`; `null`, never a placeholder, when neither is known. With `proxies`, judged by that list in place of
   * `AKAN_TRUSTED_PROXIES`, and `null` also where the hops it takes to judge again are not known: refuse the call then.
   */
  getClientIp(option?: ClientIpOption): string | null {
    if (this.transport === "http") return SignalContext.clientIpOf(this.getHttpContext().req, option);
    const { ws } = this.getWebSocketContext<SocketHandshake>();
    if (option) return ws.data.hops?.addressBy(option.proxies) ?? null;
    if (!ws.data.headers) return ws.remoteAddress ? normalizeIpAddress(ws.remoteAddress) : null;
    return HttpPeer.callerBy(ws.data.headers, ws.data.peer);
  }
  /** A request a proxy rebuilt has no socket behind it, so it keeps the address and the hop trust its original had. */
  static carryClientIp(target: Request, source: Request) {
    if (target === source) return;
    carriedClientIps.set(target, {
      ip: SignalContext.clientIpOf(source),
      trustedHop: SignalContext.isTrustedHop(source),
      isCounted: carriedClientIps.get(source)?.isCounted,
    });
  }
  /** `getClientIp` for a request no context wraps, as the MCP router and the page renderer hold one. */
  static clientIpOf(req: Request, option?: ClientIpOption): string | null {
    if (option) return CallerHops.of(req)?.addressBy(option.proxies) ?? null;
    const carried = carriedClientIps.get(req);
    if (carried) return carried.ip;
    return HttpPeer.callerBy(req.headers, HttpPeer.of(req));
  }
  /** Whether `req`'s forwarded headers count: it came over a unix socket or from a trusted proxy's address. */
  static isTrustedHop(req: Request): boolean {
    const carried = carriedClientIps.get(req);
    if (carried) return carried.trustedHop;
    return HttpPeer.isTrusted(HttpPeer.of(req));
  }
  /** The caller's source port as a trusted proxy recorded it, else this socket's own. */
  getClientPort(): number | null {
    if (this.transport === "http") {
      const { req } = this.getHttpContext();
      const recorded = SignalContext.isTrustedHop(req) ? clientPortFromHeaders(req.headers) : null;
      return recorded ?? HttpPeer.of(req)?.port ?? null;
    }
    const { headers, peer } = this.getWebSocketContext<SocketHandshake>().ws.data;
    return headers && HttpPeer.isTrusted(peer) ? clientPortFromHeaders(headers) : null;
  }
  getRoomId(key: string) {
    this.#assertPubsub();
    return RoomKey.idOf(key, this.endpointInfo.args, this.args);
  }
  /**
   * The label the client built from its own arguments, which the subscribe ack echoes back as `requestRoomId`. From the
   * arguments as they arrived: a parsed one can print differently, or be one the client's version does not send.
   */
  getRequestRoomId(key: string) {
    this.#assertPubsub();
    return websocketRoomContract.idOf(key, this.getWebSocketContext().data);
  }
  /**
   * Digests the caller's internal arguments and the resolved query into the id, so subscribers of an `inSelf` slice or
   * of differing queries never share a room — only for live rooms, whose sole publisher holds this id.
   */
  getLiveRoomId(key: string, query: unknown) {
    return RoomKey.liveIdOf(this.getRoomId(key), this.internalArgs, query);
  }
  #assertPubsub() {
    if (this.transport !== "websocket") throw new SignalContractError("wrongTransport", "Transport is not websocket");
    else if (this.endpointInfo.type !== "pubsub")
      throw new SignalContractError("wrongTransport", "Endpoint is not pubsub");
  }
  getEnv() {
    return this.#env;
  }
  getArg<T = unknown>(argName: string): T | undefined {
    const index = this.endpointInfo.args.findIndex((arg) => arg.name === argName);
    if (index === -1) return undefined;
    return this.args[index] as T;
  }
}
