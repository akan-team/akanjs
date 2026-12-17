import { beforeAll, describe, expect, test } from "bun:test";
import { enumOf, ID, Int } from "akanjs/base";
import { parseAkanI18nEnv } from "akanjs/common";
import { RenderScope, requestStorage } from "akanjs/fetch";
import { setTestEnv } from "../../store/store.fixture";
import type { LayoutModule, PageModule, PageProps } from "../csrTypes";
import { AkanNotFoundError } from "../router";
import { ScreenBreakpoint } from "../screenBreakpoint";
import { Translator } from "../translator";
import { RouteDefinition, routeLoadingAtPressMarker } from "./RouteDefinition";
import { assertGuardOnChain, isRouteDefinition, resolveRouteModule } from "./resolveRouteModule";
import { RouteArgError, RouteArgPending } from "./routeArgs";
import { layout, page, rootLayout } from "./routeBuilders";

class Period extends enumOf("routeTestPeriod", ["day", "month"] as const) {}

const props = (params: Record<string, string>, searchParams: Record<string, string | string[]> = {}): PageProps => ({
  params,
  searchParams,
});
// `ID` refuses anything but a document id, so the fixture carries a real-looking one.
const pid = "507f1f77bcf86cd799439011";

describe("page() chain", () => {
  test("unfolds into the module shape every loader reads, with typed arguments", async () => {
    const seen: unknown[] = [];
    const definition = page()
      .param("projectId", ID)
      .search("page", Int)
      .search("tags", [String])
      .search("period", Period)
      .config({ transition: "stack" })
      .head(({ projectId }) => `head:${projectId}`)
      .loading(({ projectId }) => `loading:${projectId}`)
      .render(async (args) => {
        seen.push(args);
        return `page:${args.projectId}:${args.page ?? "-"}:${(args.tags ?? []).join("|")}:${args.period ?? "-"}`;
      });
    const { module, definition: resolved } = resolveRouteModule(
      { default: definition } as never,
      "./p/[projectId].tsx",
      {
        kind: "page",
        pattern: "/:lang/p/:projectId",
      },
    );
    expect(resolved).toBe(definition);
    const mod = module as PageModule;
    expect(mod.pageConfig).toEqual({ transition: "stack" });
    expect(mod.head).toBeUndefined();
    expect(await mod.generateHead?.(props({ projectId: pid, lang: "en" }))).toBe(`head:${pid}`);
    expect(mod.Loading?.({ params: { projectId: pid } })).toBe(`loading:${pid}`);
    expect(await mod.default?.(props({ projectId: pid, lang: "en" }, { page: "3", tags: "a", period: "day" }))).toBe(
      `page:${pid}:3:a:day`,
    );
    expect(await mod.default?.(props({ projectId: pid }, { tags: ["a", "b"] }))).toBe(`page:${pid}:-:a|b:-`);
    expect(seen[0]).toEqual({ lang: "en", projectId: pid, page: 3, tags: ["a"], period: "day" });
  });

  test("hands the locale segment to every stage as lang, and refuses a stage that declares it", async () => {
    const mod = page()
      .head(({ lang }) => `head:${lang}`)
      .loading(({ lang }) => `loading:${lang}`)
      .render(({ lang }) => `page:${lang}`)
      .toRouteModule();
    expect(await mod.default?.(props({ lang: "ko" }))).toBe("page:ko");
    expect(await mod.generateHead?.(props({ lang: "ko" }))).toBe("head:ko");
    expect(mod.Loading?.({ params: {} })).toBe(`loading:${parseAkanI18nEnv().defaultLocale}`);
    // @ts-expect-error every route receives lang
    expect(() => page().param("lang", String)).toThrow('receives "lang" on every route');
    expect(() => layout().search("lang", String)).toThrow('receives "lang" on every route');
  });

  test("keeps its render function across unfoldings until a stage changes, so a module swap re-renders only its own layer", () => {
    const definition = page().search("id", String);
    const first = definition.render(({ id }) => `a:${id}`).toRouteModule().default;
    expect(definition.toRouteModule().default).toBe(first);
    expect(definition.render(({ id }) => `b:${id}`).toRouteModule().default).not.toBe(first);
  });

  test("answers not-found for a path value the type refuses and drops a bad search value", async () => {
    const mod = page()
      .param("count", Int)
      .search("period", Period)
      .render(({ count, period }) => `${count}:${period ?? "-"}`)
      .toRouteModule();
    expect(await mod.default?.(props({ count: "3" }, { period: "year" }))).toBe("3:-");
    await expect(mod.default?.(props({ count: "three" }))).rejects.toBeInstanceOf(AkanNotFoundError);
  });

  test("is strict about a prompt's arguments: comma-separated lists, refusals by name", () => {
    const definition = page()
      .param("projectId", ID)
      .search("statuses", [String])
      .search("period", Period)
      .render(() => null);
    expect(
      definition.resolveArgs(
        { params: { projectId: pid }, searchParams: { statuses: "open, done,,late" } },
        { strict: true },
      ),
    ).toEqual({ projectId: pid, statuses: ["open", "done", "late"] });
    expect(() => definition.resolveArgs({ params: {}, searchParams: {} }, { strict: true })).toThrow(
      'Missing required argument "projectId".',
    );
    expect(() =>
      definition.resolveArgs({ params: { projectId: pid }, searchParams: { period: "year" } }, { strict: true }),
    ).toThrow(RouteArgError);
    expect(() =>
      definition.resolveArgs({ params: { projectId: pid }, searchParams: { period: "year" } }, { strict: true }),
    ).toThrow('Invalid argument "period": expected one of day, month.');
  });

  test("publishes a prompt from its own declaration, lists marked comma-separated", () => {
    const definition = page()
      .param("projectId", ID, { desc: "The project to brief." })
      .search("statuses", [String], { desc: "Ticket statuses to include." })
      .search("period", Period)
      .prompt("briefProjectTickets", "Brief the ticket board of one project.")
      .render(() => null);
    expect(definition.promptMeta).toEqual({
      name: "briefProjectTickets",
      description: "Brief the ticket board of one project.",
      arguments: [
        { name: "projectId", description: "The project to brief.", required: true },
        { name: "statuses", description: "Ticket statuses to include. Comma-separated list.", required: false },
        { name: "period", required: false },
      ],
    });
    expect(page().render(() => null).promptMeta).toBeUndefined();
    expect(() => page().prompt("has space", "x")).toThrow("must match");
    expect(() => page().prompt("ok", "  ")).toThrow("needs a description");
  });

  test("names a declared param the path lacks, and a path segment the page did not declare", () => {
    expect(() =>
      resolveRouteModule(
        {
          default: page()
            .param("orgId", ID)
            .render(() => null),
        } as never,
        "./org/_index.tsx",
        {
          kind: "page",
          pattern: "/:lang/org",
        },
      ),
    ).toThrow('declares .param("orgId") but no [orgId] segment is in its path');
    expect(() =>
      resolveRouteModule({ default: page().render(() => null) } as never, "./org/[orgId]/_index.tsx", {
        kind: "page",
        pattern: "/:lang/org/:orgId",
      }),
    ).toThrow('sits under [orgId] but declares no .param("orgId")');
    expect(() =>
      resolveRouteModule(
        { default: layout().render(({ children }) => children) } as never,
        "./org/[orgId]/_layout.tsx",
        {
          kind: "layout",
          pattern: "/:lang/org/:orgId",
        },
      ),
    ).not.toThrow();
  });

  test("refuses a chain beside named exports, in the wrong file kind, or without .render()", () => {
    const chain = page().render(() => null);
    expect(() => resolveRouteModule({ default: chain, pageConfig: {} } as never, "./a.tsx")).toThrow(
      "exports pageConfig beside its page() chain",
    );
    expect(() => resolveRouteModule({ default: chain } as never, "./_layout.tsx", { kind: "layout" })).toThrow(
      "is a layout file but exports page()",
    );
    expect(() =>
      resolveRouteModule({ default: layout().render(() => null) } as never, "./a.tsx", { kind: "page" }),
    ).toThrow("is a page file but exports layout()");
    expect(() => resolveRouteModule({ default: page() } as never, "./a.tsx")).toThrow("ends with .render()");
    expect(() => page().param("id", ID).param("id", ID)).toThrow('declares "id" twice');
  });

  test("passes a legacy module through untouched", () => {
    const legacy = { default: () => null, pageConfig: { transition: "fade" as const } };
    const resolved = resolveRouteModule(legacy as never, "./legacy.tsx", { kind: "page" });
    expect(resolved.module).toBe(legacy as never);
    expect(resolved.definition).toBeUndefined();
    expect(isRouteDefinition(legacy.default)).toBe(false);
  });

  test("refuses a guard beside a legacy default, and keeps a chain's", () => {
    const guard = async () => undefined;
    const chain = resolveRouteModule(
      {
        default: page()
          .guard(guard)
          .render(() => null),
      } as never,
      "./a.tsx",
    );
    expect(assertGuardOnChain("./a.tsx", chain)).toBe(chain);
    const legacy = resolveRouteModule({ default: () => null, guard } as never, "./a.tsx");
    expect(() => assertGuardOnChain("./a.tsx", legacy)).toThrow("exports guard beside a legacy default");
    const unguarded = resolveRouteModule({ default: () => null } as never, "./a.tsx");
    expect(assertGuardOnChain("./a.tsx", unguarded)).toBe(unguarded);
  });
});

describe(".breakpoint() stage", () => {
  beforeAll(() => {
    setTestEnv("breakpointtest");
  });
  const at = async <Value>(breakpoint: string, read: () => Promise<Value>) => {
    if (!requestStorage) throw new Error("no request storage on this runtime");
    const headers = { cookie: `${ScreenBreakpoint.cookie}=${breakpoint}` };
    return await requestStorage.run(new Request("https://example.test/en", { headers }), read);
  };
  test("hands a page whether its breakpoint applies, and says what its render reads for whoever watches", async () => {
    const mod = page()
      .search("channel", String)
      .breakpoint("md")
      .breakpoint("xl")
      .render(({ channel, md, xl }) => `${channel ?? "-"}:${md}:${xl}`)
      .toRouteModule() as PageModule;
    const wide = await at("lg", async () => [
      await mod.default?.(props({ lang: "en" }, { channel: "a" })),
      ScreenBreakpoint.drawnOf(mod.default),
    ]);
    expect(wide).toEqual(["a:true:false", { md: true, xl: false }]);
    const narrow = await at("base", async () => [
      await mod.default?.(props({ lang: "en" })),
      ScreenBreakpoint.drawnOf(mod.default),
    ]);
    expect(narrow).toEqual(["-:false:false", { md: false, xl: false }]);
  });

  test("hands a layout the same, and a route that declared none has nothing to watch", async () => {
    const shell = layout()
      .breakpoint("md")
      .render(({ md, children }) => (md ? children : null))
      .toRouteModule() as LayoutModule;
    expect(await at("md", async () => await shell.default?.({ ...props({ lang: "en" }), children: "page" }))).toBe(
      "page",
    );
    expect(
      await at("sm", async () => await shell.default?.({ ...props({ lang: "en" }), children: "page" })),
    ).toBeNull();
    const plain = page()
      .search("tab", String)
      .render(() => "plain")
      .toRouteModule() as PageModule;
    expect(ScreenBreakpoint.drawnOf(plain.default)).toBeNull();
    expect(ScreenBreakpoint.drawnOf(async () => null)).toBeNull();
  });

  test("is no argument of the page's prompt, keeps the render key, and takes a name once", () => {
    const definition = page()
      .search("tab", String)
      .breakpoint("md")
      .prompt("inbox", "Open the inbox.")
      .render(() => null);
    expect(definition.promptMeta?.arguments).toEqual([{ name: "tab", required: false }]);
    const { default: render } = definition.toRouteModule() as PageModule;
    const key = RouteDefinition.renderArgsKey(render, props({ lang: "en" }, { tab: "a" }), { isPage: true });
    expect(key).toBe(JSON.stringify(["en", "a", null]));
    expect(() => page().breakpoint("md").breakpoint("md")).toThrow('declares "md" twice');
    expect(() => page().search("md", String).breakpoint("md")).toThrow('declares "md" twice');
  });
});

describe("layout() and rootLayout() chains", () => {
  test("hand children through and carry the layout-only stages", async () => {
    const notFound = () => "nf";
    const mod = layout()
      .notFound(notFound)
      .render(({ lang, children }) => ["wrap", lang, children])
      .toRouteModule() as LayoutModule;
    expect(await mod.default?.({ params: { lang: "ko" }, searchParams: {}, children: "inner" })).toEqual([
      "wrap",
      "ko",
      "inner",
    ]);
    expect(await mod.NotFound?.({ params: { lang: "ko" }, searchParams: {}, pathname: "/ko/x" })).toBe("nf");
    expect(mod.Error).toBeUndefined();
  });

  test("a root layout carries what only the generated root layout reads", () => {
    const fonts = [{ name: "sans", default: true, paths: [] }];
    const mod = rootLayout()
      .fonts(fonts as never)
      .theme("dark")
      .wsConnect(false)
      .head("head")
      .render(({ children }) => children)
      .toRouteModule() as LayoutModule;
    expect(mod.fonts).toBe(fonts as never);
    expect(mod.theme).toBe("dark");
    expect(mod.wsConnect).toBe(false);
    expect(mod.reconnect).toBeUndefined();
    expect(mod.head).toBe("head");
    expect(
      resolveRouteModule({ default: rootLayout().render(() => null) } as never, "./_layout.tsx", { kind: "layout" })
        .definition?.kind,
    ).toBe("rootLayout");
  });
});

describe(".guard() stage", () => {
  test("is declared once per route, so every check runs from one guard", () => {
    expect(() =>
      page()
        .guard(() => undefined)
        .guard(() => undefined),
    ).toThrow("page() declares .guard() twice");
    expect(() =>
      layout()
        .guard(() => undefined)
        .guard(() => undefined),
    ).toThrow("layout() declares .guard() twice");
    expect(
      page()
        .render(() => null)
        .toRouteModule().guard,
    ).toBeUndefined();
  });

  test("hands the guard the route's typed arguments and lang, and a layout's no children", async () => {
    const seen: unknown[] = [];
    const pageModule = page()
      .param("projectId", ID)
      .search("page", Int)
      .guard((args) => {
        seen.push(args);
      })
      .render(() => null)
      .toRouteModule();
    await pageModule.guard?.({ params: { lang: "ko", projectId: pid }, searchParams: { page: "2" } });
    const rootModule = rootLayout()
      .guard(async (args) => {
        seen.push(args);
      })
      .render(({ children }) => children)
      .toRouteModule();
    await rootModule.guard?.({ params: { lang: "en" }, searchParams: {} });
    expect(seen).toEqual([{ lang: "ko", projectId: pid, page: 2 }, { lang: "en" }]);
  });

  test("hands the guard the requested path as a second argument, which no declared arg can shadow", async () => {
    process.env.AKAN_PUBLIC_APP_NAME ??= "test";
    process.env.AKAN_PUBLIC_REPO_NAME ??= "akanjs";
    process.env.AKAN_PUBLIC_SERVE_DOMAIN ??= "akanjs.com";
    const seen: unknown[] = [];
    const mod = layout()
      .param("path", String)
      .guard((args, { path }) => {
        seen.push([args, path]);
      })
      .render(({ children }) => children)
      .toRouteModule();
    await mod.guard?.({ params: { lang: "en", path: "p" }, searchParams: {}, path: "/org/a/checkin?seat=3" });
    await mod.guard?.({ params: { lang: "en", path: "p" }, searchParams: {} });
    await mod.guard?.({ params: { lang: "en" }, searchParams: {}, path: "/org/a", listing: true });
    expect(seen).toEqual([
      [{ lang: "en", path: "p" }, "/org/a/checkin?seat=3"],
      [{ lang: "en", path: "p" }, undefined],
      [{ lang: "en" }, undefined],
    ]);
  });

  test("answers not-found for a path value the type refuses, before the guard runs", async () => {
    let ran = false;
    const mod = page()
      .param("projectId", ID)
      .guard(() => {
        ran = true;
      })
      .render(() => null)
      .toRouteModule();
    await expect(mod.guard?.({ params: { projectId: "nope" }, searchParams: {} })).rejects.toBeInstanceOf(
      AkanNotFoundError,
    );
    expect(ran).toBe(false);
  });

  test("while MCP lists the screen, refuses the read of a declared argument and keeps lang", async () => {
    const reads: string[] = [];
    const listing = { params: { lang: "ko" }, searchParams: {}, listing: true };
    const byArgument = page()
      .param("projectId", ID)
      .guard(({ projectId }) => {
        reads.push(projectId);
      })
      .render(() => null)
      .toRouteModule();
    const pending = await byArgument.guard?.(listing).catch((error: unknown) => error);
    expect(pending).toBeInstanceOf(RouteArgPending);
    expect((pending as RouteArgPending).digest).toBe("AKAN_ROUTE_ARG_PENDING");
    const byLang = page()
      .param("projectId", ID)
      .guard(({ lang }) => {
        reads.push(lang);
      })
      .render(() => null)
      .toRouteModule();
    await byLang.guard?.(listing);
    expect(reads).toEqual(["ko"]);
  });
});

describe("the render path a chain's render reads", () => {
  //? A CSR screen sets its path only around the route's synchronous part, which `usePage()` in the render reads.
  const renderAt = (route: unknown, routeProps: object) =>
    Translator.renderAt("/en/pushed", () => (route as (props: object) => Promise<unknown>)(routeProps));

  test("is the screen's own for a page and a layout, and for a page whose apps load first", async () => {
    const seen: Record<string, string | undefined> = {};
    const plain = page().render(() => {
      seen.page = Translator.getRenderPath();
      return null;
    });
    const wrapping = layout().render(({ children }) => {
      seen.layout = Translator.getRenderPath();
      return children;
    });
    const withApp = page()
      .app("showPushed", "Show the pushed screen.", async () => {
        await Promise.resolve();
        return "app";
      })
      .render(({ showPushed }) => {
        seen.withApp = Translator.getRenderPath();
        return showPushed;
      });
    await renderAt(plain.toRouteModule().default, props({ lang: "en" }));
    await renderAt(wrapping.toRouteModule().default, { ...props({ lang: "en" }), children: null });
    expect(await renderAt(withApp.toRouteModule().default, props({ lang: "en" }))).toBe("app");
    expect(seen).toEqual({ page: "/en/pushed", layout: "/en/pushed", withApp: "/en/pushed" });
    expect(Translator.getRenderPath()).toBeUndefined();
  });
});

describe(".loading(…, { atPress })", () => {
  const delayOf = (mod: PageModule) =>
    (mod.Loading as { [routeLoadingAtPressMarker]?: number } | undefined)?.[routeLoadingAtPressMarker];
  const chain = (option?: Parameters<ReturnType<typeof page>["loading"]>[1]) =>
    page()
      .loading(() => "loading", option)
      .render(() => "page")
      .toRouteModule();

  test("marks the page's Loading with the delay, 150 ms when it names none, and nothing without the option", () => {
    expect(delayOf(chain())).toBeUndefined();
    expect(delayOf(chain({ atPress: false }))).toBeUndefined();
    expect(delayOf(chain({ atPress: true }))).toBe(150);
    expect(delayOf(chain({ atPress: { delayMs: 0 } }))).toBe(0);
    expect(chain({ atPress: true }).Loading?.({ params: {} })).toBe("loading");
  });

  test("refuses the option on a layout, and a delay that is not a time", () => {
    expect(() => layout().loading(() => null, { atPress: true })).toThrow("layout() takes no .loading(…, { atPress })");
    expect(() => rootLayout().loading(() => null, { atPress: true })).toThrow("takes no .loading(…, { atPress })");
    expect(() => page().loading(() => null, { atPress: { delayMs: -1 } })).toThrow("delayMs of 0 or more, not -1");
    expect(() => page().loading(() => null, { atPress: { delayMs: Number.NaN } })).toThrow("delayMs of 0 or more");
  });
});

describe("the render scope a chain's stages run in", () => {
  test("marks the head, the loading, the guard and the render, and nothing beside them", async () => {
    const seen: Record<string, boolean> = {};
    const mod = page()
      .head(() => {
        seen.head = RenderScope.active();
        return null;
      })
      .loading(() => {
        seen.loading = RenderScope.active();
        return null;
      })
      .guard(() => {
        seen.guard = RenderScope.active();
      })
      .render(() => {
        seen.render = RenderScope.active();
        return null;
      })
      .toRouteModule();
    await mod.generateHead?.(props({ lang: "en" }));
    (mod.Loading as unknown as (props: PageProps) => unknown)(props({ lang: "en" }));
    await mod.guard?.(props({ lang: "en" }));
    await (mod.default as unknown as (props: PageProps) => Promise<unknown>)(props({ lang: "en" }));
    expect(seen).toEqual({ head: true, loading: true, guard: true, render: true });
    expect(RenderScope.active()).toBe(false);
  });
});

describe("RouteDefinition.renderArgsKey", () => {
  const keyOf = (render: unknown, args: PageProps, option: { isPage: boolean; paramNames?: string[] }) =>
    RouteDefinition.renderArgsKey(render, args, option);

  test("a chain's render changes with its declared args and lang, and with nothing else", () => {
    const { default: render } = page()
      .param("projectId", ID)
      .search("tab", String)
      .render(() => null)
      .toRouteModule() as PageModule;
    const base = keyOf(render, props({ lang: "en", projectId: pid }, { tab: "a", utm: "x" }), { isPage: true });
    expect(keyOf(render, props({ lang: "en", projectId: pid }, { tab: "a", utm: "y" }), { isPage: true })).toBe(base);
    expect(keyOf(render, props({ lang: "en", projectId: pid }, { tab: "b" }), { isPage: true })).not.toBe(base);
    expect(keyOf(render, props({ lang: "ko", projectId: pid }, { tab: "a" }), { isPage: true })).not.toBe(base);
  });

  test("a chain layout that declares nothing keeps its output across pages and queries", () => {
    const { default: render } = layout()
      .render(({ children }) => children)
      .toRouteModule() as LayoutModule;
    expect(keyOf(render, props({ lang: "en", id: "1" }, { q: "1" }), { isPage: false })).toBe(
      keyOf(render, props({ lang: "en", id: "2" }, { q: "2" }), { isPage: false }),
    );
  });

  test("a wrapper handed a chain layout's args changes with the query that layout declares, and a plain one's with none", () => {
    const { default: render } = layout()
      .search("board", String)
      .render(({ children }) => children)
      .toRouteModule() as LayoutModule;
    const wrapperOf = (inner: unknown) => {
      const wrapper = async () => null;
      RouteDefinition.carryArgs(wrapper, inner);
      return (search: Record<string, string>) => keyOf(wrapper, props({ lang: "en" }, search), { isPage: false });
    };
    const chained = wrapperOf(render);
    expect(chained({ board: "calendar" })).not.toBe(chained({}));
    expect(chained({ board: "calendar", utm: "x" })).toBe(chained({ board: "calendar" }));
    for (const plain of [async () => null, undefined]) {
      const legacy = wrapperOf(plain);
      expect(legacy({ board: "calendar" })).toBe(legacy({}));
    }
  });

  test("a legacy page reads every search value; a legacy layout reads only the params of its own path", () => {
    const legacy = async () => null;
    const page1 = keyOf(legacy, props({ lang: "en" }, { q: "1" }), { isPage: true });
    expect(keyOf(legacy, props({ lang: "en" }, { q: "2" }), { isPage: true })).not.toBe(page1);
    const layoutKey = (params: Record<string, string>, search: Record<string, string>) =>
      keyOf(legacy, props(params, search), { isPage: false, paramNames: ["lang", "orgId"] });
    expect(layoutKey({ lang: "en", orgId: "o1", id: "1" }, { q: "1" })).toBe(
      layoutKey({ lang: "en", orgId: "o1", id: "2" }, { q: "2" }),
    );
    expect(layoutKey({ lang: "en", orgId: "o2", id: "1" }, {})).not.toBe(
      layoutKey({ lang: "en", orgId: "o1", id: "1" }, {}),
    );
  });
});
