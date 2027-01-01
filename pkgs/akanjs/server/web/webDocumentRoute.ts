import { getEnv } from "akanjs/base";
import { CookieJar, readSessionToken } from "akanjs/common";
import { type AkanRequestStore, createRequestStore, SCRIPT_NONCE_HEADER, SessionCookie } from "akanjs/fetch";
import { signOutsKeyOf } from "../../client/storageKeys";
import { signedInPeople } from "../../common/signedInPeople";
import { CallerHops } from "../../signal/callerHops";
import { HttpPeer } from "../../signal/httpPeer";
import { SignalContext } from "../../signal/signalContext";
import type { MergedManifest, ModulePreloadPlan } from "../artifact";
import { encodedBodyResponse } from "../contentEncoding";
import { PageCall } from "../metrics/requestMetrics";
import { ProxiedAnswer } from "../proxy/proxiedAnswer";
import { MAX_RESPONSE_SCRIPT_HASHES, ScriptPolicy, type ScriptPolicySources } from "../scriptPolicy";
import { SessionRefresh } from "../sessionRefresh";
import { isKeptFromSharedCaches } from "../shared/isKeptFromSharedCaches";
import { type SsrBootstrapData, SsrInlineScripts } from "../shared/ssrInlineScripts";
import { UnreadyAnswer } from "../shared/unready";
import { isCrawlerUserAgent } from "./crawler";
import type { HtmlResultCache } from "./htmlResultCache";
import { PageFailure } from "./pageFailure";
import { PageRedraw } from "./pageRedraw";
import { type RscRedirectStatus, type RscRenderResult, RscWorker } from "./rscWorkerHost";
import { SsrFromRscRenderer } from "./ssrFromRscRenderer";
import { WebRouteContext } from "./webRouteContext";

type RscStreamResult = Extract<RscRenderResult, { type: "stream" }>;

interface WebDocumentRouteOptions {
  rsc: RscWorker;
  importMapKey: string;
  htmlCache: HtmlResultCache;
  modulePreloadPlan?: ModulePreloadPlan;
}

interface DocumentDrawing {
  req: Request;
  url: URL;
  manifest: MergedManifest;
  isCrawler: boolean;
  route: string;
}

type DrawnDocument =
  | Exclude<RscRenderResult, { type: "stream" }>
  | {
      type: "stream";
      rscResult: RscStreamResult;
      htmlStream: ReadableStream<Uint8Array>;
      hostRequestStore: AkanRequestStore;
      scripts: ScriptPolicySources;
    };

interface HtmlRenderInput {
  rscResult: RscStreamResult;
  manifest: MergedManifest;
  isCrawler: boolean;
  hostRequestStore: AkanRequestStore;
  nonce: string;
}

// A render's redirect follows the request's cookies, so no cache between here and the browser may keep it.
//? `req.url` names the host this server was dialed as, not the one a tunnel or proxy caller used, so a same-origin
//? target goes out relative. A path starting `//` stays absolute: relative, a browser would read it as a host.
function createDocumentRedirectResponse(location: string, requestUrl: URL, status: RscRedirectStatus): Response {
  const target = new URL(location, requestUrl.origin);
  const sameOrigin = target.origin === requestUrl.origin && !target.pathname.startsWith("//");
  const href = sameOrigin ? `${target.pathname}${target.search}${target.hash}` : target.href;
  return new Response(null, { status, headers: { Location: href, "Cache-Control": "no-store" } });
}

//? React reports a cancel's reason as an error of every boundary still pending; an AbortError is the one the renderer
//? does not log as a failed render.
export function cancelStreamForHeadResponse(stream: ReadableStream<Uint8Array>, message: string): void {
  void stream.cancel(new DOMException(message, "AbortError")).catch(() => {
    // Best-effort: upstream may already be closed by the time HEAD handling runs.
  });
}

export class WebDocumentRoute {
  readonly #context: WebRouteContext;
  readonly #rsc: RscWorker;
  readonly #importMapKey: string;
  readonly #htmlCache: HtmlResultCache;
  readonly #modulePreloadPlan?: ModulePreloadPlan;

  constructor(context: WebRouteContext, options: WebDocumentRouteOptions) {
    this.#context = context;
    this.#rsc = options.rsc;
    this.#importMapKey = options.importMapKey;
    this.#htmlCache = options.htmlCache;
    this.#modulePreloadPlan = options.modulePreloadPlan;
  }

  async render(req: Request, url: URL): Promise<Response> {
    const page = new PageCall();
    let answer: Response | "not-found";
    try {
      answer = await this.#render(req, url, page);
    } catch (err) {
      return page.finish(await this.#context.errorPageResponse(req, url.pathname, err, page.route));
    }
    return page.finish(answer === "not-found" ? await this.#context.notFoundPageResponse(req, url) : answer);
  }

  async #render(req: Request, url: URL, page: PageCall): Promise<Response | "not-found"> {
    const context = this.#context;
    context.stats.fullSsr += 1;
    await SessionRefresh.apply(req);
    const manifest = await context.ensureRoute(url, page);
    const isCrawler = isCrawlerUserAgent(req.headers.get("user-agent"));
    const lookup = this.#htmlCache.entryFor(req, url, isCrawler);
    const cachedHtml = lookup.entry ? this.#htmlCache.get(lookup.entry) : null;
    if (cachedHtml) {
      const cachedHeaders = this.#pageHeaders(200, req, url, { hashes: cachedHtml.scriptHashes });
      cachedHeaders.set("X-Akan-Cache", "HIT");
      return encodedBodyResponse(req, cachedHtml.body, { headers: cachedHeaders });
    }
    const htmlCacheDecision = this.#htmlCache.storeDecision(lookup);
    const htmlCacheEntry = htmlCacheDecision.entry;
    const drawing = { req, url, manifest, isCrawler, route: page.route };
    const drawn = await PageRedraw.once(req, url, context.logger, async () => await this.#draw(drawing));
    if (drawn.type === "redirect") return createDocumentRedirectResponse(drawn.location, url, drawn.status);
    if (drawn.type === "not-found") return "not-found";
    const { rscResult, htmlStream, hostRequestStore, scripts } = drawn;
    //? A not-found or redirect the page raised after the stream started is known here only if the host still held the
    //? response (a blocking or crawler render, or one raised before the shell was ready); then it is a real one.
    const lateControl = await Promise.race([rscResult.lateControl, Promise.resolve(null)]);
    if (lateControl?.type === "redirect") {
      cancelStreamForHeadResponse(htmlStream, "redirected before the response started");
      return createDocumentRedirectResponse(lateControl.location, url, lateControl.status);
    }
    const responseStatus = lateControl?.type === "not-found" ? 404 : (rscResult.status ?? 200);
    const responseHeaders = UnreadyAnswer.name(
      this.#pageHeaders(responseStatus, req, url, scripts),
      responseStatus === UnreadyAnswer.status ? rscResult.unready : null,
    );
    //? nginx holds a compressed answer back until its buffer is full or the page is whole, the shell included. Told not
    //? to, it stores none either, so a page a shared cache may keep is left to it.
    if (isKeptFromSharedCaches(responseHeaders.get("Cache-Control"))) responseHeaders.set("X-Accel-Buffering", "no");
    if (req.method === "HEAD") {
      const headers = new Headers(responseHeaders);
      if (htmlCacheEntry && responseStatus === 200) headers.set("X-Akan-Cache", "MISS");
      else if (htmlCacheDecision.reason) {
        headers.set("X-Akan-Cache", "BYPASS");
        headers.set("X-Akan-Cache-Reason", htmlCacheDecision.reason);
      }
      cancelStreamForHeadResponse(htmlStream, "HEAD response does not consume body");
      return new Response(null, { status: responseStatus, headers });
    }
    if (htmlCacheEntry && responseStatus === 200) {
      const headers = new Headers(responseHeaders);
      headers.set("X-Akan-Cache", "MISS");
      const body = this.#htmlCache.storeWhileStreaming(htmlStream, {
        entry: htmlCacheEntry,
        pathname: url.pathname,
        lateControl: rscResult.lateControl,
        cacheState: rscResult.cacheState,
        hostRequestStore,
        logger: context.logger,
        scripts,
      });
      return new Response(body, {
        status: responseStatus,
        headers,
      });
    }
    const headers = new Headers(responseHeaders);
    if (htmlCacheDecision.reason) {
      headers.set("X-Akan-Cache", "BYPASS");
      headers.set("X-Akan-Cache-Reason", htmlCacheDecision.reason);
    }
    return new Response(htmlStream, {
      status: responseStatus,
      headers,
    });
  }

  //? React writes the preload of a priority image ahead of the stylesheet, and over one connection a server sends what
  //? was asked for first, so nothing is painted until the image is in. The header is read before the document is.
  #pageHeaders(status: number, req: Request, url: URL, scripts: ScriptPolicySources): Headers {
    const headers = this.#context.htmlResponseHeaders(status, req, scripts);
    const stylesheet = this.#context.stylesheetHref(req, url.pathname);
    if (stylesheet) headers.append("Link", `<${stylesheet}>; rel=preload; as=style`);
    return headers;
  }

  async #draw({ req, url, manifest, isCrawler, route }: DocumentDrawing): Promise<DrawnDocument> {
    const nonce = ScriptPolicy.createNonce();
    const renderReq = WebDocumentRoute.#withScriptNonce(req, nonce);
    const rscResult = await this.#rsc.renderWithMeta(renderReq, {
      clientManifest: manifest.clientManifest,
      signal: req.signal,
      clientIp: SignalContext.clientIpOf(req),
    });
    if (rscResult.type !== "stream") return rscResult;
    const hostRequestStore = createRequestStore(renderReq);
    const scripts = this.#scriptSources(nonce, route, rscResult.trace?.scriptHashes);
    const htmlStream = await this.#renderHtml(req, url, { rscResult, manifest, isCrawler, hostRequestStore, nonce });
    return { type: "stream", rscResult, htmlStream, hostRequestStore, scripts };
  }

  //? The worker reads only the request's line and headers, and a page's head reads the nonce as one of them
  //? (`scriptNonce()`); set, never appended, so a header of that name off the wire is not what a page gets.
  //? A client component's fetch in this process reads who the caller is here, as a page's reads the worker's copy, so
  //? both get the address the host resolved.
  static #withScriptNonce(req: Request, nonce: string): Request {
    const headers = new Headers(RscWorker.workerHeaders(req, SignalContext.clientIpOf(req)));
    headers.set(SCRIPT_NONCE_HEADER, nonce);
    headers.set(CallerHops.header, CallerHops.sealed(CallerHops.of(req)));
    const drawn = new Request(req.url, { method: req.method, headers });
    HttpPeer.carry(drawn, req);
    return drawn;
  }

  //? Security: a cache would hand the next visitor the mark of the one the page was drawn for.
  #drawnFor(req: Request, status: number): Pick<SsrBootstrapData, "drawnFor" | "signOuts"> {
    if (!ProxiedAnswer.isPrivate(req, this.#context.htmlCacheControl(status, req))) return {};
    const jar = CookieJar.parse(req.headers.get("cookie"));
    const drawnFor = signedInPeople(readSessionToken(jar).token);
    const claims = jar.read(SessionCookie.claimsKey()).value;
    //? The page reads the claims alone: some left behind by another session would have it drawn twice at every load.
    if (!drawnFor || (claims && signedInPeople(claims) !== drawnFor)) return {};
    return { drawnFor, signOuts: Number(jar.read(signOutsKeyOf(getEnv().appName)).value) || undefined };
  }

  #scriptSources(nonce: string, route: string, declared: string[] = []): ScriptPolicySources {
    const own = SsrInlineScripts.policyHashes(this.#context.artifact.vendorMap);
    const added = declared.flatMap((hash) => ScriptPolicy.hashSource(hash) ?? []);
    const hashes = [...new Set([...own, ...added])];
    if (hashes.length > MAX_RESPONSE_SCRIPT_HASHES && ScriptPolicy.firstReport("declared", route))
      this.#context.logger.warn(
        `script policy: route ${route} names ${hashes.length} script hashes and a response names ` +
          `${MAX_RESPONSE_SCRIPT_HASHES}, so its last ${hashes.length - MAX_RESPONSE_SCRIPT_HASHES} are left out and ` +
          "the browser refuses the scripts they name",
      );
    return { nonce, hashes: hashes.slice(0, MAX_RESPONSE_SCRIPT_HASHES) };
  }

  async #renderHtml(req: Request, url: URL, input: HtmlRenderInput): Promise<ReadableStream<Uint8Array>> {
    const { rscResult, manifest, isCrawler, hostRequestStore, nonce } = input;
    const { artifact, devScripts } = this.#context;
    // First-paint data-theme: cookie is no longer a React <html> prop (RSC cache would replay it).
    const cookieTheme = WebRouteContext.cookieValue(req, "theme");
    const dictionaryUrls = this.#context.dictionaryUrlsOf(req.headers, url.pathname, rscResult.trace?.routeId);
    const devBootstrapInline = [
      devScripts ? await devScripts.ssrDevShim(Object.keys(artifact.vendorMap)) : "",
      devScripts ? devScripts.hmrClientScript() : "",
    ]
      .filter(Boolean)
      .join("\n");
    PageFailure.routed(req, rscResult.trace?.routeId);
    return await new SsrFromRscRenderer().render({
      request: req,
      requestStore: hostRequestStore,
      rscStream: rscResult.stream,
      ssrManifest: manifest.ssrManifest,
      bootstrapModules: [artifact.rscClientUrl],
      modulePreloads: dictionaryUrls.length ? dictionaryUrls : undefined,
      modulePreloadPlan: this.#modulePreloadPlan,
      bootstrapData: {
        routeState: rscResult.trace?.routeState,
        ...(rscResult.status === 404 ? { notFound: true } : {}),
        dictionaryUrl: dictionaryUrls.join(",") || undefined,
        importMapKey: this.#importMapKey,
        ...this.#drawnFor(req, rscResult.status ?? 200),
      },
      devBootstrapInline: devBootstrapInline || undefined,
      nonce,
      importmap: artifact.vendorMap,
      //? Read once the shell has rendered: the root layout's theme arrives after the stream starts.
      get theme() {
        return cookieTheme ?? rscResult.theme ?? "system";
      },
      lateControl: rscResult.lateControl,
      waitForAllReady: rscResult.trace?.ssrBlocking ?? false,
      inlineBoundaries: isCrawler,
      withoutClient: rscResult.trace?.ssrStatic ?? false,
      onCancel: (reason: unknown) => {
        rscResult.cancel(reason);
      },
    });
  }
}
