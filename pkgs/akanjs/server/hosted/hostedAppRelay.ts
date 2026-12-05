import { HostContext } from "../../signal/hostContext";
import { HttpPeer } from "../../signal/httpPeer";
import { RequestTrace } from "../../signal/requestTrace";
import { AKAN_CHILD_HOST, makeAkanChildProxyHeaders } from "../akanAppHeaders";
import { ForwardedPrefix } from "../forwardedPrefix";
import type { HostedApp, HostedAppLease } from "./hostedApp";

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
}

export class HostedAppRelay {
  static readonly #openFailureCodes = new Set(["FailedToOpenSocket", "ENOENT", "ECONNREFUSED", "ENOTSOCK"]);
  static readonly #lostAppWaitMs = 50;
  static readonly #hostCookie = "__Host-";
  static readonly #mountedCookie = "__Secure-Host-";

  static headers(req: Request, app: HostedApp, mount: string, admission: HostedAdmission = {}): Headers {
    const headers = makeAkanChildProxyHeaders(req, 0, HttpPeer.of(req), RequestTrace.current() ?? undefined);
    headers.set(ForwardedPrefix.header, `${ForwardedPrefix.of(req) ?? ""}${mount}`);
    if (admission.headers) for (const [name, value] of new Headers(admission.headers)) headers.set(name, value);
    HostContext.strip(headers);
    HostedAppRelay.#ownCookies(headers);
    if (admission.context !== undefined && admission.context !== null)
      HostContext.seal(headers, app.token, admission.context);
    return headers;
  }

  static async http(req: Request, app: HostedApp, target: string, headers: Headers, mount: string): Promise<Response> {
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
        });
        return HostedAppRelay.#response(upstream, mount, lease.release, headers.get("x-forwarded-host"));
      } catch (error) {
        lease.release();
        if (req.signal.aborted) return new Response(null, { status: 499, headers: { "cache-control": "no-store" } });
        //? The app exited between the lease and the dial: its exit is noticed a tick later, and the next lease starts it.
        if (HostedAppRelay.#isOpenFailure(error) && replayable && attempt === 0) {
          await Bun.sleep(HostedAppRelay.#lostAppWaitMs);
          continue;
        }
        return HostedAppRelay.unavailable(req, `The hosted app "${app.name}" closed the connection.`, 502);
      }
    }
  }

  static notUp(app: HostedApp): string {
    return `The hosted app "${app.name}" is not available right now.`;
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

  static #response(upstream: Response, mount: string, release: () => void, publicHost: string | null): Response {
    const headers = new Headers(upstream.headers);
    HostedAppRelay.#mountLocation(headers, mount, publicHost);
    HostedAppRelay.#mountCookies(headers, mount);
    const { status, statusText } = upstream;
    if (!upstream.body) {
      release();
      return new Response(null, { status, statusText, headers });
    }
    return new Response(HostedAppRelay.#releasedAtEnd(upstream.body, release), { status, statusText, headers });
  }

  static #releasedAtEnd(body: ReadableStream<Uint8Array>, release: () => void): ReadableStream<Uint8Array> {
    const reader = body.getReader();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (!done) {
            controller.enqueue(value);
            return;
          }
          release();
          controller.close();
        } catch (error) {
          release();
          controller.error(error);
        }
      },
      async cancel(reason) {
        release();
        await reader.cancel(reason);
      },
    });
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
      else if (publicHost && parsed.host === publicHost)
        headers.set("location", `${parsed.origin}${mount}${parsed.pathname}${parsed.search}${parsed.hash}`);
    } catch {
      // A relative redirect resolves under the mount already.
    }
  }

  //? Security: the app writes cookies for its own `/`, which here is the host's whole origin: its session cookie
  //? would replace the host's of the same name and ride every host request.
  static #mountCookies(headers: Headers, mount: string) {
    const cookies = headers.getSetCookie();
    if (!cookies.length) return;
    headers.delete("set-cookie");
    for (const cookie of cookies) {
      const [pair = "", ...attributes] = cookie.split(";");
      const isPath = (attribute: string) => /^\s*path\s*=/i.test(attribute);
      //? One path, written last: a browser takes the last `Path` it reads, and a value with no leading `/` would be
      //? glued onto the mount as another app's name.
      const path = attributes.find(isPath) ?? "";
      const asked = path.slice(path.indexOf("=") + 1).trim() || "/";
      const scope = asked.startsWith("/") && asked !== "/" ? `${mount}${asked}` : mount;
      const kept = attributes.filter((attribute) => !isPath(attribute));
      headers.append("set-cookie", [HostedAppRelay.#mountedName(pair), ...kept, ` Path=${scope}`].join(";"));
    }
  }

  //? A browser stores a `__Host-` cookie only at `Path=/`, which is the host's, so the framework's own session cookie
  //? would be dropped under a mount. It is kept under `__Secure-` there and handed back to the app by its own name.
  static #mountedName(pair: string): string {
    const name = pair.trimStart();
    if (!name.startsWith(HostedAppRelay.#hostCookie)) return pair;
    return `${HostedAppRelay.#mountedCookie}${name.slice(HostedAppRelay.#hostCookie.length)}`;
  }

  static #ownCookies(headers: Headers) {
    const cookie = headers.get("cookie");
    if (!cookie?.includes(HostedAppRelay.#mountedCookie)) return;
    const named = cookie
      .split(";")
      .map((pair) => pair.trim())
      .map((pair) =>
        pair.startsWith(HostedAppRelay.#mountedCookie)
          ? `${HostedAppRelay.#hostCookie}${pair.slice(HostedAppRelay.#mountedCookie.length)}`
          : pair,
      );
    headers.set("cookie", named.join("; "));
  }
}
