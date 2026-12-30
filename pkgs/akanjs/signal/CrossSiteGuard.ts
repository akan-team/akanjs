import { hostFromRequest, isJsonContentType, Logger } from "akanjs/common";
import { enclosedCallContract } from "../common/enclosedCall";
import { liveReadHeader } from "../common/websocketContract";
import { Exception } from "./exception";
import { HostContext } from "./hostContext";
import { HttpPeer } from "./httpPeer";

export interface CrossSiteOption {
  /** Besides the serving origin; the native shell origins are always allowed. */
  allowedOrigins?: string[];
  /** `false` turns the gate off, for an API reached only by non-browser callers. */
  enabled?: boolean;
  /** Off by default, for security: a rule of a proxy in front by an endpoint's path does not see a call that comes this way. */
  enclosedCalls?: boolean;
}

// A page on another origin of the same site (a sibling subdomain, another port) still sends the Lax auth cookie, so
// JSON-only bodies force a CORS preflight (which only an allowlisted origin passes) and `Origin` covers multipart and
// bodiless mutations. No `Origin` is a non-browser caller; `null` is refused.
export class CrossSiteGuard {
  static readonly logger = new Logger("CrossSiteGuard");
  /** The native shell serves the page from `app://localhost` on iOS, macOS and Linux, `https://app.localhost` on
   * Android and Windows; both WebViews send exactly that as `Origin`. */
  static readonly nativeOrigins = ["app://localhost", "https://app.localhost"] as const;
  static readonly #rolloutSeconds = 600;
  static #enabled = true;
  static #enclosedCalls = false;
  static #allowedOrigins: string[] = [];
  static #allowed = new Set<string>(CrossSiteGuard.nativeOrigins);

  /** Applied at boot from the mounting app's `option.ts`; the native shells stay allowed unless disabled. */
  static configure({ allowedOrigins = [], enabled = true, enclosedCalls = false }: CrossSiteOption) {
    CrossSiteGuard.#enabled = enabled;
    CrossSiteGuard.#enclosedCalls = enclosedCalls;
    CrossSiteGuard.#allowedOrigins = [...allowedOrigins];
    CrossSiteGuard.#allowed = new Set([...CrossSiteGuard.nativeOrigins, ...allowedOrigins]);
  }

  //? The gateway loads no `option.ts`: a replica hands it this in its ready message, so a socket is refused before
  //? the gateway upgrades it.
  static option(): Required<Omit<CrossSiteOption, "enclosedCalls">> {
    return { allowedOrigins: [...CrossSiteGuard.#allowedOrigins], enabled: CrossSiteGuard.#enabled };
  }

  static reset() {
    CrossSiteGuard.#enabled = true;
    CrossSiteGuard.#enclosedCalls = false;
    CrossSiteGuard.#allowedOrigins = [];
    CrossSiteGuard.#allowed = new Set(CrossSiteGuard.nativeOrigins);
  }

  /** Call only where a JSON body is read: a multipart upload relies on `assertOrigin` alone. */
  static assertJsonBody(contentType: string | null) {
    if (!CrossSiteGuard.#enabled) return;
    if (isJsonContentType(contentType)) return;
    throw new Exception.UnsupportedMediaType("Content-Type must be application/json.");
  }

  static assertOrigin(req: Request, url: URL, key: string) {
    if (!CrossSiteGuard.#enabled) return;
    const origin = req.headers.get("origin");
    if (origin === null) return;
    if (origin !== "null" && (CrossSiteGuard.#isSameSite(origin, req, url) || CrossSiteGuard.#allowed.has(origin)))
      return;
    // Logged rather than echoed: only the operator learns which origin tried against which host.
    CrossSiteGuard.logger.warn(
      `Refused "${key}" from cross-site origin ${origin} (request host ${hostFromRequest(req.headers, url)})`,
    );
    throw new Exception.Forbidden("This request was not permitted.");
  }

  //? Security: for an endpoint any site may post to. Dropped whatever the origin says and before the first middleware,
  //? so a session the browser attached can never answer for the call, also where the endpoint's guards ask for one.
  static leaveSession(req: Request) {
    req.headers.delete("cookie");
    //? `cookies` of a rebuilt request are those of the one Bun dispatched.
    HttpPeer.sourceOf(req).headers.delete("cookie");
  }

  static isFromOwnHost(req: Request, url: URL): boolean {
    const origin = req.headers.get("origin");
    return origin !== null && origin !== "null" && CrossSiteGuard.#isSameSite(origin, req, url);
  }

  /** The origin a cross-origin caller may read answers from: an allowlisted one, never the serving host's neighbours. */
  static corsOrigin(req: Request): string | null {
    const origin = req.headers.get("origin");
    return origin !== null && CrossSiteGuard.#allowed.has(origin) ? origin : null;
  }

  // A native shell's page is cross-origin to the API, and its bearer header and JSON bodies preflight unless enclosed.
  static preflight(req: Request, methods: string[]): Response {
    const origin = CrossSiteGuard.corsOrigin(req);
    if (!origin) return new Response(null, { status: 403 });
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": [...methods, "OPTIONS"].join(", "),
        // Echoed, not fixed: the origin is the decision, and a fixed list only breaks a caller sending one more header.
        "access-control-allow-headers":
          req.headers.get("access-control-request-headers") ?? "authorization, content-type",
        // The preflight cache is per URL, so a call that is not enclosed pays one for each; Chromium keeps an answer at
        // most two hours and WebKit ten minutes, whatever larger number is sent.
        "access-control-max-age": "7200",
        vary: "origin",
      },
    });
  }

  // Never `access-control-allow-credentials`: the auth cookie would let an allowed origin ride a session.
  static withCors(req: Request, res: Response): Response {
    //? Security: an endpoint may hand on another server's answer, whose word would tell a page where to send its calls.
    res.headers.delete(enclosedCallContract.header);
    const origin = CrossSiteGuard.corsOrigin(req);
    if (!origin) return res;
    res.headers.set("access-control-allow-origin", origin);
    res.headers.append("vary", "origin");
    if (CrossSiteGuard.takesEnclosedCalls())
      res.headers.set(enclosedCallContract.header, CrossSiteGuard.#enclosedWord());
    for (const name of [enclosedCallContract.header, liveReadHeader])
      if (res.headers.has(name)) res.headers.append("access-control-expose-headers", name);
    return res;
  }

  //? Never in a hosted process, for security: its host opens the call, so that `admit` reads the call and not its text.
  static takesEnclosedCalls(): boolean {
    return CrossSiteGuard.#enclosedCalls && !process.env[HostContext.tokenEnv];
  }

  /** For an answer an app hosted here gives a page: this server is the one to open a call, and the one to say so. */
  static withHostWord(req: Request, res: Response): Response {
    res.headers.delete(enclosedCallContract.header);
    if (!CrossSiteGuard.takesEnclosedCalls()) return res;
    if (!CrossSiteGuard.corsOrigin(req) || !res.headers.has("access-control-allow-origin")) return res;
    res.headers.set(enclosedCallContract.header, CrossSiteGuard.#enclosedWord());
    res.headers.append("access-control-expose-headers", enclosedCallContract.header);
    return res;
  }

  static #enclosedWord() {
    const { soon, taken } = enclosedCallContract.words;
    return process.uptime() < CrossSiteGuard.#rolloutSeconds ? soon : taken;
  }

  // Host, not full origin: a TLS-terminating edge loses the scheme, and matching our own host over plaintext
  // already requires holding the name.
  static #isSameSite(origin: string, req: Request, url: URL): boolean {
    try {
      const { protocol, host } = new URL(origin);
      // Re-parsed under the caller's scheme so an explicit default port (`:443`) and its absence compare equal.
      return host === new URL(`${protocol}//${hostFromRequest(req.headers, url)}`).host;
    } catch {
      return false;
    }
  }
}
