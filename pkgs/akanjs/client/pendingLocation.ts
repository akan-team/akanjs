import { parseSearchParams } from "akanjs/common";

export interface PendingLocation {
  /** Path, query and fragment, as `router.push` takes them. */
  href: string;
  pathname: string;
  /** Without the locale and the basePath, comparable with `usePage().path`. */
  path: string;
  searchParams: Record<string, string | string[]>;
}

export const pendingLocationOf = (address: string, pathOf: (href: string) => string): PendingLocation => {
  const url = new URL(address, "http://route.invalid");
  const href = `${url.pathname}${url.search}${url.hash}`;
  return { href, pathname: url.pathname, path: pathOf(href), searchParams: parseSearchParams(url.search) };
};
