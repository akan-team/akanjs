import { AkanError, getApiPrefix } from "akanjs/base";
import { type EnclosedCallAddress, enclosedCallContract } from "../../common/enclosedCall";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { SignalFailure } from "../../signal/SignalFailure";
import { copyBunRequestFields } from "../proxy";
import { ServerLimits } from "./serverLimits";

type Answer = Response | undefined;
type Handler = (req: Request) => Answer | Promise<Answer>;

export class EnclosedCall {
  static readonly #movedStatuses = new Set([301, 302, 303, 307, 308]);

  /**
   * The routes that take, enclosed, the calls of an API's endpoints. Each method has a tree of its own, as in Bun's own
   * router, so a call reaches the endpoint that it would reach by itself.
   */
  static routesOf(prefix: string, endpoints: (readonly [path: string, route: unknown])[]): Record<string, unknown> {
    if (!CrossSiteGuard.takesEnclosedCalls()) return {};
    const base = prefix.replace(/\/$/, "");
    const routes = endpoints.flatMap(([path, route]) => {
      if (!path.startsWith(`${base}/`) || !route || typeof route !== "object" || route instanceof Response) return [];
      return enclosedCallContract.methods.flatMap((method) => {
        const handler = (route as Record<string, unknown>)[method];
        if (typeof handler !== "function") return [];
        const post: Handler = (req) => EnclosedCall.answer(req, handler as Handler);
        return [[enclosedCallContract.addressOf(base, method, path), { POST: post }] as const];
      });
    });
    if (!routes.length) return {};
    const nothing: Handler = (req) => EnclosedCall.answer(req, (call) => EnclosedCall.#nothingAt(call));
    return { ...Object.fromEntries(routes), [enclosedCallContract.addressOf(base, "*", base)]: { POST: nothing } };
  }

  //? Security: the address follows from the call alone, so a rule in front of this server can name it.
  static hostedCallOf(req: Request, path: string): EnclosedCallAddress | null {
    if (!CrossSiteGuard.takesEnclosedCalls() || req.method !== "POST") return null;
    const { pathname } = new URL(req.url);
    const called = enclosedCallContract.calledAt(pathname);
    const base = called && EnclosedCall.#hostedApiOf(called.pathname, path);
    return base && enclosedCallContract.addressOf(base, called.method, called.pathname) === pathname ? called : null;
  }

  //? Behind the app's name, or behind the one segment after it that the host's `admit` may take for itself.
  static #hostedApiOf(pathname: string, path: string): string | undefined {
    const [name = "", segment = ""] = pathname.slice(path.length + 1).split("/", 2);
    const mounts = [`${path}/${name}`, `${path}/${name}/${segment}`];
    return mounts.map((mount) => `${mount}${getApiPrefix()}`).find((api) => pathname.startsWith(`${api}/`));
  }

  /** Answers a request by what `handle` answers to the call in it. */
  static async answer(req: Request, handle: Handler): Promise<Answer> {
    //? Security: any site can post plain text here unasked, so only an origin a preflight lets in passes, and no cookie.
    if (!CrossSiteGuard.corsOrigin(req)) return new Response("Forbidden", { status: 403 });
    CrossSiteGuard.leaveSession(req);
    const url = new URL(req.url);
    const called = enclosedCallContract.calledAt(url.pathname);
    if (!called) return CrossSiteGuard.withCors(req, EnclosedCall.#nothingAt(req));
    const isText = enclosedCallContract.isType(req.headers.get("content-type")) && req.body;
    const text = isText ? await ServerLimits.readText(req, enclosedCallContract.maxBytes).catch(() => "") : "";
    if (text === null) return CrossSiteGuard.withCors(req, ServerLimits.payloadTooLarge());
    const call = EnclosedCall.#requestOf(req, url, called, text);
    if (call) return EnclosedCall.#told(await handle(copyBunRequestFields(call, req)), called.method);
    const error = new AkanError("invalidMessage", "The body encloses no call", { statusCode: 400 });
    return CrossSiteGuard.withCors(req, SignalFailure.response(error));
  }

  static #requestOf(req: Request, url: URL, called: EnclosedCallAddress, text: string): Request | null {
    const { method, pathname } = called;
    const call = enclosedCallContract.open(text);
    if (!call) return null;
    const headers = new Headers(req.headers);
    for (const name of ["authorization", "content-type", "content-length", "transfer-encoding", "upgrade"])
      headers.delete(name);
    url.pathname = pathname;
    try {
      for (const [name, value] of Object.entries(call.headers)) headers.set(name, value);
      const body = method === "GET" ? undefined : call.body || undefined;
      return new Request(url, { method, headers, body, signal: req.signal });
    } catch {
      return null;
    }
  }

  //? Security: a browser would post the text, and the token in it, to where a 307 or a 308 leads, on any host.
  static #told(answer: Answer, method: string): Answer {
    if (!answer) return answer;
    const location = answer.headers.get("location");
    if (location !== null && EnclosedCall.#movedStatuses.has(answer.status)) {
      const headers = new Headers(answer.headers);
      void answer.body?.cancel().catch(() => undefined);
      for (const name of ["location", "content-type", "content-length", "content-encoding"]) headers.delete(name);
      headers.set(enclosedCallContract.header, enclosedCallContract.moveTo({ status: answer.status, location }));
      return new Response(null, { status: 204, headers });
    }
    if (method === "GET" && EnclosedCall.#isCached(answer.headers))
      answer.headers.set(enclosedCallContract.header, enclosedCallContract.words.apart);
    return answer;
  }

  static #isCached(headers: Headers): boolean {
    const policy = headers.get("cache-control") ?? "";
    if (/\bno-store\b/i.test(policy)) return false;
    return headers.has("etag") || headers.has("last-modified") || /\bmax-?age=0*[1-9]|\bimmutable\b/i.test(policy);
  }

  static #nothingAt(call: Request): Response {
    const { pathname } = new URL(call.url);
    const error = new AkanError("routeNotFound", `No endpoint at ${pathname}`, { statusCode: 404 });
    return CrossSiteGuard.withCors(call, SignalFailure.response(error));
  }
}
