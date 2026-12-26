import { isServerOriginPattern, parseServerOrigin, serverOriginMatches } from "@akanjs/native/core/server-origin";

const activeKey = Symbol.for("akanjs.serverOrigin");

type ActiveSlot = { [activeKey]?: string | null };

//* The server a CSR client calls once it switched away from the one it was built or launched to call, its home.
//? Its one import has none: the page's first script (`webkit/bootReadsEntry`) reads it before the bundle runs. The switch
//? sits on `globalThis`, so every bundle that carries a copy of this file reads the same one.
export class ServerOrigin {
  /** The origin switched to; `null` on the home server, `undefined` until a CSR page first reads it. */
  static get active(): string | null | undefined {
    return (globalThis as ActiveSlot)[activeKey];
  }

  static set active(origin: string | null) {
    (globalThis as ActiveSlot)[activeKey] = origin;
  }

  static storageKeyOf(appName: string) {
    return `akan:server-origin:${appName}`;
  }

  /** The origin `value` names: an http(s) URL with no user, path, query or hash; `null` for anything else. */
  static parse(value: string): string | null {
    return parseServerOrigin(value);
  }

  /** An https origin, exact or `https://*.<domain>`, which stands for one more label of `<domain>`. */
  static isPattern(pattern: string): boolean {
    return isServerOriginPattern(pattern);
  }

  static matches(origin: string, pattern: string): boolean {
    return serverOriginMatches(origin, pattern);
  }

  //? Read off the target the native build wrote into the page, never a URL's query: a link must not widen the list.
  static allowed(): string[] {
    const target = (globalThis as { __AKAN_MOBILE_TARGET__?: { allowedServerOrigins?: unknown } })
      .__AKAN_MOBILE_TARGET__;
    const list = target?.allowedServerOrigins;
    return Array.isArray(list) ? list.filter((pattern): pattern is string => typeof pattern === "string") : [];
  }

  static isAllowed(origin: string): boolean {
    return (
      origin.startsWith("https://") && ServerOrigin.allowed().some((pattern) => ServerOrigin.matches(origin, pattern))
    );
  }

  /** The origin a launch kept for the next one, while the page still allows it. */
  static stored(appName: string): string | null {
    try {
      const origin = ServerOrigin.parse(globalThis.localStorage.getItem(ServerOrigin.storageKeyOf(appName)) ?? "");
      return origin && ServerOrigin.isAllowed(origin) ? origin : null;
    } catch {
      return null;
    }
  }

  static store(appName: string, origin: string | null) {
    try {
      if (origin) globalThis.localStorage.setItem(ServerOrigin.storageKeyOf(appName), origin);
      else globalThis.localStorage.removeItem(ServerOrigin.storageKeyOf(appName));
    } catch {
      // A WebView with storage off: the next launch starts on the home server.
    }
  }

  //? The home server's key is the one written before switching existed, so an update signs no one out.
  static keyOf(key: string, origin: string | null) {
    return origin ? `${key}@${origin}` : key;
  }
}
