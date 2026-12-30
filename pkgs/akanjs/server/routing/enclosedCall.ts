import { AkanError } from "akanjs/base";
import { enclosedCallContract, type EnclosedCallData } from "../../common/enclosedCall";
import { CrossSiteGuard } from "../../signal/CrossSiteGuard";
import { SignalFailure } from "../../signal/SignalFailure";
import { copyBunRequestFields } from "../proxy";
import { ServerLimits } from "./serverLimits";

type Handler = (req: Request) => Response | Promise<Response | undefined> | undefined;

export class EnclosedCall {
  /** An endpoint's handlers by method, whose POST answers a call enclosed in it by the handler of that call's method. */
  static takenBy(handlers: Record<string, unknown>): Record<string, unknown> {
    const plain = handlers.POST as Handler | undefined;
    const post: Handler = (req) => {
      if (enclosedCallContract.isType(req.headers.get("content-type"))) return EnclosedCall.#answer(req, handlers);
      if (plain) return plain(req);
      return SignalFailure.response(EnclosedCall.#noEndpoint(req));
    };
    return { ...handlers, POST: post };
  }

  static async #answer(req: Request, handlers: Record<string, unknown>): Promise<Response | undefined> {
    const call = await EnclosedCall.#open(req);
    if (call instanceof Response) return call;
    const handler = handlers[call.method];
    if (typeof handler !== "function") return EnclosedCall.#refuse(req, EnclosedCall.#noEndpoint(req));
    const answer = await (handler as Handler)(copyBunRequestFields(call, req));
    if (!answer) return answer;
    if (call.method !== "GET") return EnclosedCall.#keepingToken(answer);
    if (EnclosedCall.#isCached(answer))
      answer.headers.set(enclosedCallContract.header, enclosedCallContract.words.apart);
    return answer;
  }

  //? Security: any site can post plain text here unasked, so only an origin a preflight lets in passes, and no cookie.
  static async #open(req: Request): Promise<Request | Response> {
    if (!CrossSiteGuard.corsOrigin(req)) return new Response("Forbidden", { status: 403 });
    CrossSiteGuard.leaveSession(req);
    const text = req.body ? await ServerLimits.readText(req, enclosedCallContract.maxBytes).catch(() => "") : "";
    if (text === null) return CrossSiteGuard.withCors(req, ServerLimits.payloadTooLarge());
    const call = enclosedCallContract.open(text);
    const opened = call && EnclosedCall.#requestOf(req, call);
    if (opened) return opened;
    return EnclosedCall.#refuse(req, new AkanError("invalidMessage", "The body encloses no call", { statusCode: 400 }));
  }

  static #requestOf(req: Request, { method, headers: enclosed, body }: EnclosedCallData): Request | null {
    const headers = new Headers(req.headers);
    for (const name of ["authorization", "content-type", "content-length", "transfer-encoding"]) headers.delete(name);
    try {
      for (const [name, value] of Object.entries(enclosed)) headers.set(name, value);
      const sent = method === "GET" ? undefined : body || undefined;
      return new Request(req.url, { method, headers, body: sent, signal: req.signal });
    } catch {
      return null;
    }
  }

  //? Security: a browser posts a body again to where a 307 or a 308 leads, and this one holds the caller's token.
  static #keepingToken(answer: Response): Response {
    if (answer.status !== 307 && answer.status !== 308) return answer;
    return new Response(null, { status: 303, headers: answer.headers });
  }

  static #isCached({ headers }: Response): boolean {
    const policy = headers.get("cache-control") ?? "";
    if (/\bno-store\b/i.test(policy)) return false;
    return headers.has("etag") || headers.has("last-modified") || /\bmax-?age=0*[1-9]|\bimmutable\b/i.test(policy);
  }

  static #noEndpoint(req: Request) {
    return new AkanError("routeNotFound", `No endpoint at ${new URL(req.url).pathname}`, { statusCode: 404 });
  }

  static #refuse(req: Request, error: AkanError): Response {
    return CrossSiteGuard.withCors(req, SignalFailure.response(error));
  }
}
