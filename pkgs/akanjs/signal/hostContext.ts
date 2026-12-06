import type { InternalArg } from "./internalArg";
import type { SignalContext } from "./signalContext";

/**
 * What the server hosting this app (`option.hostApps`) said about the caller in `admit`, or `null` for a call that
 * did not come through a host or that the host named nothing for. Required with `.with(HostContext)` unless
 * declared `{ nullable: true }`; a guard or middleware reads it with `HostContext.of(context)`.
 */
export class HostContext implements InternalArg<unknown> {
  static readonly prefix = "x-akan-host-";
  static readonly tokenHeader = "x-akan-host-token";
  static readonly valueHeader = "x-akan-host-context";
  static readonly tokenEnv = "AKAN_HOST_TOKEN";

  getArg(context: SignalContext): unknown {
    return HostContext.of(context);
  }

  static of<Value = unknown>(context: SignalContext): Value | null {
    if (context.transport === "http") return HostContext.read<Value>(context.getHttpContext().req.headers);
    return (context.getWebSocketContext<{ host?: unknown }>().ws.data.host as Value | undefined) ?? null;
  }

  //? Security: believed only with the token this process was started with, which its host alone holds. Every other
  //? server, and a hosted one reached past its host, reads none whatever the caller sent.
  static read<Value = unknown>(headers: Headers): Value | null {
    const token = process.env.AKAN_HOST_TOKEN;
    const given = headers.get(HostContext.tokenHeader);
    const sealed = headers.get(HostContext.valueHeader);
    if (!token || !given || !sealed || !HostContext.#same(given, token)) return null;
    try {
      return (JSON.parse(Buffer.from(sealed, "base64url").toString("utf8")) as Value | null) ?? null;
    } catch {
      return null;
    }
  }

  /** Drops what a caller sent under the host's names, so only `seal` puts one on a request an app gets. */
  static strip(headers: Headers) {
    for (const name of [...headers.keys()]) if (name.startsWith(HostContext.prefix)) headers.delete(name);
  }

  static seal(headers: Headers, token: string, value: unknown) {
    headers.set(HostContext.tokenHeader, token);
    headers.set(HostContext.valueHeader, Buffer.from(JSON.stringify(value), "utf8").toString("base64url"));
  }

  static #same(given: string, token: string): boolean {
    if (given.length !== token.length) return false;
    let diff = 0;
    for (let at = 0; at < token.length; at++) diff |= given.charCodeAt(at) ^ token.charCodeAt(at);
    return diff === 0;
  }
}
