import { describe, expect, test } from "bun:test";
import { type CsrPageType, type CsrStackEntry, defaultPageState, layout, type RouteRender } from "akanjs/client";
import { CsrKeptLayout } from "./CsrKeptLayout";

const layoutOf = (keep = false, paramNames: string[] = []): RouteRender => ({
  kind: "layout",
  render: (({ children }: { children: unknown }) => children) as never,
  paramNames,
  ...(keep ? { keep: true } : {}),
});
const entryOf = (
  key: string,
  pageType: CsrPageType,
  renderLayouts: RouteRender[],
  {
    transition = "none",
    params = {},
    searchParams = {},
  }: { transition?: "none" | "stack"; params?: Record<string, string>; searchParams?: Record<string, string> } = {},
): CsrStackEntry =>
  ({
    key,
    pageType,
    zIndex: 0,
    location: {
      href: `/en/${key}`,
      pathname: `/en/${key}`,
      params,
      searchParams,
      pathRoute: {
        path: `/:lang/${key}`,
        pathSegments: [],
        pageState: { ...defaultPageState, transition },
        renderRootLayouts: [],
        renderLayouts,
        renderPage: { kind: "page", render: (() => null) as never },
      },
    },
  }) as unknown as CsrStackEntry;
const shapeOf = (entries: CsrStackEntry[], from = 0): unknown[] =>
  CsrKeptLayout.nodesOf(entries, from).map((node) =>
    node.kind === "page"
      ? node.lead.key
      : { until: node.until, lead: node.lead.key, under: shapeOf(node.entries, node.until) },
  );

describe("the entries a layout that keeps is drawn once for", () => {
  test("are the pages under it that turn in place, led by the one on screen", () => {
    const shell = [layoutOf(), layoutOf(true)];
    const entries = [
      entryOf("a", "cached", shell),
      entryOf("b", "current", shell),
      entryOf("c", "pending", shell),
      entryOf("elsewhere", "cached", [layoutOf()]),
    ];

    expect(shapeOf(entries)).toEqual([{ until: 2, lead: "b", under: ["a", "b", "c"] }, "elsewhere"]);
  });

  test("leave out a page that moves in, which keeps a chain of its own", () => {
    const shell = [layoutOf(true)];
    const entries = [entryOf("tab", "prev", shell), entryOf("pushed", "current", shell, { transition: "stack" })];

    expect(shapeOf(entries)).toEqual([{ until: 1, lead: "tab", under: ["tab"] }, "pushed"]);
  });

  test("are apart when the layout reads a param they differ in, or was drawn for the account that left", () => {
    const shell = [layoutOf(true, ["orgId"])];
    const entries = [
      entryOf("one", "current", shell, { params: { orgId: "1" } }),
      entryOf("two", "cached", shell, { params: { orgId: "2" } }),
      { ...entryOf("left", "cached", shell, { params: { orgId: "1" } }), key: "3:left" },
    ];

    expect(shapeOf(entries)).toEqual([
      { until: 1, lead: "one", under: ["one"] },
      { until: 1, lead: "two", under: ["two"] },
      { until: 1, lead: "3:left", under: ["3:left"] },
    ]);
  });

  test("stay under one instance when they differ in a query the layout declares, led by the one on screen", () => {
    const declared = layout()
      .search("app", String)
      .render(({ children }) => children)
      .toRouteModule().default;
    const shell: RouteRender[] = [{ kind: "layout", keep: true, render: declared as never }];
    const entries = [
      entryOf("chat", "cached", shell, { searchParams: { app: "calendar" } }),
      entryOf("work", "current", shell),
      entryOf("docs", "pending", shell, { searchParams: { app: "wiki" } }),
    ];

    expect(shapeOf(entries)).toEqual([{ until: 1, lead: "work", under: ["chat", "work", "docs"] }]);
  });

  test("nest: a layout that keeps under another has an instance per instance of the one above", () => {
    const [user, home, org] = [layoutOf(true), layoutOf(true), layoutOf()];
    const entries = [
      entryOf("chat", "cached", [user, home]),
      entryOf("org", "current", [user, org]),
      entryOf("work", "cached", [user, home]),
    ];

    expect(shapeOf(entries)).toEqual([
      { until: 1, lead: "org", under: [{ until: 2, lead: "chat", under: ["chat", "work"] }, "org"] },
    ]);
    expect(CsrKeptLayout.keptOf(entries).map(({ until, lead }) => [until, lead.key])).toEqual([
      [1, "org"],
      [2, "chat"],
    ]);
  });
});
