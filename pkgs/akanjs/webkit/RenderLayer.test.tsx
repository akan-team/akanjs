import "../test/registerDom";
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  csrLocation,
  layout,
  type Location,
  page,
  type PageActivity,
  pageActivityContext,
  pathContext,
  router,
  type RouteRender,
  Translator,
} from "akanjs/client";
import { Err, Logger } from "akanjs/common";
import { act, Activity, type ReactNode, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ServerOrigin } from "../base/serverOrigin";
import * as identity from "../client/sessionIdentity";
import { CsrGuards } from "./CsrGuards";
import { CsrLinkOpening } from "./CsrLinkOpening";
import { CsrRefresh } from "./csrRefresh";
import { RenderLayer } from "./RenderLayer";
import { RouteRun } from "./RouteRun";

class UnreachableErr extends Error {
  readonly error = "base.error.serverUnreachable";
  constructor() {
    super("base.error.serverUnreachable");
  }
}

beforeAll(() => {
  process.env.AKAN_PUBLIC_APP_NAME = "test";
  process.env.AKAN_PUBLIC_REPO_NAME = "akanjs";
  process.env.AKAN_PUBLIC_SERVE_DOMAIN = "akanjs.com";
});

let mounted: { root: Root; container: HTMLElement } | null = null;
const mount = async (renders: RouteRender[]) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  await act(async () => {
    root.render(<RenderLayer renders={renders} index={0} params={{}} searchParams={{}} />);
  });
  return container;
};

const layoutOf = (render: (props: { children: ReactNode }) => ReactNode, isAsync = false): RouteRender => ({
  kind: "layout",
  isAsync,
  render: (isAsync ? async (props: { children: ReactNode }) => render(props) : render) as RouteRender["render"],
});
const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

afterEach(async () => {
  if (!mounted) return;
  const { root, container } = mounted;
  await act(async () => root.unmount());
  container.remove();
  mounted = null;
});

const routerOf = () => {
  const replaced: string[] = [];
  router.init({
    type: "csr",
    lang: "en",
    router: {
      ...RouteRun.routerHooks,
      push: () => undefined,
      replace: (href) => void replaced.push(href),
      back: () => undefined,
      refresh: () => undefined,
    },
  });
  return replaced;
};

interface Shown {
  activity?: PageActivity;
  entryId?: string;
  params?: Record<string, string>;
  searchParams?: Record<string, string>;
  isStrict?: boolean;
}
//? Draws the layers of one stack entry as the CSR stack does: parked pages sit in a hidden `<Activity>`.
const stackOf = (renders: RouteRender[], pathRoute: { path: string }) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  const show = async ({
    activity = "current",
    entryId = "e1",
    params = { lang: "en" },
    searchParams = {},
    isStrict = false,
  }: Shown) => {
    const search = new URLSearchParams(searchParams).toString();
    const location = {
      href: `/en${pathRoute.path}${search ? `?${search}` : ""}`,
      entryId,
      pathname: `/en${pathRoute.path}`,
      params,
      searchParams,
      pathRoute,
    };
    const tree = (
      <Activity mode={activity === "hidden" ? "hidden" : "visible"}>
        <pageActivityContext.Provider value={{ activity, focused: activity === "current" }}>
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={renders} index={0} params={params} searchParams={searchParams} />
          </pathContext.Provider>
        </pageActivityContext.Provider>
      </Activity>
    );
    await act(async () => root.render(isStrict ? <StrictMode>{tree}</StrictMode> : tree));
    await settle();
  };
  return { container, show };
};
const refreshAt = async (pathRoute: { path: string }, entryId = "e1", scope: "all" | "page" = "all") => {
  const pathname = `/en${pathRoute.path}`;
  const location = {
    href: pathname,
    entryId,
    pathname,
    search: "",
    hash: "",
    params: { lang: "en" },
    searchParams: {},
  };
  await act(async () => CsrRefresh.request({ ...location, pathRoute } as never, scope));
  await settle();
};
const guardedLayoutOf = (guard: () => void): RouteRender => {
  const shell = layout()
    .guard(guard)
    .render(({ children }) => <main>{children}</main>)
    .toRouteModule();
  return { kind: "layout", isAsync: true, render: shell.default as never, guard: shell.guard };
};

describe("RenderLayer", () => {
  test("a page that declared a breakpoint is drawn for the screen and asks again when the screen crosses it", async () => {
    const original = window.matchMedia;
    const listeners = new Set<() => void>();
    let isWide = false;
    window.matchMedia = ((query: string) => ({
      media: query,
      get matches() {
        return isWide && query === "(width >= 48rem)";
      },
      addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
    })) as unknown as typeof window.matchMedia;
    const refreshed: unknown[] = [];
    const idle = () => undefined;
    router.init({
      type: "csr",
      lang: "en",
      router: { push: idle, replace: idle, back: idle, refresh: (options) => void refreshed.push(options) },
    });
    const inbox = page()
      .breakpoint("md")
      .render(({ md }) => <p>{md ? "list and conversation" : "list"}</p>)
      .toRouteModule();
    const inboxRender: RouteRender = { kind: "page", isAsync: true, render: inbox.default as never };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [], renderPage: inboxRender };
    const { container, show } = stackOf([inboxRender], pathRoute);
    try {
      await show({});
      expect(container.textContent).toBe("list");
      expect(refreshed).toEqual([]);

      isWide = true;
      await act(async () => {
        for (const listener of [...listeners]) listener();
      });
      await settle();
      expect(refreshed).toEqual([{ scope: "page" }]);
      await refreshAt(pathRoute, "e1", "page");
      expect(container.textContent).toBe("list and conversation");
      expect(refreshed).toHaveLength(1);
    } finally {
      window.matchMedia = original;
    }
  });

  test("a page whose render cannot reach the server says so and renders again on retry", async () => {
    let calls = 0;
    const page: RouteRender = {
      kind: "page",
      isAsync: true,
      render: async () => {
        calls += 1;
        if (calls === 1) throw new UnreachableErr();
        return <main>loaded</main>;
      },
    };
    const container = await mount([page]);
    await settle();

    expect(container.querySelector("[role=alert]")?.textContent).toContain("base.error.serverUnreachable");
    const retry = container.querySelector("button");
    expect(retry).not.toBeNull();

    await act(async () => retry?.click());
    await settle();

    expect(calls).toBe(2);
    expect(container.querySelector("[role=alert]")).toBeNull();
    expect(container.textContent).toBe("loaded");
  });

  test("hands each chain render and loading fallback the path of the entry it draws, encoded as the URL is", async () => {
    const seen: Record<string, string | undefined> = {};
    const tabs = layoutOf(({ children }) => {
      seen.layout = Translator.getRenderPath();
      return <div>{children}</div>;
    }, true);
    const header: RouteRender = {
      ...layoutOf(({ children }) => <section>{children}</section>, true),
      Loading: () => {
        seen.loading = Translator.getRenderPath();
        return null;
      },
    };
    const tag: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        seen.page = Translator.getRenderPath();
        return <p>tag</p>;
      }) as RouteRender["render"],
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    const location = {
      pathname: "/ko/tag/한글",
      pathRoute: { path: "/tag/:name", renderRootLayouts: [], renderLayouts: [], renderPage: tag },
    };
    await act(async () => {
      root.render(
        <pathContext.Provider value={{ location } as never}>
          <RenderLayer renders={[tabs, header, tag]} index={0} params={{ name: "한글" }} searchParams={{}} />
        </pathContext.Provider>,
      );
    });
    await settle();

    expect(container.textContent).toBe("tag");
    const encoded = "/ko/tag/%ED%95%9C%EA%B8%80";
    expect(seen).toEqual({ layout: encoded, loading: encoded, page: encoded });
    expect(Translator.getRenderPath()).toBeUndefined();
  });

  test("hands a guard the path and search of the location it draws", async () => {
    const paths: (string | undefined)[] = [];
    const notes: RouteRender = {
      kind: "page",
      isAsync: true,
      guard: async ({ path }) => void paths.push(path),
      render: (async () => <p>notes</p>) as RouteRender["render"],
    };
    const location = {
      pathname: "/en/notes",
      search: "seat=3",
      params: { lang: "en" },
      searchParams: { seat: "3" },
      pathRoute: { path: "/notes", renderRootLayouts: [], renderLayouts: [], renderPage: notes },
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    await act(async () => {
      root.render(
        <pathContext.Provider value={{ location } as never}>
          <RenderLayer renders={[notes]} index={0} params={location.params} searchParams={location.searchParams} />
        </pathContext.Provider>,
      );
    });
    await settle();
    expect(paths).toEqual(["/notes?seat=3"]);
  });

  test("draws a page only once its route guards admit the visitor, and nothing while they send them elsewhere", async () => {
    const replaced: string[] = [];
    router.init({
      type: "csr",
      lang: "en",
      router: {
        ...RouteRun.routerHooks,
        push: () => undefined,
        replace: (href) => void replaced.push(href),
        back: () => undefined,
        refresh: () => undefined,
      },
    });
    const trail: string[] = [];
    const session = { isSignedIn: false };
    const notes: RouteRender = {
      kind: "page",
      isAsync: true,
      guard: async () => {
        trail.push("guard");
        if (!session.isSignedIn) router.replace("/signin");
      },
      render: (async () => {
        trail.push("render");
        return <p>notes</p>;
      }) as RouteRender["render"],
    };
    const shell = layoutOf(({ children }) => <main>{children}</main>, true);
    const visit = async () => {
      if (mounted) {
        const { root, container } = mounted;
        await act(async () => root.unmount());
        container.remove();
      }
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      mounted = { root, container };
      const location = {
        pathname: "/en/notes",
        params: {},
        searchParams: {},
        pathRoute: { path: "/notes", renderRootLayouts: [], renderLayouts: [shell], renderPage: notes },
      };
      await act(async () => {
        root.render(
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={[shell, notes]} index={0} params={{}} searchParams={{}} />
          </pathContext.Provider>,
        );
      });
      await settle();
      return container;
    };

    expect((await visit()).textContent).toBe("");
    expect(trail).toEqual(["guard"]);
    expect(replaced).toEqual(["/en/signin"]);

    session.isSignedIn = true;
    trail.length = 0;
    expect((await visit()).textContent).toBe("notes");
    expect(trail).toEqual(["guard", "render"]);
  });

  test("draws the page once a guard moves the router within its own route, under a layout that reads none of it", async () => {
    const replaced: string[] = [];
    router.init({
      type: "csr",
      lang: "en",
      router: {
        ...RouteRun.routerHooks,
        push: () => undefined,
        replace: (href) => void replaced.push(href),
        back: () => undefined,
        refresh: () => undefined,
      },
    });
    const notes: RouteRender = {
      kind: "page",
      isAsync: true,
      paramNames: [],
      guard: async ({ searchParams }) => {
        if (!searchParams.tab) router.redirect("/notes?tab=all");
      },
      render: (async () => <p>notes</p>) as RouteRender["render"],
    };
    const shell = layoutOf(({ children }) => <main>{children}</main>, true);
    const pathRoute = { path: "/notes", renderRootLayouts: [], renderLayouts: [shell], renderPage: notes };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    const draw = async (search: string, searchParams: Record<string, string>) => {
      const location = {
        href: `/en/notes${search}`,
        entryId: "e1",
        pathname: "/en/notes",
        params: {},
        searchParams,
        pathRoute,
      };
      await act(async () => {
        root.render(
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={[shell, notes]} index={0} params={{}} searchParams={searchParams} />
          </pathContext.Provider>,
        );
      });
      await settle();
    };

    await draw("", {});
    expect(container.textContent).toBe("");
    expect(replaced).toEqual(["/en/notes?tab=all"]);
    await draw("?tab=all", { tab: "all" });
    await settle();
    expect(container.textContent).toBe("notes");
  });

  test("keeps a sync page off screen until the root layout's guard admits the visitor", async () => {
    const replaced: string[] = [];
    router.init({
      type: "csr",
      lang: "en",
      router: {
        ...RouteRun.routerHooks,
        push: () => undefined,
        replace: (href) => void replaced.push(href),
        back: () => undefined,
        refresh: () => undefined,
      },
    });
    const session = { isSignedIn: false };
    const root: RouteRender = {
      ...layoutOf(({ children }) => children, true),
      guard: async () => {
        if (!session.isSignedIn) router.replace("/signin");
      },
    };
    const legacy: RouteRender = {
      kind: "page",
      render: (({ searchParams }: { searchParams: Record<string, string> }) => (
        <p>notes {searchParams.tab}</p>
      )) as RouteRender["render"],
    };
    const pathRoute = { path: "/notes", renderRootLayouts: [root], renderLayouts: [], renderPage: legacy };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const reactRoot = createRoot(container);
    mounted = { root: reactRoot, container };
    const draw = async (entryId: string, searchParams: Record<string, string>) => {
      const location = { href: "/en/notes", entryId, pathname: "/en/notes", params: {}, searchParams, pathRoute };
      await act(async () => {
        reactRoot.render(
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={[legacy]} index={0} params={{}} searchParams={searchParams} />
          </pathContext.Provider>,
        );
      });
      await settle();
    };

    await draw("e1", {});
    expect(container.textContent).toBe("");
    expect(replaced).toEqual(["/en/signin"]);

    session.isSignedIn = true;
    await draw("e2", { tab: "all" });
    expect(container.textContent).toBe("notes all");
    await draw("e2", { tab: "mine" });
    expect(container.textContent).toBe("notes mine");
  });

  test("asks a remounted page's guards again, so a sign-out while it was gone keeps it off screen", async () => {
    const replaced: string[] = [];
    router.init({
      type: "csr",
      lang: "en",
      router: {
        ...RouteRun.routerHooks,
        push: () => undefined,
        replace: (href) => void replaced.push(href),
        back: () => undefined,
        refresh: () => undefined,
      },
    });
    const session = { isSignedIn: true };
    const notes: RouteRender = {
      kind: "page",
      isAsync: true,
      guard: async () => {
        if (!session.isSignedIn) router.replace("/signin");
      },
      render: (async () => <p>notes</p>) as RouteRender["render"],
    };
    const pathRoute = { path: "/notes", renderRootLayouts: [], renderLayouts: [], renderPage: notes };
    const location = { entryId: "e1", pathname: "/en/notes", params: {}, searchParams: {}, pathRoute };
    const visit = async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      await act(async () => {
        root.render(
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={[notes]} index={0} params={{}} searchParams={{}} />
          </pathContext.Provider>,
        );
      });
      await settle();
      const text = container.textContent;
      await act(async () => root.unmount());
      container.remove();
      return text;
    };

    expect(await visit()).toBe("notes");
    session.isSignedIn = false;
    expect(await visit()).toBe("");
    expect(replaced).toEqual(["/en/signin"]);
  });

  test("draws a legacy page's new query at once once its guards let it in, without asking them again", async () => {
    router.init({
      type: "csr",
      lang: "en",
      router: { push: () => undefined, replace: () => undefined, back: () => undefined, refresh: () => undefined },
    });
    let guardRuns = 0;
    const shell = layout()
      .guard(() => {
        guardRuns += 1;
      })
      .render(({ children }) => children)
      .toRouteModule();
    const root: RouteRender = { kind: "layout", isAsync: true, render: shell.default as never, guard: shell.guard };
    const legacy: RouteRender = {
      kind: "page",
      render: (({ searchParams }: { searchParams: Record<string, string> }) => (
        <p>{`q=${searchParams.q}`}</p>
      )) as RouteRender["render"],
    };
    const pathRoute = { path: "/search", renderRootLayouts: [root], renderLayouts: [], renderPage: legacy };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const reactRoot = createRoot(container);
    mounted = { root: reactRoot, container };
    const draw = async (q: string) => {
      const searchParams = { q };
      const location = { entryId: "e1", pathname: "/en/search", params: { lang: "en" }, searchParams, pathRoute };
      await act(async () => {
        reactRoot.render(
          <pathContext.Provider value={{ location } as never}>
            <RenderLayer renders={[legacy]} index={0} params={{ lang: "en" }} searchParams={searchParams} />
          </pathContext.Provider>,
        );
      });
    };

    await draw("a");
    await settle();
    expect(container.textContent).toBe("q=a");
    await draw("ab");
    expect(container.textContent).toBe("q=ab");
    expect(guardRuns).toBe(1);
  });
  test("asks only for the page in front, keeping a parked page's state, and draws nothing once a check refuses", async () => {
    const replaced = routerOf();
    const session = { isSignedIn: true };
    let guardRuns = 0;
    let instances = 0;
    const shell = guardedLayoutOf(() => {
      guardRuns += 1;
      if (!session.isSignedIn) router.replace("/signin");
    });
    const Settings = () => {
      useState(() => ++instances);
      return <p>settings</p>;
    };
    const legacy: RouteRender = { kind: "page", render: Settings as RouteRender["render"] };
    const { container, show } = stackOf([shell, legacy], {
      path: "/settings",
      renderRootLayouts: [],
      renderLayouts: [shell],
      renderPage: legacy,
    } as never);

    await show({});
    expect(container.textContent).toBe("settings");
    await show({ activity: "hidden" });
    await show({});
    expect([guardRuns, instances]).toEqual([2, 1]);
    expect(container.textContent).toBe("settings");

    await show({ activity: "hidden" });
    session.isSignedIn = false;
    await show({ activity: "hidden" });
    await show({ activity: "prev" });
    expect([guardRuns, replaced.length, instances]).toEqual([2, 0, 1]);
    expect(container.textContent).toBe("settings");

    await show({});
    expect(guardRuns).toBe(3);
    expect(replaced).toEqual(["/en/signin"]);
    expect(container.textContent).toBe("");
  });

  test("asks a chain page's guards again once it is back on screen, so a sign-out while it was parked moves on", async () => {
    const replaced = routerOf();
    const session = { isSignedIn: true };
    let guardRuns = 0;
    const inbox = page()
      .guard(() => {
        guardRuns += 1;
        if (!session.isSignedIn) router.replace("/signin");
      })
      .render(() => <p>inbox</p>)
      .toRouteModule();
    const inboxRender: RouteRender = {
      kind: "page",
      isAsync: true,
      render: inbox.default as never,
      guard: inbox.guard,
    };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [], renderPage: inboxRender };
    const { container, show } = stackOf([inboxRender], pathRoute);

    await show({});
    await show({ activity: "hidden" });
    session.isSignedIn = false;
    await show({ activity: "prev" });
    expect([guardRuns, replaced.length]).toEqual([1, 0]);
    await show({});
    expect(guardRuns).toBe(2);
    expect(replaced).toEqual(["/en/signin"]);
    expect(container.textContent).toBe("");

    await show({ activity: "prev" });
    await show({});
    expect(guardRuns).toBe(3);
  });

  test("keeps what a page drew when its guards, asked again, see a tap take the visitor off it", async () => {
    routerOf();
    let release = () => {};
    let gate: Promise<void> | null = null;
    let guardRuns = 0;
    const inbox = page()
      .guard(async () => {
        guardRuns += 1;
        if (gate) await gate;
      })
      .render(() => <p>inbox</p>)
      .toRouteModule();
    const inboxRender: RouteRender = {
      kind: "page",
      isAsync: true,
      render: inbox.default as never,
      guard: inbox.guard,
    };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [], renderPage: inboxRender };
    const { container, show } = stackOf([inboxRender], pathRoute);
    csrLocation.replace({ akanEntryId: "e1" }, "/en/inbox");
    await show({});
    await show({ activity: "hidden" });
    gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await show({});
    expect(guardRuns).toBe(2);

    router.replace("/en/tapped");
    csrLocation.replace({ akanEntryId: "e-tapped" }, "/en/tapped");
    await show({ activity: "hidden" });
    release();
    await settle();
    expect(container.textContent).toBe("inbox");

    gate = null;
    csrLocation.replace({ akanEntryId: "e1" }, "/en/inbox");
    await show({});
    expect(guardRuns).toBe(3);
    expect(container.textContent).toBe("inbox");
    csrLocation.replace({}, "/en");
  });

  test("draws nothing of a refused page while it is asked again back in front, chain or legacy", async () => {
    const replaced = routerOf();
    const session = { isSignedIn: true };
    let answer: Promise<void> | null = null;
    let instances = 0;
    const guard = async () => {
      if (answer) await answer;
      if (!session.isSignedIn) router.replace("/signin");
    };
    const refuseAndReturn = async (renders: RouteRender[], pathRoute: { path: string }) => {
      session.isSignedIn = true;
      answer = null;
      const { container, show } = stackOf(renders, pathRoute);
      await show({});
      expect(container.textContent).not.toBe("");
      await show({ activity: "hidden" });
      session.isSignedIn = false;
      await show({});
      expect(container.textContent).toBe("");
      await show({ activity: "prev" });
      let answerNow: () => void = () => undefined;
      answer = new Promise<void>((resolve) => (answerNow = resolve));
      await show({});
      expect(container.textContent).toBe("");
      answerNow();
      await settle();
      expect(container.textContent).toBe("");
      const { root } = mounted as { root: Root };
      await act(async () => root.unmount());
      container.remove();
      mounted = null;
    };
    const inbox = page()
      .guard(guard)
      .render(() => <p>inbox</p>)
      .toRouteModule();
    const inboxRender: RouteRender = {
      kind: "page",
      isAsync: true,
      render: inbox.default as never,
      guard: inbox.guard,
    };
    await refuseAndReturn([inboxRender], {
      path: "/inbox-again",
      renderRootLayouts: [],
      renderLayouts: [],
      renderPage: inboxRender,
    } as never);
    const app = guardedLayoutOf(() => guard());
    const Notes = () => {
      useState(() => ++instances);
      return <p>notes</p>;
    };
    const notes: RouteRender = { kind: "page", render: Notes as RouteRender["render"] };
    await refuseAndReturn([notes], {
      path: "/notes-again",
      renderRootLayouts: [app],
      renderLayouts: [],
      renderPage: notes,
    } as never);
    expect(replaced).toEqual(["/en/signin", "/en/signin", "/en/signin", "/en/signin"]);
    expect(instances).toBe(1);
  });

  test("draws an unguarded page that first renders under the current one", async () => {
    routerOf();
    const home = page()
      .render(() => <p>home</p>)
      .toRouteModule();
    const homeRender: RouteRender = { kind: "page", isAsync: true, render: home.default as never };
    const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [], renderPage: homeRender };
    const { container, show } = stackOf([homeRender], pathRoute);
    await show({ activity: "prev" });
    expect(container.textContent).toBe("home");
  });

  for (const kind of ["chain", "legacy"] as const)
    test(`a ${kind} page first drawn under the current one draws when its guards let this account in before, and asks in front`, async () => {
      const replaced = routerOf();
      const session = { isSignedIn: true, guardRuns: 0 };
      let instances = 0;
      const shell = guardedLayoutOf(() => {
        session.guardRuns += 1;
        if (!session.isSignedIn) router.replace("/signin");
      });
      const Orders = () => {
        useState(() => ++instances);
        return <p>orders</p>;
      };
      const chain = page()
        .render(() => <Orders />)
        .toRouteModule();
      const orders: RouteRender =
        kind === "chain"
          ? { kind: "page", isAsync: true, render: chain.default as never }
          : { kind: "page", render: Orders as RouteRender["render"] };
      const pathRoute = { path: `/orders-${kind}`, renderRootLayouts: [], renderLayouts: [shell], renderPage: orders };
      const locationAt = (entryId: string) => ({
        ...{ entryId, pathRoute: pathRoute as never, params: { lang: "en" }, searchParams: {} },
      });

      for (const { entryId, account, shown } of [
        { entryId: "never-asked", account: null, shown: "" },
        { entryId: "another-account", account: "someone", shown: "" },
        { entryId: "same-account", account: identity.sessionIdentity(), shown: "orders" },
      ]) {
        if (account) CsrGuards.restoreAdmitted(locationAt(entryId), account);
        const { container, show } = stackOf([shell, orders], pathRoute);
        await show({ activity: "prev", entryId });
        expect([entryId, container.textContent]).toEqual([entryId, shown]);
        expect([session.guardRuns, replaced.length]).toEqual([0, 0]);
        if (!shown) {
          const { root } = mounted as { root: Root };
          await act(async () => root.unmount());
          container.remove();
          mounted = null;
          continue;
        }
        await show({ entryId });
        expect(container.textContent).toBe("orders");
        expect([session.guardRuns, replaced.length, instances]).toEqual([1, 0, 1]);

        await show({ activity: "hidden", entryId });
        session.isSignedIn = false;
        await show({ entryId });
        expect(container.textContent).toBe("");
        expect(replaced).toEqual(["/en/signin"]);
        expect(CsrGuards.admittedAccount(locationAt(entryId))).toBeUndefined();
      }
    });

  test("draws nothing of another entry's props once a cached route's new entry is refused", async () => {
    const replaced = routerOf();
    const session = { isSignedIn: true };
    const app = layout()
      .guard(() => {
        if (!session.isSignedIn) router.replace("/signin");
      })
      .render(({ children }) => children)
      .toRouteModule();
    const appRender: RouteRender = { kind: "layout", isAsync: true, render: app.default as never, guard: app.guard };
    const Inbox = ({ searchParams }: { searchParams: Record<string, string> }) => (
      <p>{`inbox of ${searchParams.who}`}</p>
    );
    const legacy: RouteRender = { kind: "page", render: Inbox as RouteRender["render"] };
    const pathRoute = { path: "/inbox", renderRootLayouts: [appRender], renderLayouts: [], renderPage: legacy };
    const { container, show } = stackOf([legacy], pathRoute);

    await show({ searchParams: { who: "alice" } });
    expect(container.textContent).toBe("inbox of alice");
    session.isSignedIn = false;
    await show({ entryId: "e2", searchParams: { who: "bob" } });
    expect(replaced).toEqual(["/en/signin"]);
    expect(container.textContent).toBe("");
  });

  test("shows a background check that fails as a failed render, with a retry", async () => {
    routerOf();
    const server = { isBroken: false };
    const inbox = page()
      .guard(() => {
        if (server.isBroken) throw new Error("guard broke");
      })
      .render(() => <p>inbox</p>)
      .toRouteModule();
    const inboxRender: RouteRender = {
      kind: "page",
      isAsync: true,
      render: inbox.default as never,
      guard: inbox.guard,
    };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [], renderPage: inboxRender };
    const { container, show } = stackOf([inboxRender], pathRoute);

    await show({});
    await show({ activity: "hidden" });
    server.isBroken = true;
    await show({});
    expect(container.querySelector("[role=alert]")).not.toBeNull();
    server.isBroken = false;
    await act(async () => container.querySelector("button")?.click());
    await settle();
    expect(container.textContent).toBe("inbox");
  });

  test("keeps a legacy page mounted with the props it was let in with while its next location is checked", async () => {
    routerOf();
    let admitOrg2: (() => void) | null = null;
    let instances = 0;
    const shell = layout()
      .param("orgId", String)
      .guard(async ({ orgId }) => {
        if (orgId === "2") await new Promise<void>((resolve) => (admitOrg2 = resolve));
      })
      .render(({ children }) => <main>{children}</main>)
      .toRouteModule();
    const shellRender: RouteRender = {
      kind: "layout",
      isAsync: true,
      render: shell.default as never,
      guard: shell.guard,
      paramNames: ["orgId"],
    };
    const Home = ({ params }: { params: Record<string, string> }) => {
      useState(() => ++instances);
      return <p>{`org ${params.orgId}`}</p>;
    };
    const legacy: RouteRender = { kind: "page", render: Home as RouteRender["render"] };
    const pathRoute = { path: "/org", renderRootLayouts: [], renderLayouts: [shellRender], renderPage: legacy };
    const { container, show } = stackOf([shellRender, legacy], pathRoute);

    await show({ params: { lang: "en", orgId: "1" } });
    expect(container.textContent).toBe("org 1");
    await show({ params: { lang: "en", orgId: "2" } });
    expect(container.textContent).toBe("org 1");
    (admitOrg2 as (() => void) | null)?.();
    await settle();
    expect(container.textContent).toBe("org 2");
    expect(instances).toBe(1);
  });

  test("asks a root layout's guard again when only a query it alone reads moves", async () => {
    const replaced = routerOf();
    let guardRuns = 0;
    const app = layout()
      .search("invite", String)
      .guard(({ invite }) => {
        guardRuns += 1;
        if (invite === "bad") router.notFound();
      })
      .render(({ children }) => children)
      .toRouteModule();
    const appRender: RouteRender = { kind: "layout", isAsync: true, render: app.default as never, guard: app.guard };
    const home = page()
      .render(() => <p>home</p>)
      .toRouteModule();
    const homeRender: RouteRender = { kind: "page", isAsync: true, render: home.default as never };
    const pathRoute = { path: "/home", renderRootLayouts: [appRender], renderLayouts: [], renderPage: homeRender };
    const { container, show } = stackOf([homeRender], pathRoute);

    await show({ searchParams: { invite: "ok" } });
    expect(container.textContent).toBe("home");
    await show({ searchParams: { invite: "bad" } });
    expect(guardRuns).toBe(2);
    expect(replaced).toEqual(["/en/404"]);
  });

  test("draws the next location after a layout's guard moved the router to a query only the page reads", async () => {
    const replaced = routerOf();
    let guardRuns = 0;
    const shell = guardedLayoutOf(() => {
      guardRuns += 1;
      if (guardRuns === 1) router.redirect("/notes?tab=all");
    });
    const notes = page()
      .search("tab", String)
      .render(({ tab }) => <p>{`notes ${tab}`}</p>)
      .toRouteModule();
    const notesRender: RouteRender = { kind: "page", isAsync: true, render: notes.default as never };
    const pathRoute = { path: "/notes", renderRootLayouts: [], renderLayouts: [shell], renderPage: notesRender };
    const { container, show } = stackOf([shell, notesRender], pathRoute);

    await show({});
    expect(replaced).toEqual(["/en/notes?tab=all"]);
    await show({ searchParams: { tab: "all" } });
    await settle();
    expect(container.textContent).toBe("notes all");
    expect(guardRuns).toBe(2);
  });

  test("runs a location's guards once under StrictMode", async () => {
    routerOf();
    let guardRuns = 0;
    const shell = guardedLayoutOf(() => {
      guardRuns += 1;
    });
    const home = page()
      .render(() => <p>home</p>)
      .toRouteModule();
    const homeRender: RouteRender = { kind: "page", isAsync: true, render: home.default as never };
    const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [shell], renderPage: homeRender };
    const { container, show } = stackOf([shell, homeRender], pathRoute);

    await show({ isStrict: true });
    expect(container.textContent).toBe("home");
    expect(guardRuns).toBe(1);
  });

  test("reruns the page in front on a refresh, keeping what it drew until the new render settles", async () => {
    routerOf();
    let runs = 0;
    let instances = 0;
    let release: (() => void) | null = null;
    const Deck = ({ card }: { card: string }) => {
      useState(() => ++instances);
      return <p>{card}</p>;
    };
    const deck: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        const run = ++runs;
        if (run > 1) await new Promise<void>((resolve) => (release = resolve));
        return <Deck card={`card ${run}`} />;
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/deck", renderRootLayouts: [], renderLayouts: [], renderPage: deck };
    const { container, show } = stackOf([deck], pathRoute);

    await show({});
    expect(container.textContent).toBe("card 1");
    await refreshAt(pathRoute);
    expect(runs).toBe(2);
    expect(container.textContent).toBe("card 1");

    await act(async () => release?.());
    await settle();
    expect(container.textContent).toBe("card 2");
    expect(instances).toBe(1);
  });

  test("leaves a parked page alone on a refresh of another entry", async () => {
    routerOf();
    let runs = 0;
    const list: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => <p>list {++runs}</p>) as RouteRender["render"],
    };
    const pathRoute = { path: "/list", renderRootLayouts: [], renderLayouts: [], renderPage: list };
    const { container, show } = stackOf([list], pathRoute);

    await show({});
    await show({ activity: "hidden" });
    await refreshAt(pathRoute, "e2");
    await show({});
    expect(runs).toBe(1);
    expect(container.textContent).toBe("list 1");

    await refreshAt(pathRoute);
    expect(runs).toBe(2);
    expect(container.textContent).toBe("list 2");
  });

  test("reruns the root layouts on a refresh of any page, since every page draws under them", async () => {
    let runs = 0;
    const shell = layoutOf(
      ({ children }) => (
        <div>
          shell {++runs}
          {children}
        </div>
      ),
      true,
    );
    const container = await mount([shell]);
    await settle();
    expect(container.textContent).toBe("shell 1");

    await refreshAt({ path: "/anywhere", renderRootLayouts: [shell], renderLayouts: [], renderPage: null } as never);
    expect(container.textContent).toBe("shell 2");
  });

  test("a root layout that redirects on a refresh leaves the app standing, and draws again at the next", async () => {
    const replaced = routerOf();
    let isSignedIn = true;
    let runs = 0;
    const shell = layoutOf(({ children }) => {
      runs += 1;
      if (!isSignedIn) return router.redirect("/signin");
      return (
        <div>
          shell {runs}
          {children}
        </div>
      );
    }, true);
    const pathRoute = { path: "/anywhere", renderRootLayouts: [shell], renderLayouts: [], renderPage: null } as never;
    const container = await mount([shell]);
    await settle();

    isSignedIn = false;
    await refreshAt(pathRoute);
    await settle();
    expect([container.textContent, runs]).toEqual(["shell 1", 2]);
    isSignedIn = true;
    await refreshAt(pathRoute);
    expect(container.textContent).toBe("shell 3");
    expect(replaced).toHaveLength(1);
  });

  test("a page-only refresh reruns the page under the layouts it leaves as drawn, and a whole one reruns both", async () => {
    routerOf();
    const runs = { shell: 0, root: 0, feed: 0 };
    const root = layoutOf(({ children }) => <div data-root={++runs.root}>{children}</div>, true);
    const shell = layoutOf(({ children }) => <main data-shell={++runs.shell}>{children}</main>, true);
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => <p>feed {++runs.feed}</p>) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [root], renderLayouts: [shell], renderPage: feed };
    const { container, show } = stackOf([root, shell, feed], pathRoute);

    await show({});
    expect(runs).toEqual({ root: 1, shell: 1, feed: 1 });

    await refreshAt(pathRoute, "e1", "page");
    expect(runs).toEqual({ root: 1, shell: 1, feed: 2 });
    expect(container.textContent).toBe("feed 2");

    await refreshAt(pathRoute, "e1", "page");
    expect(runs).toEqual({ root: 1, shell: 1, feed: 3 });

    await refreshAt(pathRoute);
    expect(runs).toEqual({ root: 2, shell: 2, feed: 4 });
    expect(container.textContent).toBe("feed 4");
  });

  test("a page-only refresh keeps the verdict of the guards, which a whole refresh asks again", async () => {
    routerOf();
    let guardRuns = 0;
    let pageRuns = 0;
    const shell = guardedLayoutOf(() => {
      guardRuns += 1;
    });
    const homeRender: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => <p>home {++pageRuns}</p>) as RouteRender["render"],
    };
    const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [shell], renderPage: homeRender };
    const { container, show } = stackOf([shell, homeRender], pathRoute);

    await show({});
    await refreshAt(pathRoute, "e1", "page");
    expect([guardRuns, pageRuns, container.textContent]).toEqual([1, 2, "home 2"]);

    await refreshAt(pathRoute);
    expect([guardRuns, pageRuns, container.textContent]).toEqual([2, 3, "home 3"]);
  });

  test("asks the guards again on a refresh, and a refusal moves the router as a navigation's would", async () => {
    const replaced = routerOf();
    const session = { isSignedIn: true };
    let guardRuns = 0;
    const shell = guardedLayoutOf(() => {
      guardRuns += 1;
      if (!session.isSignedIn) router.replace("/signin");
    });
    const home = page()
      .render(() => <p>home</p>)
      .toRouteModule();
    const homeRender: RouteRender = { kind: "page", isAsync: true, render: home.default as never };
    const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [shell], renderPage: homeRender };
    const { container, show } = stackOf([shell, homeRender], pathRoute);

    await show({});
    await refreshAt(pathRoute);
    expect([guardRuns, container.textContent]).toEqual([2, "home"]);

    session.isSignedIn = false;
    await refreshAt(pathRoute);
    expect(guardRuns).toBe(3);
    expect(replaced).toEqual(["/en/signin"]);
    expect(container.textContent).toBe("");
  });

  test("shows what the app answers a refresh with in place of the page, with a retry", async () => {
    routerOf();
    let runs = 0;
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        runs += 1;
        if (runs === 2) throw new Err("feed.error.closed");
        return <p>feed {runs}</p>;
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);

    await show({});
    await refreshAt(pathRoute);
    expect(container.querySelector("[role=alert]")).not.toBeNull();

    await act(async () => container.querySelector("button")?.click());
    await settle();
    expect(container.textContent).toBe("feed 3");
  });

  const lineReturns = async () => {
    await act(async () => void window.dispatchEvent(new Event("online")));
    await settle();
  };

  test("a refresh the line fails leaves the page and what was typed, and runs again as the line returns", async () => {
    routerOf();
    let runs = 0;
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        runs += 1;
        if (runs === 2 || runs === 3) throw new UnreachableErr();
        return (
          <p>
            feed {runs}
            <input />
          </p>
        );
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);

    await show({});
    const input = container.querySelector("input");
    if (input) input.value = "half a sentence";
    for (const run of [2, 3]) {
      await (run === 2 ? refreshAt(pathRoute) : lineReturns());
      expect(runs).toBe(run);
      expect(container.textContent).toBe("feed 1");
      expect(container.querySelector("[role=alert]")).toBeNull();
    }

    await lineReturns();
    expect(container.textContent).toBe("feed 4");
    expect(container.querySelector("input")).toBe(input);
    expect(input?.value).toBe("half a sentence");
    await lineReturns();
    expect(runs).toBe(4);
  });

  test("a refresh that breaks leaves the page and what was typed, and asks again, the server's fault or the page's", async () => {
    routerOf();
    const warned = spyOn(Logger, "warn").mockImplementation(() => undefined);
    const boxed: unknown[] = [];
    globalThis.__AKAN_DEV_RENDER_ERROR__ = (error) => void boxed.push(error);
    const broken = [
      new Err("Internal Server Error", undefined, { statusCode: 500 }),
      new TypeError("feed is undefined"),
    ];
    let runs = 0;
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        runs += 1;
        const failure = broken[runs - 2];
        if (failure) throw failure;
        return (
          <p>
            feed {runs}
            <input />
          </p>
        );
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);
    try {
      await show({});
      const input = container.querySelector("input");
      if (input) input.value = "half a sentence";
      for (const run of [2, 3]) {
        await (run === 2 ? refreshAt(pathRoute) : lineReturns());
        expect(runs).toBe(run);
        expect(container.textContent).toBe("feed 1");
        expect(container.querySelector("[role=alert]")).toBeNull();
      }
      expect(warned).toHaveBeenCalledTimes(2);
      expect(boxed).toEqual(broken);

      await lineReturns();
      expect(container.textContent).toBe("feed 4");
      expect(container.querySelector("input")).toBe(input);
      expect(input?.value).toBe("half a sentence");
      expect(boxed.at(-1)).toBeNull();
      await lineReturns();
      await refreshAt(pathRoute);
      expect([runs, boxed.length]).toEqual([5, 3]);
    } finally {
      globalThis.__AKAN_DEV_RENDER_ERROR__ = undefined;
      warned.mockRestore();
    }
  });

  test("a refresh that breaks takes the page away for another account or server, and where a guard broke", async () => {
    routerOf();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const account = spyOn(identity, "sessionIdentity").mockReturnValue("ann");
    let isBroken = false;
    const breaks = () => {
      if (isBroken) throw new TypeError("self is undefined");
    };
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        breaks();
        return <p>ann's feed</p>;
      }) as RouteRender["render"],
    };
    const inbox: RouteRender = { kind: "page", isAsync: false, render: (() => <p>inbox</p>) as RouteRender["render"] };
    try {
      for (const { renders, next, server } of [
        { renders: [feed], next: "bob", server: null },
        { renders: [feed], next: "ann", server: "https://other.example.com" },
        { renders: [guardedLayoutOf(breaks), inbox], next: "ann", server: null },
      ]) {
        isBroken = false;
        ServerOrigin.active = null;
        account.mockReturnValue("ann");
        const renderPage = renders.at(-1);
        const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: renders.slice(0, -1), renderPage };
        const { container, show } = stackOf(renders, pathRoute);
        await show({});
        expect(container.querySelector("[role=alert]")).toBeNull();
        isBroken = true;
        account.mockReturnValue(next);
        ServerOrigin.active = server;
        await refreshAt(pathRoute);
        expect(container.querySelector("[role=alert]")).not.toBeNull();
        expect(container.textContent).not.toMatch(/feed|inbox/);
        const { root } = mounted as { root: Root };
        await act(async () => root.unmount());
        container.remove();
        mounted = null;
      }
    } finally {
      ServerOrigin.active = null;
      account.mockRestore();
      logged.mockRestore();
    }
  });

  test("a page a link is opened over is drawn once the visitor is back on it, a layout that keeps at once", async () => {
    let answer = Promise.withResolvers<void>();
    const render = (async ({ children }: { children?: ReactNode }) => {
      await answer.promise;
      return <p>drawn{children}</p>;
    }) as RouteRender["render"];
    const drawn: string[] = [];
    for (const [entryId, routeRender] of [
      ["page", { kind: "page", isAsync: true, render }],
      ["layout", { kind: "layout", isAsync: true, render }],
      ["kept", { kind: "layout", isAsync: true, keep: true, render }],
    ] as [string, RouteRender][]) {
      answer = Promise.withResolvers<void>();
      const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [], renderPage: routeRender };
      const { container, show } = stackOf([routeRender], pathRoute);
      await show({ entryId });
      const locationOf = (id: string) => ({ entryId: id, href: `/en/${id}`, pathRoute: { pageState: {} } }) as Location;
      CsrLinkOpening.begin(locationOf(entryId), locationOf("linked"), true);
      answer.resolve();
      await settle();
      drawn.push(`${entryId} ${container.textContent}`);
      CsrLinkOpening.returnTo(locationOf(entryId));
      await settle();
      expect(container.textContent).toBe("drawn");
      const { root } = mounted as { root: Root };
      await act(async () => root.unmount());
      container.remove();
      mounted = null;
    }
    expect(drawn).toEqual(["page ", "layout ", "kept drawn"]);
  });

  test("a sync layer whose guard the line fails on a refresh stays drawn, and is guarded again as the line returns", async () => {
    const replaced = routerOf();
    let guardRuns = 0;
    let isSignedIn = true;
    const shell = guardedLayoutOf((() => {
      guardRuns += 1;
      if (guardRuns === 2) return Promise.reject(new UnreachableErr());
      if (!isSignedIn) router.replace("/signin");
    }) as () => void);
    const home: RouteRender = { kind: "page", isAsync: false, render: (() => <p>home</p>) as RouteRender["render"] };
    const pathRoute = { path: "/home", renderRootLayouts: [], renderLayouts: [shell], renderPage: home };
    const { container, show } = stackOf([shell, home], pathRoute);

    await show({});
    expect(container.textContent).toBe("home");
    await refreshAt(pathRoute);
    expect(guardRuns).toBe(2);
    expect(container.textContent).toBe("home");
    expect(container.querySelector("[role=alert]")).toBeNull();

    isSignedIn = false;
    await lineReturns();
    expect(guardRuns).toBe(3);
    expect(replaced).toEqual(["/en/signin"]);
  });

  test("a page never drawn shows the notice when the line fails it, and draws itself once the line is back", async () => {
    routerOf();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const answers: ((error?: Error) => void)[] = [];
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      Loading: (() => <i>loading</i>) as unknown as RouteRender["Loading"],
      render: (async () => {
        const run = answers.length + 1;
        await new Promise<void>((resolve, reject) => answers.push((error) => (error ? reject(error) : resolve())));
        return <p>feed {run}</p>;
      }) as RouteRender["render"],
    };
    const answer = async (error?: Error) => {
      await act(async () => answers.at(-1)?.(error));
      await settle();
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);
    try {
      await show({});
      expect(container.textContent).toBe("loading");
      await answer(new UnreachableErr());
      const notice = container.querySelector("[role=alert]");
      expect(notice?.textContent).toContain("base.error.serverUnreachable");

      for (const run of [2, 3]) {
        await lineReturns();
        expect(answers).toHaveLength(run);
        expect(container.querySelector("[role=alert]")).toBe(notice);
        expect(container.textContent).not.toContain("loading");
        if (run === 2) await answer(new UnreachableErr());
      }
      expect(logged).toHaveBeenCalledTimes(1);

      await answer();
      expect(container.innerHTML).toBe("<p>feed 3</p>");
      await lineReturns();
      expect(answers).toHaveLength(3);
    } finally {
      logged.mockRestore();
    }
  });

  test.each([
    ["the line", "hidden"],
    ["the line", "prev"],
    ["the page", "hidden"],
    ["the page", "prev"],
  ] as const)(
    "a page %s failed is asked again as the visitor comes back from %s, without the old notice",
    async (by, activity) => {
      routerOf();
      const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
      let runs = 0;
      let answer: () => void = () => undefined;
      const feed: RouteRender = {
        kind: "page",
        isAsync: true,
        Loading: (() => <i>loading</i>) as unknown as RouteRender["Loading"],
        render: (async () => {
          runs += 1;
          if (runs === 1) throw by === "the line" ? new UnreachableErr() : new Error("feed.error.closed");
          await new Promise<void>((resolve) => (answer = resolve));
          return <p>feed</p>;
        }) as RouteRender["render"],
      };
      const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
      const { container, show } = stackOf([feed], pathRoute);
      try {
        await show({});
        expect(container.querySelector("[role=alert]")).not.toBeNull();
        await show({ activity });
        await show({});
        expect(container.textContent).toBe("loading");
        await act(async () => answer());
        await settle();
        expect([container.innerHTML, runs]).toEqual(["<p>feed</p>", 2]);
      } finally {
        logged.mockRestore();
      }
    },
  );

  test("the notice's button asks at once, though a try of its own is on the way", async () => {
    routerOf();
    let runs = 0;
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      Loading: (() => <i>loading</i>) as unknown as RouteRender["Loading"],
      render: (async () => {
        runs += 1;
        if (runs === 1) throw new UnreachableErr();
        if (runs === 2) await new Promise<void>(() => {});
        return <p>feed {runs}</p>;
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);
    await show({});
    await lineReturns();
    expect(runs).toBe(2);
    await act(async () => container.querySelector("button")?.click());
    await settle();
    expect(container.innerHTML).toBe("<p>feed 3</p>");
  });

  test("a page whose render is wrong shows the notice and is not asked again by itself", async () => {
    routerOf();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    let runs = 0;
    const feed: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        runs += 1;
        throw new Error("feed.error.closed");
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/feed", renderRootLayouts: [], renderLayouts: [], renderPage: feed };
    const { container, show } = stackOf([feed], pathRoute);
    try {
      await show({});
      await lineReturns();
      expect(runs).toBe(1);
      expect(container.querySelector("[role=alert]")).not.toBeNull();
    } finally {
      logged.mockRestore();
    }
  });

  test("starts the async layers under a loading one at once, and each runs once as it mounts", async () => {
    routerOf();
    const started: string[] = [];
    const releases = new Map<string, () => void>();
    const levelOf = (name: string, kind: "layout" | "page"): RouteRender => ({
      kind,
      isAsync: true,
      render: (async ({ children }: { children: ReactNode }) => {
        started.push(name);
        await new Promise<void>((resolve) => releases.set(name, resolve));
        return kind === "page" ? <p>{name}</p> : <section>{children}</section>;
      }) as RouteRender["render"],
    });
    const org = levelOf("org", "layout");
    const workspace = levelOf("workspace", "layout");
    const chat = levelOf("chat", "page");
    const pathRoute = { path: "/chat", renderRootLayouts: [], renderLayouts: [org, workspace], renderPage: chat };
    const { container, show } = stackOf([org, workspace, chat], pathRoute);

    await show({});
    expect(started).toEqual(["org", "workspace", "chat"]);

    await act(async () => releases.get("chat")?.());
    await act(async () => releases.get("workspace")?.());
    await act(async () => releases.get("org")?.());
    await settle();
    expect(container.innerHTML).toBe("<section><section><p>chat</p></section></section>");
    expect(started).toEqual(["org", "workspace", "chat"]);
  });

  test("stops at a cut and hands its leaf the runs started for the layers under it, each of which runs once", async () => {
    routerOf();
    const started: string[] = [];
    const levelOf = (name: string, kind: "layout" | "page"): RouteRender => ({
      kind,
      isAsync: true,
      render: (async ({ children }: { children: ReactNode }) => {
        started.push(name);
        return kind === "page" ? <p>{name}</p> : <section data-layer={name}>{children}</section>;
      }) as RouteRender["render"],
    });
    const [shell, tabs, chat, work] = [
      levelOf("shell", "layout"),
      levelOf("tabs", "layout"),
      levelOf("chat", "page"),
      levelOf("work", "page"),
    ];
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    const underOf = (page: RouteRender) => (
      <RenderLayer renders={[shell, tabs, page]} index={1} params={{}} searchParams={{}} />
    );
    const shown = (pages: RouteRender[]) => (
      <RenderLayer
        renders={[shell, tabs, chat]}
        index={0}
        params={{}}
        searchParams={{}}
        until={1}
        leaf={pages.map((page, idx) => (
          <div key={idx}>{underOf(page)}</div>
        ))}
      />
    );

    await act(async () => root.render(shown([chat])));
    await settle();
    expect(started).toEqual(["shell", "tabs", "chat"]);
    expect(container.innerHTML).toBe(
      '<section data-layer="shell"><div><section data-layer="tabs"><p>chat</p></section></div></section>',
    );

    await act(async () => root.render(shown([chat, work])));
    await settle();
    expect(started).toEqual(["shell", "tabs", "chat", "tabs", "work"]);
    expect(container.querySelectorAll('[data-layer="shell"]')).toHaveLength(1);
  });

  test("logs a render that fails while its layer is mounted, and not one that fails after the layer is gone", async () => {
    routerOf();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    const fails: (() => void)[] = [];
    const inbox: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        await new Promise<void>((_, reject) => fails.push(() => reject(new UnreachableErr())));
        return <p>inbox</p>;
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [], renderPage: inbox };
    try {
      const { show } = stackOf([inbox], pathRoute);
      await show({ isStrict: true });
      await act(async () => mounted?.root.unmount());
      await act(async () => fails.shift()?.());
      await settle();
      expect(logged).not.toHaveBeenCalled();

      const again = stackOf([inbox], pathRoute);
      await again.show({ entryId: "e2" });
      await act(async () => fails.shift()?.());
      await settle();
      expect(logged).toHaveBeenCalledTimes(1);
    } finally {
      logged.mockRestore();
    }
  });

  test("renders a layer again once it mounts when the run started ahead of it failed, logging only the one it shows", async () => {
    routerOf();
    const logged = spyOn(Logger, "error").mockImplementation(() => undefined);
    let releaseShell: (() => void) | null = null;
    let calls = 0;
    const shell = layoutOf(async ({ children }) => {
      await new Promise<void>((resolve) => (releaseShell = resolve));
      return <main>{children}</main>;
    }, true);
    const inbox: RouteRender = {
      kind: "page",
      isAsync: true,
      render: (async () => {
        calls += 1;
        if (calls === 1) throw new UnreachableErr();
        return <p>inbox</p>;
      }) as RouteRender["render"],
    };
    const pathRoute = { path: "/inbox", renderRootLayouts: [], renderLayouts: [shell], renderPage: inbox };
    const { container, show } = stackOf([shell, inbox], pathRoute);
    try {
      await show({});
      expect(calls).toBe(1);

      await act(async () => releaseShell?.());
      await settle();
      expect(calls).toBe(2);
      expect(container.textContent).toBe("inbox");
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});
