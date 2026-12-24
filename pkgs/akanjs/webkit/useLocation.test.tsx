import "../test/registerDom";
import { beforeAll, describe, expect, test } from "bun:test";
import type { Location, PathRoute, RouteGuide } from "akanjs/client";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { setTestEnv } from "../ui/testHelpers.fixture";

let useLocation: typeof import("./useLocation").useLocation;

beforeAll(async () => {
  setTestEnv("uselocationtest");
  ({ useLocation } = await import("./useLocation"));
});

const pathRoute = { path: "/:lang/list", pathSegments: ["/", "/:lang", "/list"] } as unknown as PathRoute;
const rootRouteGuide: RouteGuide = {
  pathSegment: "/",
  children: {
    "/:lang": { pathSegment: "/:lang", children: { "/list": { pathSegment: "/list", pathRoute, children: {} } } },
  },
};

const probe = <Found,>(read: (found: ReturnType<typeof useLocation>) => Found, guide = rootRouteGuide) => {
  const seen: { found?: ReturnType<typeof useLocation> } = {};
  const Probe = () => {
    seen.found = useLocation({ rootRouteGuide: guide });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  try {
    return seen.found ? read(seen.found) : undefined;
  } finally {
    act(() => root.unmount());
  }
};

const locate = (href: string, guide = rootRouteGuide): Location | undefined =>
  probe(({ getLocation }) => getLocation(href), guide);

const notFoundRouteOf =
  (path: string, pathSegments: string[]) =>
  (pathname: string): PathRoute =>
    ({ path, pathSegments, pathname }) as unknown as PathRoute;

describe("useLocation", () => {
  test("finds the page a href names, and nothing for a path no page matches or that only a not-found would draw", () => {
    const guide: RouteGuide = {
      ...rootRouteGuide,
      notFoundRouteOf: notFoundRouteOf("/*", ["/", "/*"]),
    };

    expect(probe(({ findPage }) => findPage("/en/list?tag=a#top"), guide)).toBe(pathRoute);
    expect(probe(({ findPage }) => findPage("/en/list/1/edit"), guide)).toBeNull();
    expect(probe(({ findPage }) => findPage("/en"), guide)).toBeNull();
    expect(probe(({ findPage }) => findPage("/en/missing"))).toBeNull();
  });

  test("finds a page named in Korean or with a space from a link's text and from the address the browser made of it", () => {
    const about = { path: "/:lang/about us", pathSegments: ["/", "/:lang", "/about us"] } as unknown as PathRoute;
    const intro = { path: "/:lang/소개", pathSegments: ["/", "/:lang", "/소개"] } as unknown as PathRoute;
    const guide: RouteGuide = {
      pathSegment: "/",
      children: {
        "/:lang": {
          pathSegment: "/:lang",
          children: {
            "/about us": { pathSegment: "/about us", pathRoute: about, children: {} },
            "/소개": { pathSegment: "/소개", pathRoute: intro, children: {} },
          },
        },
      },
    };
    const pageAt = (href: string) => probe(({ findPage }) => findPage(href), guide);

    for (const href of ["/ko/소개", "/ko/%EC%86%8C%EA%B0%9C", "/ko/%ec%86%8c%ea%b0%9c?tab=1"])
      expect(pageAt(href)).toBe(intro);
    for (const href of ["/ko/about us", "/ko/about%20us"]) expect(pageAt(href)).toBe(about);
    expect(pageAt("/ko/%61bout%20us")).toBeNull();
    expect(locate("/ko/%EC%86%8C%EA%B0%9C", guide)?.params).toEqual({ lang: "ko" });
  });

  test("keeps every value of a repeated query key, an empty one included, in order", () => {
    const location = locate("/en/list?tag=&tag=b&sort=latest#top");

    expect(location?.params).toEqual({ lang: "en" });
    expect(location?.searchParams).toEqual({ tag: ["", "b"], sort: "latest" });
    expect(location?.hash).toBe("top");
  });

  test("keeps a query's later question marks, as the server's URL does", () => {
    const location = locate("/en/list?next=/x?y=1");

    expect(location?.search).toBe("next=/x?y=1");
    expect(location?.searchParams).toEqual({ next: "/x?y=1" });
  });

  test("draws the not-found of the deepest node a path reaches, with the params of the path down to it", () => {
    const guide: RouteGuide = {
      pathSegment: "/",
      children: {
        "/:lang": {
          pathSegment: "/:lang",
          notFoundRouteOf: notFoundRouteOf("/:lang/*", ["/", "/:lang", "/*"]),
          children: {
            "/list": {
              pathSegment: "/list",
              pathRoute,
              notFoundRouteOf: notFoundRouteOf("/:lang/list/*", ["/", "/:lang", "/list", "/*"]),
              children: {},
            },
          },
        },
      },
    };

    const deep = locate("/en/list/1/edit?tab=a", guide);
    expect(deep?.pathRoute).toMatchObject({ path: "/:lang/list/*", pathname: "/en/list/1/edit" });
    expect(deep?.params).toEqual({ lang: "en" });
    expect(deep?.searchParams).toEqual({ tab: "a" });
    expect(locate("/en/other", guide)?.pathRoute).toMatchObject({ path: "/:lang/*", pathname: "/en/other" });
    expect(locate("/en/list", guide)?.pathRoute).toBe(pathRoute);
  });

  test("still throws for a path no page matches when no not-found is known", () => {
    expect(() => locate("/en/other")).toThrow("Not found: /en/other");
  });
});
