import { describe, expect, mock, test } from "bun:test";
import type { PathRoute } from "akanjs/client";
import type { ReactNode } from "react";
import { isValidElement, Suspense } from "react";
import { renderToReadableStream } from "react-dom/server.browser";
import { layout, page } from "../../client/route/routeBuilders";
import { createRequestStore, requestStorage } from "../../fetch/requestStorage";
import { type AkanModalComponent, createOverridable, override, UiOverrideProvider } from "../../ui/UiOverride";
import { RouteLevelBoundary } from "../../webkit/RouteLevelBoundary";
import { createAkanRouteSegments, createAkanSegmentOutletKey } from "../shared/routeState";
import { RouteElementComposer } from "./routeElementComposer";
import { RouteTreeBuilder } from "./routeTreeBuilder";
import { AkanPressLoadingReference, AkanSegmentOutletReference } from "./rscSegmentOutletReference";

const outletReference = await import("./rscSegmentOutletReference");
const outletDrawnWithoutFlight = ({ children }: { children: ReactNode }) => children;
mock.module("./rscSegmentOutletReference", () => ({
  ...outletReference,
  AkanSegmentOutletReference: outletDrawnWithoutFlight,
}));

async function renderToText(node: ReactNode): Promise<string> {
  return new Response(await renderToReadableStream(node)).text();
}

const pageInput = ({ pathRoute, params }: NonNullable<ReturnType<typeof RouteTreeBuilder.match>>) => ({
  pathRoute,
  params,
  searchParams: {},
});

const passthroughModule = async () => ({ default: ({ children }: { children: ReactNode }) => children });
const passthroughLayout = async () => ({ default: layout().render(({ children }) => children) });

const buildDocsApiRoutes = (
  rootExports: Record<string, unknown> = {},
  extraModules: Record<string, typeof passthroughModule> = {},
) =>
  new RouteTreeBuilder({
    ...extraModules,
    "./__root_layout.tsx": async () => ({
      default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
      ...rootExports,
    }),
    "./docs/_layout.tsx": async () => ({
      default: layout().render(({ children }) => <section>docs:{children}</section>),
    }),
    "./docs/api.tsx": async () => ({ default: page().render(() => <article>api</article>) }),
  }).build();

function containsElementType(node: ReactNode, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((child) => containsElementType(child, type));
  if (!isValidElement(node)) return false;
  if (node.type === type) return true;
  const props = node.props as { children?: ReactNode; fallback?: ReactNode };
  return containsElementType(props.children, type) || containsElementType(props.fallback, type);
}

function levelsInside(node: ReactNode, boundary: unknown): boolean[] {
  if (Array.isArray(node)) return node.flatMap((child) => levelsInside(child, boundary));
  if (!isValidElement(node)) return [];
  const { children } = node.props as { children?: ReactNode };
  if (node.type !== Suspense) return levelsInside(children, boundary);
  const [first] = Array.isArray(children) ? children : [children];
  return [isValidElement(first) && first.type === boundary, ...levelsInside(children, boundary)];
}

function findElementProp(node: ReactNode, type: unknown, propName: string): unknown {
  if (Array.isArray(node)) {
    for (const child of node) {
      const value = findElementProp(child, type, propName);
      if (value !== undefined) return value;
    }
    return undefined;
  }
  if (!isValidElement(node)) return undefined;
  const props = node.props as { children?: ReactNode; fallback?: ReactNode; [key: string]: unknown };
  if (node.type === type) return props[propName];
  return findElementProp(props.children, type, propName) ?? findElementProp(props.fallback, type, propName);
}

const outletKeyOf = (pathRoute: PathRoute) =>
  createAkanSegmentOutletKey(
    createAkanRouteSegments(pathRoute).map(({ key }) => key),
    2,
  );

describe("RouteTreeBuilder implicit locale", () => {
  test("matches locale-prefixed routes", () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./foo.tsx": async () => ({ default: page().render(() => null) }),
    }).build();

    const matched = RouteTreeBuilder.match("/ko/foo", routes);
    expect(matched?.params).toEqual({ lang: "ko" });
    expect(matched?.pathRoute.path).toBe("/:lang/foo");
    expect(matched?.pathRoute.renderRootLayouts).toHaveLength(1);
  });

  test("matches no page for a first segment that is no locale, and draws its not-found in the default one", () => {
    const builder = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: () => null }),
      "./_index.tsx": async () => ({ default: () => null }),
    });
    const routes = builder.build();
    expect(RouteTreeBuilder.match("/ko", routes)?.params).toEqual({ lang: "ko" });
    expect(RouteTreeBuilder.match("/llms.txt", routes)).toBeNull();
    expect(RouteTreeBuilder.matchFallback("/llms.txt", builder.getFallbackRoutes())?.params).toEqual({ lang: "en" });
    expect(RouteTreeBuilder.matchFallback("/ko/nope", builder.getFallbackRoutes())?.params).toEqual({ lang: "ko" });
  });

  test("merges a basePath root's head over the app root's, keeping what the deeper one does not write", async () => {
    const prevBasePaths = process.env.AKAN_PUBLIC_BASE_PATHS;
    process.env.AKAN_PUBLIC_BASE_PATHS = "foo";
    try {
      const routes = new RouteTreeBuilder({
        "./__root_layout.tsx": async () => ({
          default: ({ children }: { children: ReactNode }) => children,
          head: (
            <>
              <title>Root</title>
              <link rel="manifest" href="/root.webmanifest" />
            </>
          ),
        }),
        "./foo/__root_layout.tsx": async () => ({
          default: ({ children }: { children: ReactNode }) => children,
          head: <title>Foo</title>,
        }),
        "./foo/bar.tsx": async () => ({ default: page().render(() => null) }),
        "./foo/baz.tsx": async () => ({
          default: page()
            .head(<meta name="description" content="Baz" />)
            .render(() => null),
        }),
      }).build();
      const bar = RouteTreeBuilder.match("/ko/foo/bar", routes);
      const baz = RouteTreeBuilder.match("/ko/foo/baz", routes);
      if (!bar || !baz) throw new Error("route did not match");

      const barHtml = await renderToText(await RouteElementComposer.resolveHead(pageInput(bar)));
      const bazHtml = await renderToText(await RouteElementComposer.resolveHead(pageInput(baz)));

      expect(barHtml).toContain("Foo</title>");
      expect(barHtml).not.toContain("Root</title>");
      expect(barHtml).toContain("/root.webmanifest");
      expect(bazHtml).toContain("Foo</title>");
      expect(bazHtml).toContain("/root.webmanifest");
      expect(bazHtml).toContain('content="Baz"');
    } finally {
      process.env.AKAN_PUBLIC_BASE_PATHS = prevBasePaths;
    }
  });

  test("renders without a head that throws, so the layout's own gate still answers; a redirect from a head routes", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        head: <title>Root</title>,
      }),
      "./org/_layout.tsx": async () => ({
        default: layout()
          .head(async () => {
            throw new Error("Access denied by guard: User");
          })
          .render(({ children }) => children),
      }),
      "./org/home.tsx": async () => ({ default: page().render(() => null) }),
      "./moved.tsx": async () => ({
        default: page()
          .head(() => {
            throw Object.assign(new Error("Redirect to /en/new"), { digest: "AKAN_REDIRECT" });
          })
          .render(() => null),
      }),
    }).build();
    const org = RouteTreeBuilder.match("/en/org/home", routes);
    const moved = RouteTreeBuilder.match("/en/moved", routes);
    if (!org || !moved) throw new Error("route did not match");

    expect(await renderToText(await RouteElementComposer.resolveHead(pageInput(org)))).toContain("Root</title>");
    await expect(RouteElementComposer.resolveHead(pageInput(moved))).rejects.toThrow("Redirect to /en/new");
  });

  test("allows wsConnect export on internal root layouts", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        head: "root",
        wsConnect: false,
      }),
      "./foo.tsx": async () => ({ default: page().render(() => null) }),
    }).build();
    const matched = RouteTreeBuilder.match("/ko/foo", routes);

    expect(matched && (await RouteElementComposer.resolveHead(pageInput(matched)))).toBe("root");
  });

  test("resolves SSR frame state from layout and page config chain", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        pageConfig: { safeArea: true, topInset: 48 },
      }),
      "./foo/_layout.tsx": async () => ({
        default: layout()
          .config({ bottomInset: 64 })
          .render(({ children }) => children),
      }),
      "./foo/detail.tsx": async () => ({
        default: page()
          .config({ topInset: 96, transition: "stack" })
          .render(() => null),
      }),
    }).build();
    const matched = RouteTreeBuilder.match("/ko/foo/detail", routes);
    if (!matched) throw new Error("route did not match");

    const resolved = await RouteElementComposer.resolveSsrFramePathRoute({ pathRoute: matched.pathRoute });

    expect(resolved.pageConfigChain).toHaveLength(3);
    expect(resolved.explicitPageConfigKeys).toMatchObject({ safeArea: true, topInset: true, bottomInset: true });
    expect(resolved.pageState).toMatchObject({
      topInset: 96,
      bottomInset: 64,
      topSafeArea: 0,
      bottomSafeArea: 0,
      transition: "stack",
    });
  });

  test("renders nothing when the generated internal root layout has no head", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        generateHead: () => null,
      }),
      "./foo.tsx": async () => ({ default: page().render(() => null) }),
    }).build();
    const matched = RouteTreeBuilder.match("/ko/foo", routes);
    if (!matched) throw new Error("route did not match");

    const head = await RouteElementComposer.resolveHead(pageInput(matched));

    await expect(renderToText(head)).resolves.toBe("");
  });

  test("merges heads root first, a deeper level taking over each tag it writes", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        head: (
          <>
            <title>Root</title>
            <link rel="icon" href="/root.ico" />
          </>
        ),
      }),
      "./docs/_layout.tsx": async () => ({
        default: layout()
          .head(
            <>
              <title>Docs Layout</title>
              <meta name="description" content="Docs layout description" />
            </>,
          )
          .render(({ children }) => children),
      }),
      "./docs/guide.tsx": async () => ({
        default: page()
          .head(<title>Guide</title>)
          .render(() => null),
      }),
      "./docs/reference.tsx": async () => ({
        default: page().render(() => null),
      }),
    }).build();
    const guide = RouteTreeBuilder.match("/ko/docs/guide", routes);
    const reference = RouteTreeBuilder.match("/ko/docs/reference", routes);
    if (!guide || !reference) throw new Error("route did not match");

    const guideHtml = await renderToText(await RouteElementComposer.resolveHead(pageInput(guide)));
    const referenceHtml = await renderToText(await RouteElementComposer.resolveHead(pageInput(reference)));

    expect(guideHtml).toContain("Guide</title>");
    expect(guideHtml).not.toContain("Docs Layout</title>");
    expect(guideHtml).toContain("Docs layout description");
    expect(guideHtml).toContain("/root.ico");
    expect(guideHtml.match(/<title>/g)).toHaveLength(1);
    expect(referenceHtml).toContain("Docs Layout</title>");
    expect(referenceHtml).not.toContain("Root</title>");
    expect(referenceHtml).toContain("Docs layout description");
    expect(referenceHtml).toContain("/root.ico");
  });

  test("keeps a layout's canonical and og:url off every page below it, which names its own URL or none", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => children,
        head: (
          <>
            <title>Root</title>
            <link rel="canonical" href="https://example.com" />
            <meta property="og:url" content="https://example.com" />
            <meta property="og:title" content="Root" />
          </>
        ),
      }),
      "./docs/guide.tsx": async () => ({
        default: page()
          .head(<title>Guide</title>)
          .render(() => null),
      }),
      "./docs/api.tsx": async () => ({
        default: page()
          .head(<link rel="canonical" href="https://example.com/docs/api" />)
          .render(() => null),
      }),
      "./about.tsx": async () => ({ default: page().render(() => null) }),
    }).build();
    const headHtml = async (pathname: string) => {
      const matched = RouteTreeBuilder.match(pathname, routes);
      if (!matched) throw new Error(`route did not match: ${pathname}`);
      return await renderToText(await RouteElementComposer.resolveHead(pageInput(matched)));
    };

    const guideHtml = await headHtml("/en/docs/guide");
    const apiHtml = await headHtml("/en/docs/api");
    const aboutHtml = await headHtml("/en/about");

    expect(guideHtml).toContain("Guide</title>");
    expect(guideHtml).toContain('content="Root"');
    expect(guideHtml).not.toContain("canonical");
    expect(guideHtml).not.toContain("og:url");
    expect(apiHtml).toContain('href="https://example.com/docs/api"');
    expect(apiHtml.match(/canonical/g)).toHaveLength(1);
    expect(apiHtml).not.toContain("og:url");
    expect(aboutHtml).toContain("Root</title>");
    expect(aboutHtml).not.toContain("canonical");
    expect(aboutHtml).not.toContain("og:url");
  });
  test("supports route groups and cached lazy modules", async () => {
    let loadCount = 0;
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./(marketing)/about.tsx": async () => {
        loadCount += 1;
        return {
          default: page()
            .head("about")
            .render(() => null),
        };
      },
    }).build();
    const matched = RouteTreeBuilder.match("/ko/about", routes);

    expect(matched?.pathRoute.path).toBe("/:lang/about");
    expect(matched && (await RouteElementComposer.resolveHead(pageInput(matched)))).toBe("about");
    expect(matched && (await RouteElementComposer.resolveHead(pageInput(matched)))).toBe("about");
    expect(loadCount).toBe(1);
    // The root layout loads too: its head is a level of the merge even when it writes none.
    expect(RouteTreeBuilder.getCacheStats()).toMatchObject({
      moduleCount: 2,
      loadedModuleCount: 2,
      cacheHits: 4,
      cacheMisses: 2,
    });
  });

  test("a head reads the texts its root layout brings, on the first request too", async () => {
    let title = "memo.name";
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => {
        await Bun.sleep(5);
        title = "Name";
        return await passthroughModule();
      },
      "./memo.tsx": async () => ({
        default: page()
          .head(() => title)
          .render(() => null),
      }),
    }).build();
    const matched = RouteTreeBuilder.match("/en/memo", routes);

    expect(matched && (await RouteElementComposer.resolveHeadLayers(pageInput(matched))).page).toBe("Name");
  });

  test("rejects duplicate route patterns and unsupported page exports", async () => {
    expect(() =>
      new RouteTreeBuilder({
        "./users/[id].tsx": async () => ({
          default: page()
            .param("id", String)
            .render(() => null),
        }),
        "./users/:id.tsx": async () => ({
          default: page()
            .param("id", String)
            .render(() => null),
        }),
      }).build(),
    ).toThrow();

    const routes = new RouteTreeBuilder({
      "./bad.tsx": async () => ({ default: page().render(() => null), loader: () => null }) as never,
    }).build();
    const matched = RouteTreeBuilder.match("/ko/bad", routes);

    await expect(matched && RouteElementComposer.resolveHead(pageInput(matched))).rejects.toThrow(
      "[route-convention] ./bad.tsx exports loader beside its page() chain",
    );
    await expect(matched && RouteElementComposer.resolveHead(pageInput(matched))).rejects.toMatchObject({
      code: "invalidRouteModule",
    });

    const routesWithBadFallback = new RouteTreeBuilder({
      "./bad-fallback.tsx": async () => ({ default: page().render(() => null), NotFound: () => null }) as never,
    }).build();
    const badFallback = RouteTreeBuilder.match("/ko/bad-fallback", routesWithBadFallback);
    await expect(badFallback && RouteElementComposer.resolveHead(pageInput(badFallback))).rejects.toThrow(
      "[route-convention] ./bad-fallback.tsx exports NotFound beside its page() chain",
    );

    const routesWithMetadata = new RouteTreeBuilder({
      "./with-metadata.tsx": async () => ({ default: page().render(() => null), metadata: { title: "x" } }) as never,
    }).build();
    const withMetadata = RouteTreeBuilder.match("/ko/with-metadata", routesWithMetadata);
    await expect(withMetadata && RouteElementComposer.resolveHead(pageInput(withMetadata))).rejects.toThrow(
      "[route-convention] ./with-metadata.tsx exports metadata beside its page() chain",
    );
  });

  test("hands every guard on the route the server request's in-app path, a layout's included", async () => {
    process.env.AKAN_PUBLIC_APP_NAME ??= "test";
    process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "akanjs.com";
    const paths: (string | undefined)[] = [];
    const routes = new RouteTreeBuilder({
      "./org/[orgId]/_layout.tsx": async () => ({
        default: layout()
          .param("orgId", String)
          .guard((_, { path }) => void paths.push(path))
          .render(({ children }) => children),
      }),
      "./org/[orgId]/resource/[resourceId]/checkin.tsx": async () => ({
        default: page()
          .param("orgId", String)
          .param("resourceId", String)
          .guard((_, { path }) => void paths.push(path))
          .render(() => <p>checkin</p>),
      }),
    }).build();
    const url = "https://site.test/en/org/a/resource/b/checkin?seat=3";
    const matched = RouteTreeBuilder.match(new URL(url).pathname, routes);
    if (!matched || !requestStorage) throw new Error("no route match or request storage");
    await requestStorage.run(createRequestStore(new Request(url)), () =>
      RouteElementComposer.admit({ pathRoute: matched.pathRoute, params: matched.params, searchParams: { seat: "3" } }),
    );
    expect(paths).toEqual(["/org/a/resource/b/checkin?seat=3", "/org/a/resource/b/checkin?seat=3"]);
  });

  test("draws a guard refusal's fallback from the layouts above the refusal alone, with no head", async () => {
    const drawn: string[] = [];
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
        NotFound: ({ pathname }: { pathname: string }) => <p>root missing {pathname}</p>,
      }),
      "./org/[orgId]/_layout.tsx": async () => ({
        default: layout()
          .param("orgId", String)
          .guard(({ orgId }) => {
            if (orgId !== "mine") throw Object.assign(new Error("Access denied"), { statusCode: 403 });
          })
          .head(({ orgId }) => <title>{`org ${orgId}`}</title>)
          .notFound(() => <p>org missing</p>)
          .render(({ orgId, children }) => {
            drawn.push(orgId);
            return (
              <section>
                org {orgId} sidebar:{children}
              </section>
            );
          }),
      }),
      "./org/[orgId]/home.tsx": async () => ({
        default: page()
          .param("orgId", String)
          .render(() => <p>home</p>),
      }),
    }).build();
    const matched = RouteTreeBuilder.match("/en/org/other/home", routes);
    if (!matched) throw new Error("route did not match");
    const refusal = await RouteElementComposer.admit({
      pathRoute: matched.pathRoute,
      params: matched.params,
      searchParams: {},
    }).catch((error: unknown) => error);
    const route = RouteElementComposer.fallbackRouteOf(matched.pathRoute, refusal);
    expect("resolveHead" in route).toBe(false);
    const html = await renderToText(
      await RouteElementComposer.composeFallback({
        kind: "not-found",
        route,
        params: matched.params,
        searchParams: {},
        pathname: "/en/org/other/home",
      }),
    );
    expect(html).toContain("root missing");
    expect(html).not.toContain("sidebar");
    expect(html).not.toContain("org missing");
    expect(drawn).toEqual([]);
    expect(RouteElementComposer.fallbackRouteOf(matched.pathRoute, new Error("not a guard's"))).toBe(matched.pathRoute);
  });

  test("lets an unmatched path show a guarded layout's not-found only to a visitor its guard lets in", async () => {
    const session = { member: false, signedIn: true };
    const builder = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
        NotFound: () => <p>root missing</p>,
      }),
      "./org/[orgId]/_layout.tsx": async () => ({
        default: layout()
          .param("orgId", String)
          .guard(() => {
            if (!session.signedIn) throw Object.assign(new Error("to /signin"), { digest: "AKAN_REDIRECT" });
            if (!session.member) throw "not a member";
          })
          .notFound(() => <p>org missing</p>)
          .render(({ children }) => <section>org sidebar:{children}</section>),
      }),
      "./org/[orgId]/home.tsx": async () => ({ default: page().render(() => <p>home</p>) }),
    });
    builder.build();
    const unmatched = RouteTreeBuilder.matchFallback("/en/org/o1/no/such", builder.getFallbackRoutes());
    if (!unmatched) throw new Error("no fallback matched");
    const fallbackOf = () =>
      RouteElementComposer.admittedFallbackOf(unmatched.fallbackRoute, { params: unmatched.params, searchParams: {} });
    const drawn = async (route: Awaited<ReturnType<typeof fallbackOf>>) =>
      await renderToText(
        await RouteElementComposer.composeFallback({
          kind: "not-found",
          route,
          params: unmatched.params,
          searchParams: {},
          pathname: "/en/org/o1/no/such",
        }),
      );

    const refused = await drawn(await fallbackOf());
    expect(refused).toContain("root missing");
    expect(refused).not.toContain("org");

    session.member = true;
    expect(await drawn(await fallbackOf())).toContain("org missing");

    session.signedIn = false;
    await expect(fallbackOf()).rejects.toMatchObject({ digest: "AKAN_REDIRECT" });
  });

  test("composes nearest layout NotFound and Error fallbacks", async () => {
    const builder = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({
        default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
        NotFound: ({ pathname }: { pathname: string }) => <p>root missing {pathname}</p>,
      }),
      "./docs/_layout.tsx": async () => ({
        default: layout()
          .notFound(({ pathname, params }) => (
            <p>
              docs missing {params.lang}:{pathname}
            </p>
          ))
          .error(({ error }) => <p>docs error {error instanceof Error ? error.message : "unknown"}</p>)
          .render(({ children }) => <section>docs:{children}</section>),
      }),
      "./docs/guide.tsx": async () => ({ default: page().render(() => <article>guide</article>) }),
    });
    const routes = builder.build();
    const matched = RouteTreeBuilder.match("/ko/docs/guide", routes);
    if (!matched) throw new Error("route did not match");

    const notFound = await RouteElementComposer.composeFallback({
      kind: "not-found",
      route: matched.pathRoute,
      params: matched.params,
      searchParams: {},
      pathname: "/ko/docs/guide",
    });
    const error = await RouteElementComposer.composeFallback({
      kind: "error",
      route: matched.pathRoute,
      params: matched.params,
      searchParams: {},
      pathname: "/ko/docs/guide",
      error: new Error("boom"),
    });

    const notFoundHtml = await renderToText(notFound);
    const errorHtml = await renderToText(error);
    expect(notFoundHtml).toContain("root:");
    expect(notFoundHtml).toContain("docs:");
    expect(notFoundHtml).toContain("docs missing");
    expect(notFoundHtml).toContain("/ko/docs/guide");
    expect(errorHtml).toContain("docs error");
    expect(errorHtml).toContain("boom");

    const unmatched = RouteTreeBuilder.matchFallback("/ko/docs/missing/path", builder.getFallbackRoutes());
    expect(unmatched?.fallbackRoute.path).toBe("/:lang/docs");
    const unmatchedNotFound =
      unmatched &&
      (await RouteElementComposer.composeFallback({
        kind: "not-found",
        route: unmatched.fallbackRoute,
        params: unmatched.params,
        searchParams: {},
        pathname: "/ko/docs/missing/path",
      }));
    const unmatchedHtml = await renderToText(unmatchedNotFound);
    expect(unmatchedHtml).toContain("docs missing");
    expect(unmatchedHtml).toContain("/ko/docs/missing/path");
  });

  test("composes route suffix renders", async () => {
    const matched = RouteTreeBuilder.match("/ko/docs/api", buildDocsApiRoutes());
    if (!matched) throw new Error("route did not match");

    const suffix = RouteElementComposer.composeSuffix({ ...pageInput(matched), patchStartIndex: 2 });
    const invalidSuffix = RouteElementComposer.composeSuffix({ ...pageInput(matched), patchStartIndex: 99 });

    expect(await renderToText(suffix)).toContain("api");
    expect(await renderToText(suffix)).not.toContain("docs:");
    expect(invalidSuffix).toBeNull();
  });

  test("wraps full page renders in a segment outlet without wrapping suffix renders", () => {
    const matched = RouteTreeBuilder.match("/ko/docs/api", buildDocsApiRoutes());
    if (!matched) throw new Error("route did not match");

    const full = RouteElementComposer.compose(pageInput(matched));
    const suffix = RouteElementComposer.composeSuffix({ ...pageInput(matched), patchStartIndex: 2 });

    expect(findElementProp(full, AkanSegmentOutletReference, "segmentKey")).toBe(outletKeyOf(matched.pathRoute));
    expect(containsElementType(suffix, AkanSegmentOutletReference)).toBe(false);
  });
});

describe("the names of a route's layouts", () => {
  const routes = new RouteTreeBuilder({
    "./__root_layout.tsx": passthroughModule,
    "./(work)/__root_layout.tsx": passthroughModule,
    "./(work)/room/[roomId].tsx": async () => ({
      default: page()
        .param("roomId", String)
        .render(() => null),
    }),
    "./(work)/hall.tsx": async () => ({ default: page().render(() => null) }),
    "./(guest)/__root_layout.tsx": passthroughModule,
    "./(guest)/room.tsx": async () => ({ default: page().render(() => null) }),
  } as never).build();
  const layoutsOf = (pathname: string) => {
    const matched = RouteTreeBuilder.match(pathname, routes);
    if (!matched) throw new Error(`route did not match: ${pathname}`);
    return createAkanRouteSegments(matched.pathRoute)
      .slice(0, -1)
      .map(({ key }) => key);
  };

  test("are the same on every page under them, whatever the first word of its address", () => {
    expect(layoutsOf("/en/room/a")).toHaveLength(2);
    expect(layoutsOf("/en/room/a")).toEqual(layoutsOf("/en/hall"));
  });

  test("differ between two groups at one address, and tell the browser nothing of the app's files", () => {
    const [root, guest] = layoutsOf("/en/room");
    expect(layoutsOf("/en/room/a")[0]).toBe(root ?? "");
    expect(layoutsOf("/en/room/a")[1]).not.toBe(guest ?? "");
    expect(layoutsOf("/en/room/a").join()).not.toContain("work");
  });
});

describe("a page's .loading(…, { atPress })", () => {
  const chatPage = (option?: { atPress: boolean | { delayMs: number } }) => async () => ({
    default: page()
      .param("channelId", String)
      .loading(() => <i>channel loading</i>, option)
      .render(({ channelId }) => <article>{channelId}</article>),
  });
  const buildChatRoutes = (option?: { atPress: boolean | { delayMs: number } }) =>
    new RouteTreeBuilder({
      "./__root_layout.tsx": passthroughModule,
      "./chat/_layout.tsx": passthroughLayout,
      "./chat/[channelId].tsx": chatPage(option),
      "./chat/new.tsx": async () => ({ default: page().render(() => <article>new</article>) }),
      "./[section]/archive.tsx": async () => ({
        default: page()
          .param("section", String)
          .render(() => <article>archive</article>),
      }),
      "./mail/[mailId].tsx": async () => ({
        default: page()
          .param("mailId", String)
          .render(() => <article>mail</article>),
      }),
    } as never).build();
  const composed = async (option?: { atPress: boolean | { delayMs: number } }, suffix = false) => {
    const matched = RouteTreeBuilder.match("/en/chat/a", buildChatRoutes(option));
    if (!matched) throw new Error("route did not match");
    const pathRoute = await RouteElementComposer.resolveSsrFramePathRoute({ pathRoute: matched.pathRoute });
    await RouteElementComposer.resolveSuffixLoadings(pathRoute, 0);
    const input = { pathRoute, params: matched.params, searchParams: {}, navKey: "/en/chat/a" };
    return suffix
      ? RouteElementComposer.composeSuffix({ ...input, patchStartIndex: 2 })
      : RouteElementComposer.compose(input);
  };

  test("a route names the pages matched ahead of it that take some of its paths, and a route they miss names none", () => {
    const routes = buildChatRoutes();
    const shadowsOf = (path: string) => routes.find((route) => route.path === path)?.shadowedBy;
    expect(shadowsOf("/:lang/chat/:channelId")).toEqual(["/:lang/chat/new"]);
    expect(shadowsOf("/:lang/:section/archive")).toEqual(["/:lang/chat/:channelId", "/:lang/mail/:mailId"]);
    expect(shadowsOf("/:lang/mail/:mailId")).toBeUndefined();
    expect(shadowsOf("/:lang/chat/new")).toBeUndefined();
  });

  test("puts the press reader inside the page's boundary, with the route's pattern, its shadows and the delay", async () => {
    const element = await composed({ atPress: { delayMs: 80 } });
    expect(containsElementType(element, AkanPressLoadingReference)).toBe(true);
    expect(findElementProp(element, AkanPressLoadingReference, "pattern")).toBe("/:lang/chat/:channelId");
    expect(findElementProp(element, AkanPressLoadingReference, "shadowedBy")).toEqual(["/:lang/chat/new"]);
    expect(findElementProp(element, AkanPressLoadingReference, "delayMs")).toBe(80);
    expect(containsElementType(await composed({ atPress: true }, true), AkanPressLoadingReference)).toBe(true);
  });

  test("a page that does not opt in carries no press reader", async () => {
    expect(containsElementType(await composed(), AkanPressLoadingReference)).toBe(false);
    expect(containsElementType(await composed({ atPress: false }), AkanPressLoadingReference)).toBe(false);
  });
});

describe("RouteElementComposer level boundary", () => {
  const resolved = async (
    rootExports: Record<string, unknown> = {},
    extraModules: Record<string, typeof passthroughModule> = {},
  ) => {
    const matched = RouteTreeBuilder.match("/ko/docs/api", buildDocsApiRoutes(rootExports, extraModules));
    if (!matched) throw new Error("route did not match");
    return { ...pageInput(matched), pathRoute: await RouteElementComposer.resolveSsrFramePathRoute(matched) };
  };

  test("bounds each level below the root layout that exports the boundary, with the same markup", async () => {
    const bounded = await resolved({ LevelBoundary: RouteLevelBoundary });
    const full = RouteElementComposer.compose(bounded);
    expect(levelsInside(full, RouteLevelBoundary)).toEqual([false, true, true]);
    expect(await renderToText(full)).toBe(await renderToText(RouteElementComposer.compose(await resolved())));
  });

  test("bounds no level above the root layout, whose System.Provider starts the router a retry needs", async () => {
    const bounded = await resolved({ LevelBoundary: RouteLevelBoundary }, { "./_overrides.tsx": passthroughModule });
    const suffixFrom = (patchStartIndex: number) =>
      levelsInside(RouteElementComposer.composeSuffix({ ...bounded, patchStartIndex }), RouteLevelBoundary);

    expect(levelsInside(RouteElementComposer.compose(bounded), RouteLevelBoundary)).toEqual([false, false, true, true]);
    expect(suffixFrom(0)).toEqual([false, false, true, true]);
    expect(suffixFrom(1)).toEqual([false, true, true]);
    expect(suffixFrom(2)).toEqual([true, true]);
  });

  test("bounds the fallback a layout draws, and no level above the root layout", async () => {
    const bounded = await resolved(
      { LevelBoundary: RouteLevelBoundary, NotFound: () => <p>missing</p>, Error: () => <p>failed</p> },
      { "./_overrides.tsx": passthroughModule },
    );
    for (const kind of ["not-found", "error"] as const) {
      const fallback = await RouteElementComposer.composeFallback({
        kind,
        route: bounded.pathRoute,
        params: bounded.params,
        searchParams: {},
        pathname: "/ko/docs/api",
      });
      expect(levelsInside(fallback, RouteLevelBoundary)).toEqual([false, false, true]);
    }
  });

  test("keeps the segment outlet of a partial commit and bounds each level of the patch it fills", async () => {
    const bounded = await resolved({ LevelBoundary: RouteLevelBoundary });
    const full = RouteElementComposer.compose(bounded);
    const suffix = RouteElementComposer.composeSuffix({ ...bounded, patchStartIndex: 2 });

    expect(findElementProp(full, AkanSegmentOutletReference, "segmentKey")).toBe(outletKeyOf(bounded.pathRoute));
    expect(levelsInside(full, RouteLevelBoundary)).toEqual([false, true, true]);
    expect(containsElementType(suffix, AkanSegmentOutletReference)).toBe(false);
    expect(levelsInside(suffix, RouteLevelBoundary)).toEqual([true]);
  });
});

describe("RouteTreeBuilder _overrides", () => {
  const DefaultModal: AkanModalComponent = ({ title }) => <div data-skin="default">{title}</div>;
  const BrandModal: AkanModalComponent = ({ title }) => <div data-skin="brand">{title}</div>;
  const InnerModal: AkanModalComponent = ({ title }) => <div data-skin="inner">{title}</div>;
  const Widget = createOverridable("Modal", DefaultModal);

  // Mirrors the generated "use client" wrapper: its default mounts UiOverrideProvider with the manifest's slot map.
  const overridesWrapperModule = (slots: { Modal: AkanModalComponent }) => {
    const value = override(slots);
    return {
      default: ({ children }: { children?: ReactNode }) => (
        <UiOverrideProvider value={value}>{children}</UiOverrideProvider>
      ),
    };
  };

  const buildOverrideTree = () =>
    new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./_overrides.tsx": async () => overridesWrapperModule({ Modal: BrandModal }),
      "./foo.tsx": async () => ({
        default: page().render(() => <Widget open onCancel={() => {}} title="FOO" />),
      }),
      "./(admin)/_overrides.tsx": async () => overridesWrapperModule({ Modal: InnerModal }),
      "./(admin)/panel.tsx": async () => ({
        default: page().render(() => <Widget open onCancel={() => {}} title="PANEL" />),
      }),
    }).build();

  async function renderMatched(routes: ReturnType<typeof buildOverrideTree>, pathname: string): Promise<string> {
    const matched = RouteTreeBuilder.match(pathname, routes);
    if (!matched) throw new Error(`route did not match: ${pathname}`);
    return renderToText(RouteElementComposer.compose(pageInput(matched)));
  }

  test("a root _overrides.tsx activates the override for the whole subtree", async () => {
    const html = await renderMatched(buildOverrideTree(), "/ko/foo");
    expect(html).toContain('data-skin="brand"');
    expect(html).not.toContain('data-skin="default"');
    expect(html).toContain("FOO");
  });

  test("a nested _overrides.tsx wins over an ancestor (closest scope wins)", async () => {
    const html = await renderMatched(buildOverrideTree(), "/ko/panel");
    expect(html).toContain('data-skin="inner"');
    expect(html).not.toContain('data-skin="brand"');
    expect(html).toContain("PANEL");
  });

  // Assert the resolved skin, not provider presence: in the regression the provider existed, inside the root layout.
  const shellLayoutModule = (title: string) => ({
    default: ({ children }: { children: ReactNode }) => (
      <>
        <Widget onCancel={() => {}} open title={title} />
        {children}
      </>
    ),
  });

  test("a root layout's own UI resolves through the manifest, not past it", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => shellLayoutModule("SHELL"),
      "./_overrides.tsx": async () => overridesWrapperModule({ Modal: BrandModal }),
      "./foo.tsx": async () => ({ default: page().render(() => null) }),
    }).build();
    const html = await renderMatched(routes, "/ko/foo");
    expect(html).toContain("SHELL");
    expect(html).toContain('data-skin="brand"');
    expect(html).not.toContain('data-skin="default"');
  });

  test("crossing a nested _overrides.tsx keeps every render above it, so only the new branch remounts", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => shellLayoutModule("SHELL"),
      "./_overrides.tsx": async () => overridesWrapperModule({ Modal: BrandModal }),
      "./(ws)/_layout.tsx": passthroughLayout,
      "./(ws)/chat.tsx": async () => ({
        default: page().render(() => <Widget open onCancel={() => {}} title="CHAT" />),
      }),
      "./(ws)/pageBlock/_overrides.tsx": async () => overridesWrapperModule({ Modal: InnerModal }),
      "./(ws)/pageBlock/edit.tsx": async () => ({
        default: page().render(() => <Widget open onCancel={() => {}} title="EDIT" />),
      }),
    }).build();
    const stackOf = (pathname: string) => {
      const matched = RouteTreeBuilder.match(pathname, routes);
      if (!matched) throw new Error(`route did not match: ${pathname}`);
      return [...matched.pathRoute.renderRootLayouts, ...matched.pathRoute.renderLayouts];
    };
    const chatStack = stackOf("/ko/chat");
    const editStack = stackOf("/ko/pageBlock/edit");
    expect(editStack.slice(0, chatStack.length)).toEqual(chatStack);
    expect(editStack).toHaveLength(chatStack.length + 1);

    const chatHtml = await renderMatched(routes, "/ko/chat");
    expect(chatHtml).toContain('data-skin="brand"');
    expect(chatHtml).not.toContain('data-skin="inner"');
    const editHtml = await renderMatched(routes, "/ko/pageBlock/edit");
    expect(editHtml).toMatch(/data-skin="brand">SHELL/);
    expect(editHtml).toMatch(/data-skin="inner">EDIT/);
  });

  test("a route-group layout is a root layout too, and its UI resolves the same way", async () => {
    const routes = new RouteTreeBuilder({
      "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
      "./_overrides.tsx": async () => overridesWrapperModule({ Modal: BrandModal }),
      "./(canvas)/_layout.tsx": async () => ({ default: layout().render(shellLayoutModule("CANVAS").default) }),
      "./(canvas)/board.tsx": async () => ({ default: page().render(() => null) }),
    }).build();
    const html = await renderMatched(routes, "/ko/board");
    expect(html).toContain("CANVAS");
    expect(html).toContain('data-skin="brand"');
    expect(html).not.toContain('data-skin="default"');
  });
});
