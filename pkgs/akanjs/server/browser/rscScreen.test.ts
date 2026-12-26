import "../../test/registerDom";
import { beforeEach, describe, expect, test } from "bun:test";
import type { AkanRouterStateV1 } from "../shared/routeState";
import { createAkanSegmentCacheTree, createRscNavigationCacheNode } from "./rscNavigationState";
import { RscScreen } from "./rscScreen";
import type { RscThenable } from "./rscThenable";

const routerStateOf = (route: string): AkanRouterStateV1 => ({
  version: 1,
  href: `https://app.test${route}`,
  routeId: route,
  segments: [
    { key: "root", path: "/", kind: "root-layout" },
    { key: `page:${route}`, path: route, kind: "page" },
  ],
});
const pageOf = (route: string) =>
  createRscNavigationCacheNode<RscThenable>({
    href: `https://app.test${route}`,
    thenable: Promise.resolve(route) as RscThenable,
    routerState: routerStateOf(route),
  });
const patchOf = (route: string) => {
  const tree = createAkanSegmentCacheTree(pageOf(route));
  if (!tree) throw new Error("a page with levels has a tree");
  return { tree, patchedNode: { ...tree, routerState: routerStateOf(route) } };
};
const newest = { routerState: { routeId: "/b" }, base: { href: "https://app.test/a" } };

describe("the page on screen", () => {
  let screen: RscScreen;
  beforeEach(() => {
    screen = new RscScreen(pageOf("/a"), false);
  });

  test("has no newer layouts than its own where the server drew it just now", () => {
    expect(screen.left).toBeNull();
    screen.showPatch(patchOf("/b"), { fromMemory: false });
    expect(screen.frame).toMatchObject(newest);
    expect(screen).toMatchObject({ left: null, isPatched: true, routeId: "/b" });
    screen.showPage(pageOf("/c"), { fromMemory: false });
    expect(screen).toMatchObject({ left: null, isPatched: false, routeId: "/c" });
  });

  test("keeps the layouts it went over where it came from memory, through any number of such pages", () => {
    screen.showPatch(patchOf("/b"), { fromMemory: false });
    screen.showPage(pageOf("/old"), { fromMemory: true });
    expect(screen.left).toMatchObject(newest);
    screen.showPatch(patchOf("/older"), { fromMemory: true });
    expect(screen.left).toMatchObject(newest);
    expect(screen.frame).toMatchObject({ routerState: { routeId: "/older" }, base: { href: "https://app.test/old" } });
    screen.showPatch(patchOf("/new"), { fromMemory: false });
    expect(screen.left).toBeNull();
  });

  test("does not bring back layouts forgotten before it was laid", () => {
    screen.forgetLayouts();
    screen.showPage(pageOf("/old"), { fromMemory: true });
    expect(screen.left).toBeNull();
    screen.showPatch(patchOf("/older"), { fromMemory: true });
    screen.forgetLayouts();
    expect(screen).toMatchObject({ left: null, frame: null });
  });

  test("lays nothing over a page that was not found", () => {
    screen.showNotFound();
    expect(screen).toMatchObject({ frame: null, left: null, base: null, isPatched: false, isNotFound: true });
    expect(screen.routeId).toBeNull();
    screen.showPage(pageOf("/b"), { fromMemory: true });
    expect(screen).toMatchObject({ left: null, isNotFound: false });
  });
});
