import { afterEach, describe, expect, test } from "bun:test";
import { requestStorage } from "akanjs/fetch";
import { configureTestEnv } from "akanjs/test";
import { layout, page, rootLayout } from "../../client/route/routeBuilders";
import { router } from "../../client/router";
import { type PagesContext, RouteTreeBuilder } from "./routeTreeBuilder";
import { RscPublicRoutes } from "./rscPublicRoutes";

configureTestEnv();

const patienceMs = RscPublicRoutes.patienceMs;

afterEach(() => {
  RscPublicRoutes.patienceMs = patienceMs;
});

const listOf = async (pages: PagesContext) => {
  const routes = new RouteTreeBuilder({
    "./__root_layout.tsx": async () =>
      rootLayout()
        .render(({ children }) => children)
        .toRouteModule(),
    ...pages,
  }).build();
  const listed = await new RscPublicRoutes({
    routes: () => routes,
    run: async (request, fn) => await (requestStorage ? requestStorage.run(request, fn) : fn()),
    defaultLocale: () => "en",
  }).list();
  return listed.sort();
};

const blank = page().render(() => null);

describe("RscPublicRoutes", () => {
  test("lists the pages a visitor with no session can open, whatever their guards ask of others", async () => {
    const signedIn = () => router.redirect("/signin");
    expect(
      await listOf({
        "./_index.tsx": async () => ({ default: blank }),
        "./about.tsx": async () => ({ default: blank }),
        "./user/[name].tsx": async () => ({
          default: page()
            .param("name", String)
            .render(() => null),
        }),
        "./signin.tsx": async () => ({
          default: page()
            .guard(() => undefined)
            .render(() => null),
        }),
        "./(member)/_layout.tsx": async () => ({
          default: layout()
            .guard(signedIn)
            .render(({ children }) => children),
        }),
        "./(member)/home.tsx": async () => ({ default: blank }),
        "./closed.tsx": async () => ({
          default: page()
            .guard(signedIn)
            .render(() => null),
        }),
        "./broken.tsx": async () => ({
          default: page()
            .guard(() => {
              throw new Error("no verdict");
            })
            .render(() => null),
        }),
      }),
    ).toEqual(["/:lang", "/:lang/about", "/:lang/signin"]);
  });

  test("leaves out a page whose own or whose layout's head keeps it from an index, or whose head moves on", async () => {
    const noindex = <meta name="robots" content="noindex, follow" />;
    const headed = (head: Parameters<ReturnType<typeof page>["head"]>[0]) =>
      page()
        .head(head)
        .render(() => null);
    expect(
      await listOf({
        "./hidden.tsx": async () => ({ default: headed(noindex) }),
        "./computed.tsx": async () => ({ default: headed(async () => <meta name="robots" content="none" />) }),
        "./moved.tsx": async () => ({ default: headed(() => router.redirect("/about") as never) }),
        "./draft/_layout.tsx": async () => ({
          default: layout()
            .head(noindex)
            .render(({ children }) => children),
        }),
        "./draft/one.tsx": async () => ({ default: blank }),
        "./draft/open.tsx": async () => ({ default: headed(<meta name="robots" content="index" />) }),
      }),
    ).toEqual(["/:lang/draft/open"]);
  });

  test("does not wait for a page that gives no answer", async () => {
    RscPublicRoutes.patienceMs = 20;
    expect(
      await listOf({
        "./about.tsx": async () => ({ default: blank }),
        "./stuck.tsx": async () => ({
          default: page()
            .guard(() => new Promise<void>(() => undefined))
            .render(() => null),
        }),
      }),
    ).toEqual(["/:lang/about"]);
  });
});
