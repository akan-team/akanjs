"use client";
import { csrLocation, Href, type Location, type PathRoute, type RouteGuide } from "akanjs/client";
import { isSameRouteSegment, parseSearchParams } from "akanjs/common";
import { useCallback, useRef } from "react";
import { decodeRouteParam } from "../common/routeConvention";
import { CsrStack } from "./CsrStack";
import { WebkitError } from "./webkitError";

interface UseLocationOptions {
  rootRouteGuide: RouteGuide;
}
const getPathSegments = (pathname: string) =>
  pathname
    .split("/")
    .filter((pathSegment) => !!pathSegment)
    .map((pathSegment) => `/${pathSegment}`);

const pathnameOf = (href: string) => Href.split(csrLocation.strip(href)).pathname;

//? `target` is null once the path leaves the guide; the not-found is the one of the deepest node it reached.
const reach = (root: RouteGuide, pathname: string) => {
  let target: RouteGuide | null = root;
  let notFoundRouteOf = root.notFoundRouteOf;
  for (const requested of getPathSegments(pathname)) {
    const parent: RouteGuide = target;
    const childrenSegments = Object.keys(parent.children);
    const pathSegment =
      childrenSegments.find((segment) => isSameRouteSegment(segment.slice(1), requested.slice(1))) ?? requested;
    const matchingPathSegment = childrenSegments.find((segment) => segment === pathSegment);
    const paramSegment = childrenSegments.find((segment) => segment.startsWith("/:"));
    const child = matchingPathSegment
      ? parent.children[pathSegment]
      : paramSegment && decodeRouteParam(pathSegment.slice(1)) !== null
        ? parent.children[paramSegment]
        : undefined;
    if (!child) {
      target = null;
      break;
    }
    target = child;
    notFoundRouteOf = child.notFoundRouteOf ?? notFoundRouteOf;
  }
  return { target, notFoundRouteOf };
};

export const useLocation = ({ rootRouteGuide }: UseLocationOptions) => {
  const routeGuide = useRef(rootRouteGuide);
  routeGuide.current = rootRouteGuide;
  //? For a prefetch, which asks about a page it may never visit: a path no page matches draws nothing and moves nothing.
  const findPage = useCallback(
    (href: string): PathRoute | null => reach(routeGuide.current, pathnameOf(href)).target?.pathRoute ?? null,
    [],
  );
  const getLocation = useCallback((href: string): Location => {
    const getPathRoute = (pathname: string): PathRoute => {
      //? A path no page matches draws the not-found of the deepest node it reached, under that node's layouts.
      const { target, notFoundRouteOf } = reach(routeGuide.current, pathname);
      if (target?.pathRoute) return target.pathRoute;
      if (notFoundRouteOf) return notFoundRouteOf(pathname);
      if (!target) throw new WebkitError("routeNotFound", `Not found: ${pathname}`);
      csrLocation.assign("/404");
      throw new WebkitError("routeNotFound", "404");
    };
    const getParams = (pathname: string, pathRoute: PathRoute) => {
      const pathSegments = getPathSegments(pathname);
      return pathRoute.pathSegments.reduce<{ [key: string]: string }>((params, pathSegment, idx) => {
        const param = pathSegment.startsWith("/:") ? decodeRouteParam(pathSegments[idx - 1].slice(1)) : null;
        if (param !== null) params[pathSegment.slice(2)] = param;
        return params;
      }, {});
    };
    const { pathname, search, hash } = Href.split(csrLocation.strip(href));
    const pathRoute = getPathRoute(pathname);
    const params = getParams(pathname, pathRoute);
    const searchParams = parseSearchParams(search);
    return { pathname, search, params, searchParams, pathRoute, hash, href, entryId: CsrStack.nextEntryId() };
  }, []);
  return { getLocation, findPage };
};
