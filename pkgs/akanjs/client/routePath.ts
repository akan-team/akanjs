import { type AkanLocalePrefix, LocalePath, parseAkanI18nEnv, trimSlashes } from "akanjs/common";
import { Href } from "./href";

const normalizeRoutePath = (path: string | undefined) => {
  const normalized = path?.trim();
  if (!normalized) return undefined;
  const { pathname, search, hash } = Href.split(normalized);
  const routePath = `/${trimSlashes(pathname)}`;
  return `${routePath === "/" ? "/" : routePath}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
};

export const splitHref = (href: string) => {
  const { pathname, search, hash } = Href.split(href);
  return { path: normalizeRoutePath(pathname) ?? "/", search, hash };
};
export const joinHref = ({ path, search, hash }: { path: string; search: string; hash: string }) =>
  `${path}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;

//? A bare `%`, as in `/50% 할인`, is the letter that `%25` stands for. That one stays an escape: `/a%252Fb` is no
//? spelling of `/a%2Fb`.
const decodedPath = (path: string) =>
  path
    .replace(/\/+$/, "")
    .replace(/%(?![\da-f]{2})/gi, "%25")
    .replace(/(?:%(?!25)[\da-f]{2})+/gi, (letters) => {
      try {
        return decodeURI(letters);
      } catch {
        return letters;
      }
    });
/** Whether two paths are of the same page: the browser writes `/한글` percent-encoded, a push keeps it as it was given. */
export const isSamePath = (a: string, b: string) => a === b || decodedPath(a) === decodedPath(b);

export const normalizeRouteManifestPath = (href: string, prefix = "") => {
  const { path } = splitHref(href);
  const segments = path.split("/").filter(Boolean);
  if (segments[0] === ":lang") segments.shift();
  if (prefix && segments[0] === prefix) segments.shift();
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
};

export const normalizeDeepLinkHref = (
  href: string,
  origin = globalThis.window?.location?.origin ?? "http://localhost",
) => {
  //? Already a path: resolving it against a native shell's `app://localhost` would read the host into it.
  if (href.startsWith("/") && !href.startsWith("//")) return normalizeRoutePath(href) ?? "/";
  const url = new URL(href, origin);
  if (url.protocol === "http:" || url.protocol === "https:") return `${url.pathname}${url.search}${url.hash}`;
  const hostPath = url.hostname ? `/${url.hostname}` : "";
  const pathname = `${hostPath}${url.pathname === "/" ? "" : url.pathname}`;
  return `${normalizeRoutePath(pathname) ?? "/"}${url.search}${url.hash}`;
};

export const withoutNetworkPath = (pathname: string) => {
  // eslint-disable-next-line eslint/no-control-regex -- the URL parser drops tabs and newlines anywhere and trims leading C0 controls
  const path = pathname.replace(/[\t\n\r]/g, "").replace(/^[\u0000-\u0020/\\]+/, "");
  return `/${path}`;
};
export const getPathInfo = (
  requestUrl: string,
  lang: string,
  prefix: string,
  localePrefix: AkanLocalePrefix | undefined = parseAkanI18nEnv().localePrefix,
) => {
  const { pathname: url, search, hash } = Href.split(requestUrl);
  const langLength = lang.length + 1;
  const pathWithSubRoute = url === `/${lang}` ? "/" : url.startsWith(`/${lang}/`) ? url.slice(langLength) : url;
  const prefixLength = prefix ? prefix.length + 1 : 0;
  const path = !prefixLength
    ? pathWithSubRoute
    : pathWithSubRoute === `/${prefix}`
      ? "/"
      : pathWithSubRoute.startsWith(`/${prefix}/`)
        ? pathWithSubRoute.slice(prefixLength)
        : pathWithSubRoute;
  const subRoute = prefix ? `/${prefix}` : "";
  const langSegment = LocalePath.segmentOf(lang, { defaultLocale: parseAkanI18nEnv().defaultLocale, localePrefix });
  const appPathname = `${langSegment}${subRoute}${path === "/" ? "" : path}`;
  //? Only explicit http(s) passes through; scheme-relative, backslash and script URLs stay in-app paths: behind the
  //? `/<lang>` segment as written, and with none, stripped of the leading slashes that would take `//host` off-origin.
  const pathname = Href.hasWebScheme(path)
    ? path
    : langSegment || subRoute
      ? appPathname
      : withoutNetworkPath(appPathname);
  const href = `${pathname}${search ? `?${search}` : ""}${hash ? `#${hash}` : ""}`;
  return { path, pathname, hash, search, href };
};
