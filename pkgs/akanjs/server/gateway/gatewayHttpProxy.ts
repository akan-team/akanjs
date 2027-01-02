import path from "node:path";
import { Backoff, type Logger, TrustedProxy } from "akanjs/common";
import { enclosedCallContract } from "../../common/enclosedCall";
import { CallerHops } from "../../signal/callerHops";
import { OwnCall } from "../../signal/ownCall";
import { RequestTrace } from "../../signal/requestTrace";
import { isTraceEnabled } from "../../signal/trace";
import { adoptProxyTrace, AKAN_CHILD_HOST, makeAkanChildProxyHeaders, type ProxyClientPeer } from "../akanAppHeaders";
import { type AssetHeaderOptions, assetHeaders, builtFileCacheControl, missingAssetResponse } from "../assetHeaders";
import { compressResponse, compressStreamResponse, encodedFileResponse } from "../contentEncoding";
import { ArrivingBody } from "../routing/arrivingBody";
import { followedBody } from "../routing/followedBody";
import { ServerLimits } from "../routing/serverLimits";
import { resolveStaticPath } from "../staticPath";
import { AnswerPlace } from "./answerPlace";
import type { ChildSupervisor } from "./childSupervisor";
import { GatewayAnswers } from "./gatewayAnswers";
import type { ChildState, GatewayChildren } from "./gatewayChildren";
import type { GatewayConfig } from "./gatewayConfig";
import type { GatewayStatus } from "./gatewayStatus";
import type { GatewayWsData } from "./gatewayWebSocketRelay";
import type { OpenRequestCaller, OpenRequests } from "./openRequests";
import { OwedPages } from "./owedPages";

interface GatewayHttpProxyParts {
  config: GatewayConfig;
  children: GatewayChildren;
  supervisor: ChildSupervisor;
  status: GatewayStatus;
  limits: ServerLimits;
  open: OpenRequests;
  answers: GatewayAnswers;
  logger: Logger;
}

interface ProxiedCall {
  body: ArrivingBody | null;
  peer: ProxyClientPeer | undefined;
  trace: RequestTrace;
}

interface AdmittedCall {
  trace: RequestTrace;
  caller: OpenRequestCaller;
  release: () => void;
}

export class GatewayHttpProxy {
  static readonly #immutableArtifacts = [
    { prefix: "/_akan/client/", root: "client", strip: "/_akan/client/".length, type: "application/javascript" },
    { prefix: "/_akan/styles/", root: "styles", strip: "/_akan/styles/".length, type: "text/css; charset=utf-8" },
    { prefix: "/_akan/fonts/", root: "fonts", strip: "/_akan/fonts/".length, type: "font/woff2", anyOrigin: true },
    { prefix: "/_akan/dict/", root: "dict", strip: "/_akan/dict/".length, type: "text/javascript; charset=utf-8" },
  ] as const;
  static readonly immutableRoutes = /* @__PURE__ */ GatewayHttpProxy.#immutableArtifacts.map(
    ({ prefix }) => `${prefix}*`,
  );
  //? ENOENT once `server.stop()` unlinked the file, ENOTSOCK for a stray file: no waiting brings either socket back.
  static readonly #socketGoneCodes = new Set(["ENOENT", "ENOTSOCK"]);
  //? A listener that is gone, or one whose queue is full while its process computes: macOS answers both ECONNREFUSED,
  //? and on Linux connect(2) says EAGAIN for the queue. Bun before 1.4.3 calls any of them FailedToOpenSocket.
  static readonly #dialRefusedCodes = new Set(["ECONNREFUSED", "EAGAIN", "EWOULDBLOCK", "FailedToOpenSocket"]);
  static readonly #redial = { min: 20, max: 320 };
  static readonly #handedOverBytes = 64 * 1024;

  readonly #config: GatewayConfig;
  readonly #children: GatewayChildren;
  readonly #supervisor: ChildSupervisor;
  readonly #status: GatewayStatus;
  readonly #limits: ServerLimits;
  readonly #open: OpenRequests;
  readonly #answers: GatewayAnswers;
  readonly #logger: Logger;
  readonly #owedPages: OwedPages | null;

  constructor({ config, children, supervisor, status, limits, open, answers, logger }: GatewayHttpProxyParts) {
    this.#config = config;
    this.#children = children;
    this.#supervisor = supervisor;
    this.#status = status;
    this.#limits = limits;
    this.#open = open;
    this.#answers = answers;
    this.#logger = logger;
    this.#owedPages = config.devHosted ? new OwedPages() : null;
  }

  async letGoOfPages() {
    await this.#owedPages?.letGo();
  }

  async serveImmutableArtifact(req: Request, url: URL): Promise<Response | null> {
    if (!this.#config.web.ssr && !this.#config.web.csr) return null;
    const artifact = GatewayHttpProxy.#immutableArtifacts.find(({ prefix }) => url.pathname.startsWith(prefix));
    if (!artifact) return null;
    const filePath = resolveStaticPath(
      path.join(this.#config.artifactDir, artifact.root),
      url.pathname.slice(artifact.strip),
    );
    if (!filePath) return missingAssetResponse();
    const file = Bun.file(filePath);
    //? It may be a file of another version of the app, which a replica finds in the cache.
    if (!(await file.exists())) return null;
    const contentType = file.type || artifact.type;
    return this.#fileResponse(req, filePath, {
      contentType,
      cacheControl: builtFileCacheControl(url.pathname),
      anyOrigin: "anyOrigin" in artifact || contentType.startsWith("font/"),
    });
  }

  /** `body` is what `ServerLimits.holdOpen` watches; without it the body is waited for as long as the caller likes. */
  async proxyHttp(req: Request, server: Bun.Server<GatewayWsData>, body = ArrivingBody.of(req)): Promise<Response> {
    const peer = server.requestIP(req) ?? undefined;
    const trace = adoptProxyTrace(req, peer);
    return await RequestTrace.serve(trace, GatewayHttpProxy.#calledBy(req), null, () =>
      this.#admitted(req, { body, peer, trace }),
    );
  }

  async #admitted(req: Request, call: ProxiedCall): Promise<Response> {
    const { body, peer, trace } = call;
    try {
      //? A small body is in before the request takes a place, so a caller who never sends one holds none.
      await body?.content();
    } catch {
      return this.#answers.callerLeft();
    }
    const caller = {
      client: TrustedProxy.clientAddress(req.headers, peer?.address),
      peer: peer?.address,
      traceId: trace.traceId,
      madeFor: OwnCall.madeFor(req.headers, this.#config.ownCallKey),
    };
    const admission = await this.#open.enter(caller, this.#config.upstreamWaitMs);
    if (typeof admission === "string")
      return this.#answers.busy(req, admission === "address" ? "address_limit" : "limit");
    try {
      const response = this.#answers.orFailedBuild(req, await this.#answerTo(req, call));
      return this.#untilSent(req, response, { trace, caller, release: admission });
    } catch (error) {
      admission();
      this.#logger.error(`${GatewayHttpProxy.#nameOf(req)} was not relayed: ${GatewayHttpProxy.#messageOf(error)}`);
      return this.#answers.relayFailed(req);
    }
  }

  #answerTo(req: Request, call: ProxiedCall): Promise<Response> {
    const answer = this.#relay(req, call);
    if (!this.#owedPages || !GatewayAnswers.isForPage(req)) return answer;
    return this.#owedPages.answerOr(answer, () => this.#answers.replicaLost(req));
  }

  async #relay(req: Request, call: ProxiedCall): Promise<Response> {
    const deadline = performance.now() + this.#config.upstreamWaitMs;
    let child = await this.#pickReadyFederationChild(req, deadline);
    let isAskedAgain = false;
    for (let dials = 1; ;) {
      if (req.signal.aborted) return this.#answers.callerLeft();
      if (child?.upstream?.type !== "unix") return this.#answers.noReplica(req, this.#supervisor);
      // Read once: a concurrent request's failure can clear `child.upstream` while this one awaits the child.
      const { socketPath } = child.upstream;
      try {
        return await this.#askChild(req, call, child, socketPath);
      } catch (error) {
        if (ServerLimits.isPayloadTooLarge(error)) return this.#answers.tooLarge();
        const refusal = GatewayHttpProxy.#dialRefusalOf(error);
        if (refusal) {
          this.#supervisor.dialRefused(child, child.proc, { socketPath, isGone: refusal === "gone" });
          //? Nothing was sent, so any method may go to another replica, unless part of its body was read by then.
          if (call.body?.isSpent) return this.#answers.noReplica(req, this.#supervisor);
          const other = dials === 1 ? this.#children.pickRenderingChild(child) : null;
          if (!other) {
            await Bun.sleep(Backoff.delay(dials, GatewayHttpProxy.#redial));
            if (performance.now() >= deadline) return this.#answers.noReplica(req, this.#supervisor);
          }
          child = other ?? (await this.#pickReadyFederationChild(req, deadline));
          dials += 1;
          continue;
        }
        if (req.signal.aborted || this.#owedPages?.areLetGo) return this.#answers.callerLeft();
        if (!GatewayHttpProxy.#isUpstreamMidFlightClose(error)) throw error;
        this.#logger.warn(
          `Child ${child.idx}/${child.role} closed the connection mid-request (${GatewayHttpProxy.#nameOf(req)})`,
        );
        //? A read may be asked again, but once: a request that ends its replica would end every other one in turn.
        const mayAsk = !isAskedAgain && GatewayHttpProxy.#isRead(req) && !call.body?.isSpent;
        const other = mayAsk ? this.#children.pickRenderingChild(child) : null;
        if (!other) return this.#answers.replicaLost(req);
        isAskedAgain = true;
        child = other;
      }
    }
  }

  static #isRead(req: Request): boolean {
    const { method } = GatewayHttpProxy.#calledBy(req);
    return method === "GET" || method === "HEAD";
  }

  static #calledBy({ method, url, headers }: Request): Pick<Request, "method" | "url"> {
    const isEnclosed = method === "POST" && enclosedCallContract.isType(headers.get("content-type"));
    const called = isEnclosed ? enclosedCallContract.calledAt(new URL(url).pathname) : null;
    return { method: called?.method ?? method, url };
  }

  static #nameOf(req: Request): string {
    return `${req.method} ${new URL(req.url).pathname}`;
  }

  static #messageOf(error: unknown): string {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  async #askChild(
    req: Request,
    { body, peer, trace }: ProxiedCall,
    child: ChildState,
    socketPath: string,
  ): Promise<Response> {
    const url = new URL(req.url);
    const upstreamUrl = `http://akan-child${url.pathname}${url.search}`;
    const headers = makeAkanChildProxyHeaders(req, child.idx, peer, trace);
    headers.set(CallerHops.header, CallerHops.handedOn(req.headers, peer, this.#config.ownCallKey));
    child.metrics.activeRequests = (child.metrics.activeRequests ?? 0) + 1;
    child.metrics.totalRequests = (child.metrics.totalRequests ?? 0) + 1;
    const traced = isTraceEnabled();
    const hopStart = traced ? performance.now() : 0;
    const chunkedLimit = req.headers.has("content-length") ? null : this.#limits.bodyLimitOf(req);
    const content = (await body?.content()) ?? null;
    try {
      const upstreamRes = await fetch(upstreamUrl, {
        unix: socketPath,
        method: req.method,
        headers,
        body:
          chunkedLimit !== null && content instanceof ReadableStream
            ? ServerLimits.limitBody(content, chunkedLimit)
            : content,
        signal: req.signal,
        redirect: "manual",
        decompress: false,
        //? How long a handler may take is the replica's to say; Bun gives up after five minutes without a byte.
        timeout: false,
      });
      this.#supervisor.dialAnswered(child);
      return await this.#proxyResponse(req, upstreamRes);
    } finally {
      child.metrics.activeRequests = Math.max(0, (child.metrics.activeRequests ?? 1) - 1);
      if (traced) this.#status.recordProxyHop(performance.now() - hopStart);
    }
  }

  static #dialRefusalOf(error: unknown): "gone" | "refused" | null {
    if (!error || typeof error !== "object") return null;
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof code === "string" && GatewayHttpProxy.#socketGoneCodes.has(code)) return "gone";
    if (typeof code === "string" && GatewayHttpProxy.#dialRefusedCodes.has(code)) return "refused";
    return String(message ?? "").includes("FailedToOpenSocket") ? "refused" : null;
  }

  // Child died mid-response: no restart from here, and a rethrow would be a raw 500 blamed on the in-flight URL.
  static #isUpstreamMidFlightClose(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const candidate = error as { code?: unknown; message?: unknown };
    if (candidate.code === "ECONNRESET" || candidate.code === "ConnectionClosed") return true;
    return String(candidate.message ?? "").includes("connection was closed");
  }

  // Waits rather than 503s at once: a restarting replica is back within seconds, but a browser stays on a 503 page.
  async #pickReadyFederationChild(req: Request, deadline: number): Promise<ChildState | null> {
    const ready = this.#children.pickRenderingChild();
    if (ready?.upstream) return ready;
    while (performance.now() < deadline) {
      if (this.#children.stopping || req.signal.aborted || this.#supervisor.crashLoopDetail()) return null;
      await Bun.sleep(50);
      const child = this.#children.pickRenderingChild();
      if (child?.upstream) return child;
    }
    return null;
  }

  //? An answer with a small declared body is in the hands of Bun and the kernel as it is returned; any other keeps its
  //? place until the caller has read it.
  #untilSent(req: Request, response: Response, { trace, caller, release }: AdmittedCall): Response | Promise<Response> {
    const length = response.headers.get("content-length");
    const isHandedOver = length !== null && Number(length) <= GatewayHttpProxy.#handedOverBytes;
    if (!response.body || req.method === "HEAD" || isHandedOver) {
      release();
      return response;
    }
    //? None for a replica's own call, which the page it is making waits for, for an event stream, which costs 20 KB, nor
    //? for a write: it is done by now, and its caller would send it again.
    const isFree =
      this.#open.isOwnCall(caller) || GatewayHttpProxy.#isEventStream(response) || !GatewayHttpProxy.#isRead(req);
    const place = isFree ? null : new AnswerPlace(this.#open.sending, caller);
    const refusal = place?.claim(Number(length));
    if (refusal) {
      release();
      void response.body.cancel().catch(() => undefined);
      return this.#answers.busy(req, refusal === "address" ? "address_limit" : "answer_limit");
    }
    const ended = (failure?: { error: unknown }) => {
      place?.over();
      release();
      if (!failure || req.signal.aborted) return;
      this.#answers.count("answer_cut", response.status);
      RequestTrace.run(trace, () =>
        this.#logger.warn(
          `The answer to ${GatewayHttpProxy.#nameOf(req)} was cut short: ${GatewayHttpProxy.#messageOf(failure.error)}`,
        ),
      );
    };
    const body = followedBody(response.body, ended, {
      refusal: place ? (sentBytes) => place.refusal(sentBytes) : undefined,
      isOnlyServed: length !== null,
    });
    return new Response(body, response);
  }

  static #isEventStream(response: Response): boolean {
    return response.headers.get("content-type")?.startsWith("text/event-stream") ?? false;
  }

  async #proxyResponse(req: Request, upstreamRes: Response): Promise<Response> {
    const headers = new Headers(upstreamRes.headers);
    this.#rewriteInternalLocation(headers);
    const proxied = new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers,
    });
    // A body the child left unencoded is compressed here: JSON whole, HTML and RSC as they stream.
    return GatewayHttpProxy.#isProxiedJson(headers)
      ? await compressResponse(req, proxied)
      : compressStreamResponse(req, proxied);
  }

  static #isProxiedJson(headers: Headers): boolean {
    return (headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() === "application/json";
  }

  #rewriteInternalLocation(headers: Headers) {
    const location = headers.get("location");
    if (!location) return;
    try {
      const parsed = new URL(location);
      if (parsed.hostname === AKAN_CHILD_HOST)
        headers.set("location", `${parsed.pathname}${parsed.search}${parsed.hash}`);
    } catch {
      // Relative redirects are already safe to pass through.
    }
  }

  async #fileResponse(req: Request, filePath: string, options: AssetHeaderOptions): Promise<Response> {
    return await encodedFileResponse(req, filePath, options.contentType, assetHeaders(options));
  }
}
