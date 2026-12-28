import { getApiPrefix } from "akanjs/base";
import { LangChoice, LocalePath, parseAkanI18nEnv } from "akanjs/common";
import { CsrOnlyPages } from "./csrOnlyPages";
import { getPublicRequestUrl, isInternalProxyRequest, toProxyRequestUrl } from "./hostBasePathWebProxy";
import { AkanResponse, type WebProxy } from "./types";
import { VisitorLocale } from "./visitorLocale";

export class LocaleWebProxy implements WebProxy {
  static readonly refName = "LocaleWebProxy";

  use(request: Bun.BunRequest) {
    const i18n = parseAkanI18nEnv();
    const requestUrl = new URL(request.url);

    const targetUrl = getProxyTargetUrl(requestUrl);
    const pathname = targetUrl.pathname;
    const isInternal = isInternalProxyRequest(requestUrl);
    const isPage = !isInternal && !isWellKnownRequest(pathname) && !isApiRequest(pathname);
    const { locale, path, isPrefixed } = LocalePath.split(pathname, i18n);

    if (isPage && !locale) {
      const kept = VisitorLocale.kept(request);
      const localized = `/${kept ?? VisitorLocale.accepted(request)}/${pathname.slice(1)}${targetUrl.search}`;
      const headers = new Headers({ location: new URL(localized, getPublicRequestUrl(request)).href });
      //? Safari ends a cookie a script wrote after seven days, and one a server sent at the age it names.
      if (kept) headers.set("set-cookie", LangChoice.cookieLine(kept));
      return new Response(null, { status: 307, headers });
    }
    //? A CSR boot's route table matches on the `/:lang` segment, so it always gets one; any other request for the
    //? default locale's prefixed URL moves for good, so a link from an "always" past lands on the one URL it now has.
    if (isPage && locale && LocalePath.omits(locale, i18n)) {
      const publicUrl = getPublicRequestUrl(request);
      if (isCsrRequest(targetUrl) && !isPrefixed)
        return Response.redirect(onOrigin(publicUrl, `/${locale}${pathname}`, targetUrl.search), 307);
      //? A 308 with no freshness is kept indefinitely, and switching back to "always" would then loop between the two URLs.
      if (!isCsrRequest(targetUrl) && isPrefixed)
        return new Response(null, {
          status: 308,
          headers: { location: onOrigin(publicUrl, path, targetUrl.search).href, "cache-control": "max-age=86400" },
        });
    }

    const headers = new Headers(request.headers);
    headers.set("x-locale", locale ?? i18n.defaultLocale);
    headers.set("x-path", path);

    if (locale && !isPrefixed && (isPage || isInternal)) {
      const localizedUrl = new URL(targetUrl);
      localizedUrl.pathname = `/${locale}${pathname}`;
      return AkanResponse.rewrite(toProxyRequestUrl(requestUrl, localizedUrl), { request: { headers } });
    }
    return AkanResponse.next({ request: { headers } });
  }
}

//? `new URL("//host/x", base)` names another host, and an unprefixed `/en//host/x` leaves exactly that path.
function onOrigin(publicUrl: URL, pathname: string, search: string): URL {
  const location = new URL(publicUrl);
  location.pathname = pathname;
  location.search = search;
  return location;
}

function getProxyTargetUrl(requestUrl: URL): URL {
  if (!isInternalProxyRequest(requestUrl)) return requestUrl;
  const target = requestUrl.searchParams.get("url");
  return target ? new URL(target, requestUrl.origin) : requestUrl;
}

function isCsrRequest(url: URL): boolean {
  return CsrOnlyPages.on || url.searchParams.get("csr") === "true";
}

function isWellKnownRequest(pathname: string): boolean {
  return pathname === "/.well-known" || pathname.startsWith("/.well-known/");
}

// Read from the env, not the server: this proxy runs per request with no handle on it.
function isApiRequest(pathname: string): boolean {
  const prefix = getApiPrefix();
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}
