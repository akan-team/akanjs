import { RouteDefinition, type RouteRender } from "akanjs/client";

export function argsKeyOf(
  routeRender: RouteRender,
  params: Record<string, string>,
  searchParams: Record<string, string | string[]>,
): string {
  return RouteDefinition.renderArgsKey(
    routeRender.render,
    { params, searchParams },
    { isPage: routeRender.kind === "page", paramNames: routeRender.paramNames },
  );
}

//? A query a layout reads is no other address: a shell drawn for one value stands until the next is drawn, as it does
//? within one entry. Dropped, it would take everything it holds with it.
export function placeKeyOf(
  routeRender: RouteRender,
  params: Record<string, string>,
  searchParams: Record<string, string | string[]>,
): string {
  return argsKeyOf(routeRender, params, routeRender.kind === "page" ? searchParams : {});
}

//? window.location.pathname is percent-encoded while a pushed href may arrive raw.
export function entryPathOf(pathname: string | undefined): string | undefined {
  if (!pathname) return pathname;
  return new URL(`http://localhost${pathname}`).pathname;
}
