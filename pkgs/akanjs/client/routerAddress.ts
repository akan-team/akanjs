import { getEnv } from "akanjs/base";
import { type AkanLocalePrefix, LocalePath, parseAkanI18nEnv } from "akanjs/common";
import { Href } from "./href";
import { getRequestOrigin } from "./requestRoute";
import { getPathInfo, joinHref, withoutNetworkPath } from "./routePath";

const shouldExposeBasePath = () => getEnv().operationMode === "local";

/** What the app's addresses carry around a route's own path: the locale, and a basePath the browser may not show. */
export class RouterAddress {
  isCsr = false;
  prefix = "";
  lang = parseAkanI18nEnv().defaultLocale;

  //? A CSR boot's route table matches on the `/:lang` segment, so it keeps one in every mode.
  get localePrefix(): AkanLocalePrefix {
    return this.isCsr ? "always" : (parseAkanI18nEnv().localePrefix ?? "always");
  }

  get langSegment() {
    return LocalePath.segmentOf(this.lang, {
      defaultLocale: parseAkanI18nEnv().defaultLocale,
      localePrefix: this.localePrefix,
    });
  }

  pathInfo(href: string) {
    return getPathInfo(href, this.lang, this.prefix, this.localePrefix);
  }

  /** As the browser's address reads: outside local mode the basePath is not in it. */
  visiblePathInfo(href: string, lang = this.lang, prefix = this.prefix) {
    return getPathInfo(href, lang, shouldExposeBasePath() ? prefix : "", this.localePrefix);
  }

  /** The route the browser shows at `href`, without its locale and basePath, as `/docs/1?tab=a`. */
  routeShown(href: string) {
    return joinHref(this.visiblePathInfo(href));
  }

  fullPath(pathname: string, withLang: boolean) {
    const full = this.pathInfo(pathname).pathname;
    return withLang ? full : withoutNetworkPath(full.slice(this.langSegment.length));
  }

  leavesOrigin(href: string) {
    if (!Href.hasWebScheme(href)) return false;
    return Href.leavesOrigin(href, getEnv().side === "server" ? getRequestOrigin() : globalThis.window?.location?.href);
  }
}
