import { Logger } from "akanjs/common";
import { CallerHops } from "../../signal/callerHops";
import { ForwardedPrefix } from "../../signal/forwardedPrefix";
import { HostContext } from "../../signal/hostContext";
import { HttpPeer } from "../../signal/httpPeer";
import { RequestTrace } from "../../signal/requestTrace";
import { AKAN_CHILD_HOST, makeAkanChildProxyHeaders } from "../akanAppHeaders";
import { followedBody } from "../routing/followedBody";
import type { HostedApp, HostedAppLease } from "./hostedApp";
import { HostedAppFrame } from "./hostedAppFrame";

export interface HostedAdmission {
  /** Set on the request the app gets, over what the caller sent. */
  headers?: HeadersInit;
  /** Who the host says is calling: any JSON value, which the app reads as `HostContext` and no caller can send. */
  context?: unknown;
  /**
   * Whose copy of the app the request reaches. Each tenant gets a process of its own, started with the spec
   * `apps(name, tenant)` returns, so that spec's `env` is where a tenant's data folders are named.
   */
  tenant?: string;
  /**
   * The path segment after the app's name that was meant for `admit`, as it stands in the path: `~<pass>` in
   * `/apps/ticket/~<pass>/en`. The app gets `/en`, and the segment stays in the addresses its pages build, so each of
   * their requests brings it back. For a frame on another origin, where no cookie of the host is sent.
   */
  segment?: string;
  /**
   * Origins that may frame this response besides those the app's own policy allows, such as `app://localhost`. A page
   * whose policy says `'none'` stays unframed.
   */
  frameAncestors?: string[];
}

export interface HostedRelayCall {
  app: HostedApp;
  target: string;
  headers: Headers;
  /** Where the caller reaches the app: its own mount, and the segment `admit` took when there is one. */
  mount: string;
  frameAncestors?: string[];
}

export class HostedAppRelay {
  static readonly #openFailureCodes = new Set(["FailedToOpenSocket", "ENOENT", "ECONNREFUSED", "ENOTSOCK"]);
  static readonly #lostAppWaitMs = 50;
  static readonly #logger = new Logger("HostedAppRelay");
  static readonly #hostCookie = "__Host-";
  static readonly #mountedCookie = "__Host-akan|";

  static headers(req: Request, app: HostedApp, mount: string, admission: HostedAdmission = {}): Headers {
    const headers = makeAkanChildProxyHeaders(req, 0, HttpPeer.of(req), RequestTrace.current() ?? undefined);
    headers.set(ForwardedPrefix.header, `${ForwardedPrefix.of(req) ?? ""}${mount}`);
    if (admission.headers) for (const [name, value] of new Headers(admission.headers)) headers.set(name, value);
    HostContext.strip(headers);
    headers.set(CallerHops.header, CallerHops.sealed(CallerHops.of(req), app.token));
    HostedAppRelay.#ownCookies(headers, app.mount);
    if (admission.context !== undefined && admission.context !== null)
      HostContext.seal(headers, app.token, admission.context);
    return headers;
  }

  static async http(req: Request, call: HostedRelayCall): Promise<Response> {
    const { app, target, headers } = call;
    const replayable = req.method === "GET" || req.method === "HEAD";
    for (let attempt = 0; ; attempt++) {
      let lease: HostedAppLease;
      try {
        lease = await app.enter();
      } catch {
        return HostedAppRelay.unavailable(req, HostedAppRelay.notUp(app));
      }
      try {
        const upstream = await fetch(`http://${AKAN_CHILD_HOST}${target}`, {
          unix: lease.socketPath,
          method: req.method,
          headers,
          body: replayable ? undefined : req.body,
          signal: req.signal,
          redirect: "manual",
          decompress: false,
          //? How long a handler may take is the app's to say; Bun gives up after five minutes without a byte.
          timeout: false,
        });
        return HostedAppRelay.#response(req, upstream, call, lease.release);
      } catch (error) {
        lease.release();
        if (req.signal.aborted) return new Response(null, { status: 499, headers: { "cache-control": "no-store" } });
        //? The app exited between the lease and the dial: its exit is noticed a tick later, and the next lease starts it.
        if (HostedAppRelay.#isOpenFailure(error) && replayable && attempt === 0) {
          await Bun.sleep(HostedAppRelay.#lostAppWaitMs);
          continue;
        }
        const shown = HostedAppRelay.#shownName(app);
        return HostedAppRelay.unavailable(req, `The hosted app "${shown}" closed the connection.`, 502);
      }
    }
  }

  static notUp(app: HostedApp): string {
    return `The hosted app "${HostedAppRelay.#shownName(app)}" is not available right now.`;
  }

  //* Without the tenant: the caller knows the app it asked for, and whose copy answered is the host's to know.
  static #shownName(app: HostedApp): string {
    return app.name.split("@", 1)[0] ?? app.name;
  }

  // JSON callers get the payload `HttpClient` restores into an `Err`; bare text would surface as a JSON parse error.
  static unavailable(req: Request, detail: string, status: 502 | 503 = 503): Response {
    const headers = { "cache-control": "no-store" };
    if (!req.headers.get("accept")?.includes("application/json")) return new Response(detail, { status, headers });
    return Response.json(
      { error: "base.error.serverUnavailable", statusCode: status, data: { status }, details: detail },
      { status, headers },
    );
  }

  static #isOpenFailure(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof code === "string" && HostedAppRelay.#openFailureCodes.has(code)) return true;
    return String(message ?? "").includes("FailedToOpenSocket");
  }

  static #response(req: Request, upstream: Response, call: HostedRelayCall, release: () => void): Response {
    const { app, mount, frameAncestors } = call;
    const headers = new Headers(upstream.headers);
    //? Security: it would let the app's service worker take the host's whole origin as its scope.
    headers.delete("service-worker-allowed");
    HostedAppRelay.#mountLocation(headers, mount, call.headers.get("x-forwarded-host"));
    HostedAppRelay.#mountCookies(headers, app.mount, mount);
    HostedAppFrame.admit(headers, frameAncestors);
    const { status, statusText } = upstream;
    if (!upstream.body) {
      release();
      return new Response(null, { status, statusText, headers });
    }
    const body = followedBody(upstream.body, (failure) => {
      release();
      if (failure && !req.signal.aborted)
        HostedAppRelay.#logger.warn(
          `The hosted app "${app.name}" cut its answer to ${req.method} ${call.target.split("?", 1)[0]} short: ${String(failure.error)}`,
        );
    });
    return new Response(body, { status, statusText, headers });
  }

  //? An app builds an absolute redirect from the host it was told the caller used, which is this host's own.
  static #mountLocation(headers: Headers, mount: string, publicHost: string | null) {
    const location = headers.get("location");
    if (!location) return;
    if (location.startsWith("/") && !location.startsWith("//")) {
      headers.set("location", `${mount}${location}`);
      return;
    }
    try {
      const parsed = new URL(location);
      if (parsed.hostname === AKAN_CHILD_HOST)
        headers.set("location", `${mount}${parsed.pathname}${parsed.search}${parsed.hash}`);
      else if (HostedAppRelay.#names(parsed, publicHost))
        headers.set("location", `${parsed.origin}${mount}${parsed.pathname}${parsed.search}${parsed.hash}`);
    } catch {
      // A relative redirect resolves under the mount already.
    }
  }

  //? The first of a forwarded chain, as the app reads it, and with a default port a proxy spelled out taken off.
  static #names(location: URL, forwardedHost: string | null): boolean {
    const [first = ""] = (forwardedHost ?? "").split(",");
    if (!first.trim()) return false;
    try {
      return new URL(`${location.protocol}//${first.trim()}`).host === location.host;
    } catch {
      return false;
    }
  }

  //? Security: the app writes cookies for its own `/`, which here is the host's whole origin: its session cookie
  //? would replace the host's of the same name and ride every host request.
  //? `mount` is the app's own, without a segment `admit` took: that one changes from pass to pass, and a name that held
  //? it would leave a cookie behind at the host's root for each.
  static #mountCookies(headers: Headers, mount: string, reachedAt: string) {
    const cookies = headers.getSetCookie();
    if (!cookies.length) return;
    headers.delete("set-cookie");
    for (const cookie of cookies) {
      const [pair = "", ...attributes] = cookie.split(";");
      const isPath = (attribute: string) => /^\s*path\s*(=|$)/i.test(attribute);
      const isDomain = (attribute: string) => /^\s*domain\s*=/i.test(attribute);
      const name = HostedAppRelay.#bare(pair);
      //? A browser reads the prefix without regard to case.
      if (name.slice(0, HostedAppRelay.#hostCookie.length).toLowerCase() === HostedAppRelay.#hostCookie.toLowerCase()) {
        //? A browser stores a `__Host-` cookie only at `Path=/` with no `Domain`, and that is what keeps another
        //? subdomain from planting it. So it stays one, at the root, under a name that holds the mount: it is handed
        //? to this app alone, by its own name.
        const own = `${HostedAppRelay.#ownPrefix(mount)}${name.slice(HostedAppRelay.#hostCookie.length)}`;
        const kept = attributes.filter((attribute) => !isPath(attribute) && !isDomain(attribute));
        headers.append("set-cookie", [own, ...kept, " Path=/"].join(";"));
        continue;
      }
      //? One path, written last: a browser takes the last `Path` it reads, and a value with no leading `/`, or with
      //? dot segments, would name a folder outside the mount.
      const path = attributes.findLast(isPath) ?? "";
      const asked = path.slice(path.indexOf("=") + 1).trim() || "/";
      //? A browser drops a `Path` over 1024 bytes for the default one, which is the folder above the mount.
      const fits = Buffer.byteLength(`${mount}${asked}`) <= 1024;
      //? Reached through a segment, a folder under the app's own mount is one the browser is never in.
      const reaches = mount === reachedAt && fits;
      const inside = asked.startsWith("/") && asked !== "/" && reaches && !/(^|\/)\.{1,2}(\/|$)/.test(asked);
      const kept = attributes.filter((attribute) => !isPath(attribute));
      headers.append("set-cookie", [pair, ...kept, ` Path=${inside ? `${mount}${asked}` : mount}`].join(";"));
    }
  }

  //? Security: only space and tab, as RFC 6265 strips. `String#trim` also drops U+00A0, so a cookie another subdomain
  //? planted as `\u00a0__Host-akan|…`, which a browser stores as no `__Host-` cookie at all, would read as this app's.
  static #bare(text: string): string {
    const blank = (char: string | undefined) => char === " " || char === "\t";
    let start = 0;
    let end = text.length;
    while (start < end && blank(text[start])) start++;
    while (end > start && blank(text[end - 1])) end--;
    return text.slice(start, end);
  }

  static #ownPrefix(mount: string): string {
    return `${HostedAppRelay.#mountedCookie}${encodeURIComponent(mount)}|`;
  }

  //? Security: a mounted cookie goes to its own app under the name the app gave it, and to no other app: at the root
  //? a browser sends it with every request to this origin.
  static #ownCookies(headers: Headers, mount: string) {
    const cookie = headers.get("cookie");
    if (!cookie?.includes(HostedAppRelay.#mountedCookie)) return;
    const own = HostedAppRelay.#ownPrefix(mount);
    const pairs = cookie.split(";").map((pair) => HostedAppRelay.#bare(pair));
    const mine = pairs
      .filter((pair) => pair.startsWith(own))
      .map((pair) => `${HostedAppRelay.#hostCookie}${pair.slice(own.length)}`);
    const taken = new Set(mine.map((pair) => pair.split("=", 1)[0]));
    const rest = pairs.filter(
      (pair) => !pair.startsWith(HostedAppRelay.#mountedCookie) && !taken.has(pair.split("=", 1)[0]),
    );
    if (rest.length + mine.length) headers.set("cookie", [...rest, ...mine].join("; "));
    else headers.delete("cookie");
  }
}
