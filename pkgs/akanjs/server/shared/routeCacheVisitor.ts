import { CookieJar, LangChoice } from "akanjs/common";
import { RouteCacheTracking } from "./routeCacheTracking";

/**
 * The cookies the route caches take as saying nothing about who is asking: the ids analytics and ad tags set. A
 * trailing `*` matches a prefix. `AKAN_ROUTE_CACHE_TRACKING_COOKIES` replaces the list: comma-separated names,
 * `default` for this list, or `off` for none. A page that reads any cookie is never stored, these included.
 */
export const DEFAULT_ROUTE_CACHE_TRACKING_COOKIES: readonly string[] = Object.freeze([
  "_ga",
  "_ga_*",
  "_gid",
  "_gat*",
  "_gcl_*",
  "_fbp",
  "_fbc",
  "_clck",
  "_clsk",
  "_hj*",
  "wcs_bt",
]);

export class RouteCacheVisitor {
  //? What the client writes for every visitor. The names are spelled out where client code owns them, which the
  //? server's shared files do not import.
  static readonly #ownCookies: readonly string[] = ["theme", LangChoice.cookie, "akan-breakpoint", "path", "siteurl"];

  static isAnonymous(request: Request, raw = process.env.AKAN_ROUTE_CACHE_TRACKING_COOKIES): boolean {
    if (request.headers.has("authorization")) return false;
    const cookie = request.headers.get("cookie");
    if (!cookie) return true;
    const ignored = [
      ...RouteCacheVisitor.#ownCookies,
      ...RouteCacheTracking.names(raw, DEFAULT_ROUTE_CACHE_TRACKING_COOKIES),
    ];
    return CookieJar.parse(cookie)
      .names()
      .every((name) => RouteCacheTracking.includes(ignored, name));
  }

  /** Whether a visitor the server may know is answered from pages anonymous visitors had rendered. Off by default. */
  static sharesWithKnown(raw = process.env.AKAN_ROUTE_CACHE_SIGNED_IN): boolean {
    return raw?.trim() === "1";
  }
}
