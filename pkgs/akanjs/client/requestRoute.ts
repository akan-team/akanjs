import { getEnv } from "akanjs/base";
import { getBasePathFromPathname, originFromRequest, parseBasePaths } from "akanjs/common";
import { getRequestRenderSearch, untrackedHeaders, untrackedRequest } from "akanjs/fetch";
import { getPathInfo } from "./routePath";

const getConfiguredBasePaths = () => new Set(parseBasePaths(process.env.AKAN_PUBLIC_BASE_PATHS));

const getServerBasePath = (reqPathname: string, lang: string, headerBasePath: string | undefined, fallback: string) => {
  return (
    getBasePathFromPathname(reqPathname, {
      basePaths: getConfiguredBasePaths(),
      i18n: { locales: [lang], defaultLocale: lang },
      headerBasePath,
    }) ?? fallback
  );
};

/** The origin the browser asked, which a proxy forwards; none outside a request. */
export const getRequestOrigin = () => {
  const request = process.browser ? undefined : untrackedRequest();
  return request ? originFromRequest(request.headers, new URL(request.url)) : undefined;
};

/** The locale and the basePath of the request being answered, or the router's own where it names none. */
export const getRequestScope = (routerLang: string, routerPrefix: string) => {
  const headers = untrackedHeaders();
  const request = untrackedRequest();
  const pathname = request ? new URL(request.url).pathname : "";
  const lang = headers.get("x-locale") ?? pathname.split("/").find(Boolean) ?? routerLang;
  return { lang, basePath: getServerBasePath(pathname, lang, headers.get("x-base-path") ?? undefined, routerPrefix) };
};

export const getRequestRoutePath = (lang: string): string | undefined => {
  const request = !process.browser && getEnv().side === "server" ? untrackedRequest() : undefined;
  if (!request) return undefined;
  const { pathname, search } = new URL(request.url);
  const headers = untrackedHeaders();
  const locale = headers.get("x-locale") ?? lang;
  const basePath = getServerBasePath(pathname, locale, headers.get("x-base-path") ?? undefined, "");
  return `${getPathInfo(pathname, locale, basePath).path}${getRequestRenderSearch() ?? search}`;
};
