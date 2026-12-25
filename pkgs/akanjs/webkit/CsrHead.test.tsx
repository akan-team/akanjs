import "../test/registerDom";
import { afterAll, afterEach, beforeAll, describe, expect, type Mock, spyOn, test } from "bun:test";
import { type Device, type Head, layout, page, RouteHead } from "akanjs/client";
import { Logger } from "akanjs/common";
import { act } from "react";
import { Backoff } from "../common/backoff";
import { InflightQueries } from "../fetch/client/inflightQueries";
import { RouteTreeBuilder } from "../server/worker/routeTreeBuilder";
import { type CsrFrame, csrFrameOf, type Screen } from "./csrFrame.fixture";
import { CsrHead } from "./CsrHead";
import { type CsrRouteContext, CsrRouteTable } from "./CsrRouteTable";

let { client, mountFrame, elapse, drawnWithin } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, mountFrame, elapse, drawnWithin } = frame);
  }),
);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const jwtOf = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
const appName = "csrvaluestest";
const open = async (path: string, screens: Screen[], title = appName) => {
  document.title = title;
  window.history.replaceState(null, "", path);
  CsrHead.begin();
  const frame = mountFrame(path, screens);
  await elapse(0);
  return frame;
};
const push = async (href: string, ms = 600) => {
  act(() => void client.router.push(href));
  await drawnWithin(ms);
};
const back = async () => {
  await act(async () => void client.router.back());
  await drawnWithin(600);
};

afterEach(() => {
  document.head.innerHTML = "";
});

describe("the title of a CSR page", () => {
  test("is the one its head names, at the start, after a push and after a back", async () => {
    await open("/en/home", [
      { segment: "home", head: <title>Home</title> },
      { segment: "cart", transition: "stack", head: <title>Cart</title> },
      { segment: "plain", head: undefined },
    ]);
    expect(document.title).toBe("Home");

    await push("/cart");
    expect(document.title).toBe("Cart");
    await push("/plain");
    expect(document.title).toBe(appName);
    await back();
    expect(document.title).toBe("Cart");
    await back();
    expect(document.title).toBe("Home");
  });

  test("reads the arguments the page declares, and is asked again only as one of them moves", async () => {
    const asked: string[] = [];
    const head = ({ tab }: { tab?: string }) => {
      asked.push(`${tab}`);
      return (
        <>
          <meta name="description" content="orders" />
          <title>
            {tab} | {"Orders"}
          </title>
          <script>{"void 0"}</script>
        </>
      );
    };
    await open("/en/home", [{ segment: "home" }, { segment: "orders", search: "tab", head }]);

    await push("/orders?tab=open");
    expect(document.title).toBe("open | Orders");
    await push("/orders?tab=closed");
    expect(document.title).toBe("closed | Orders");
    await push("/orders?tab=closed&page=2");
    await push("/home");
    await back();
    expect(document.title).toBe("closed | Orders");
    expect(asked).toEqual(["open", "closed"]);
  });

  test("stays the last page's while a head waits for its data, whose answer is kept for the page alone", async () => {
    let asked = 0;
    const order = async (): Promise<Head> => {
      asked += 1;
      await wait(500);
      return <title>Order 42</title>;
    };
    await open("/en/home", [
      { segment: "home", head: <title>Home</title> },
      { segment: "order", head: order },
      { segment: "cart", head: <title>Cart</title> },
    ]);

    await push("/order", 200);
    expect(document.title).toBe("Home");
    await drawnWithin(600);
    expect(document.title).toBe("Order 42");

    await push("/cart");
    await back();
    expect(document.title).toBe("Order 42");
    expect(asked).toBe(1);

    await push("/order?again=1", 100);
    await push("/cart", 900);
    expect(document.title).toBe("Cart");
  });

  test("turns with the tab, each tab's head asked once", async () => {
    const asked: string[] = [];
    const tab = (name: string): Screen => ({
      segment: name,
      cache: true,
      head: () => {
        asked.push(name);
        return <title>{name}</title>;
      },
    });
    await open("/en/feed", [tab("feed"), tab("inbox")]);
    for (const name of ["inbox", "feed", "inbox"]) {
      act(() => void client.router.replace(`/${name}`));
      await drawnWithin(200);
      expect(document.title).toBe(name);
    }
    expect(asked).toEqual(["feed", "inbox"]);
  });

  test("never asks the head of a page its guard refuses", async () => {
    let asked = 0;
    const member: Screen = {
      segment: "member",
      guard: () => client.router.redirect("/signin"),
      head: () => {
        asked += 1;
        return <title>Members only</title>;
      },
    };
    await open("/en/home", [
      { segment: "home", head: <title>Home</title> },
      member,
      { segment: "signin", head: <title>Sign in</title> },
    ]);
    await push("/member");
    expect(document.title).toBe("Sign in");
    expect(asked).toBe(0);
  });

  test("is that of the level above when a head fails, which is asked again at the next visit", async () => {
    const warned = spyOn(Logger, "warn").mockImplementation(() => undefined);
    let isDown = true;
    const report = () => {
      if (isDown) throw new Error("down");
      return <title>Report</title>;
    };
    await open("/en/home", [
      { segment: "home", head: <title>Home</title> },
      { segment: "report", head: report },
    ]);
    await push("/report");
    expect(document.title).toBe(appName);
    expect(warned.mock.calls.map(([message]) => String(message))).toEqual([expect.stringContaining("/:lang/report")]);
    isDown = false;
    await push("/home?from=report");
    await back();
    expect(document.title).toBe("Report");
    warned.mockRestore();
  });

  describe("beside a page that reads the same record", () => {
    const recordOf = () => {
      const inflight = new InflightQueries((value) => structuredClone(value));
      const answer = { title: "Dune", isDown: false };
      const sent: string[] = [];
      const send = async (from: string) => {
        sent.push(from);
        await wait(50);
        if (answer.isDown) throw Object.assign(new Error("offline"), { error: "base.error.serverUnreachable" });
        return { title: answer.title };
      };
      const read = async (from: string) =>
        (await inflight.claimQuery("book:1", () => send(from)).value) as { title: string };
      const book: Screen = {
        segment: "book",
        draw: async () => <h1>{(await read("page")).title}</h1>,
        head: async () => <title>{(await read("head")).title}</title>,
      };
      return { answer, sent, book };
    };

    test("asks for it once, at a visit and at a refresh", async () => {
      const { answer, sent, book } = recordOf();
      const frame = await open("/en/home", [{ segment: "home", head: <title>Home</title> }, book]);
      await push("/book");
      expect([frame.text(), document.title]).toEqual(["Dune", "Dune"]);
      expect(sent).toEqual(["page"]);

      answer.title = "Emma";
      act(() => void client.router.refresh());
      await drawnWithin(200);
      expect([frame.text(), document.title]).toEqual(["Emma", "Emma"]);
      expect(sent).toEqual(["page", "page"]);
    });

    test("is titled once the line that failed both is back", async () => {
      const [warned, logged] = [spyOn(Logger, "warn"), spyOn(Logger, "error")];
      for (const log of [warned, logged]) log.mockImplementation(() => undefined);
      const retried = spyOn(Backoff, "delay").mockReturnValue(60_000);
      const { answer, sent, book } = recordOf();
      answer.isDown = true;
      const frame = await open("/en/home", [{ segment: "home", head: <title>Home</title> }, book]);
      await push("/book");
      expect([frame.isErrorShown(), document.title, sent]).toEqual([true, appName, ["page"]]);
      expect(warned).toHaveBeenCalledTimes(1);

      answer.isDown = false;
      act(() => void window.dispatchEvent(new Event("online")));
      await drawnWithin(600);
      expect([frame.text(), document.title, sent]).toEqual(["Dune", "Dune", ["page", "page"]]);
      for (const spy of [warned, logged, retried]) spy.mockRestore();
    });

    test("is not asked where the page sends the visitor on as it starts", async () => {
      const asked: string[] = [];
      const head = () => {
        asked.push("head");
        return <title>Old</title>;
      };
      const old: Screen = {
        segment: "old",
        head,
        draw: async () => {
          client.router.redirect("/cart");
          return null;
        },
      };
      await open("/en/home", [{ segment: "home" }, old, { segment: "cart", head: <title>Cart</title> }]);
      await push("/old");
      expect(document.title).toBe("Cart");
      expect(asked).toEqual([]);
    });
  });

  describe("beside a page that redirects after a request", () => {
    test("leaves it the way back to the page that sent the visitor there", async () => {
      let isChosen = true;
      let answer: Promise<void> | null = null;
      let asked = 0;
      const read = () => (answer ??= wait(1));
      const feed: Screen = {
        segment: "feed",
        head: <title>Feed</title>,
        draw: async () => {
          if (isChosen) return <main>feed</main>;
          client.router.redirect("/choose");
          return null;
        },
      };
      const choose: Screen = {
        segment: "choose",
        head: () => read().then(() => <title>Choose</title>),
        draw: async () => {
          asked += 1;
          await read();
          isChosen = true;
          client.router.redirect("/feed");
          return null;
        },
      };
      const frame = await open("/en/feed", [feed, choose]);
      isChosen = false;
      act(() => void client.router.refresh());
      await drawnWithin(900);
      expect([frame.text(), document.title, asked]).toEqual(["feed", "Feed", 1]);
    });

    test("keeps the next page from no redirect of its own while it still waits", async () => {
      const old: Screen = {
        segment: "old",
        head: () => wait(900).then(() => <title>Old</title>),
        draw: async () => {
          await wait(20);
          client.router.redirect("/signin");
          return null;
        },
      };
      let guarded = 0;
      const signin: Screen = {
        segment: "signin",
        guard: async () => {
          guarded += 1;
          await wait(100);
          client.router.redirect("/news");
          await wait(200);
        },
      };
      const news = { segment: "news", head: <title>News</title> };
      const frame = await open("/en/home", [{ segment: "home" }, old, signin, news]);
      await push("/old", 1500);
      expect([frame.text(), document.title, guarded]).toEqual(["news", "News", 1]);
    });
  });

  test("is asked again by a refresh of the page", async () => {
    let name = "Draft";
    await open("/en/note", [{ segment: "note", head: () => <title>{name}</title> }]);
    expect(document.title).toBe("Draft");
    name = "Final";
    act(() => void client.router.refresh());
    await drawnWithin(100);
    expect(document.title).toBe("Final");
  });

  test("is asked again for another account, whatever the entry was called for the last", async () => {
    let owner = "Ann";
    const head = () => <title>{`${owner}'s order`}</title>;
    await open("/en/home", [{ segment: "home" }, { segment: "order", head }, { segment: "cart" }]);
    await push("/order");
    expect(document.title).toBe("Ann's order");
    await push("/cart");
    owner = "Bob";
    act(() => client.setAuth({ jwt: jwtOf("bob") }));
    await back();
    expect(document.title).toBe("Bob's order");
    act(() => client.resetAuth());
  });

  test("a head that redirects once its page was left moves nobody", async () => {
    const late = async (): Promise<Head> => {
      await wait(500);
      client.router.redirect("/elsewhere");
      return null;
    };
    const frame = await open("/en/home", [
      { segment: "home" },
      { segment: "old", head: late },
      { segment: "elsewhere" },
      { segment: "cart", head: <title>Cart</title> },
    ]);
    await push("/old", 100);
    await push("/cart", 900);
    expect(frame.text()).toBe("cart");
    expect(document.title).toBe("Cart");
  });

  test("a title the server wrote for the address asked stands there, and is no other page's", async () => {
    await open(
      "/en/order?id=42",
      [
        { segment: "order", head: <title>Order</title> },
        { segment: "plain", head: undefined },
      ],
      "Order 42",
    );
    expect(document.title).toBe("Order 42");
    await push("/plain");
    expect(document.title).toBe(appName);
    await back();
    expect(document.title).toBe("Order 42");
    await push("/order?id=43");
    expect(document.title).toBe("Order");
  });

  test("a title the app writes itself stands until the app takes it away", async () => {
    await open("/en/home", [
      { segment: "home", head: <title>Home</title> },
      { segment: "cart", head: <title>Cart</title> },
    ]);
    document.title = "(3) Home";
    await push("/cart");
    expect(document.title).toBe("(3) Home");
    document.title = "Home";
    await back();
    expect(document.title).toBe("Home");
    await push("/cart");
    expect(document.title).toBe("Cart");
  });
});

describe("the page a CSR app draws in front", () => {
  const regions: ShadowRoot[] = [];
  const { attachShadow } = Element.prototype;
  const said = () => regions.at(-1)?.textContent;
  const focused = () => document.activeElement?.id;
  let shadows: Mock<typeof attachShadow>;
  beforeAll(() => {
    shadows = spyOn(Element.prototype, "attachShadow").mockImplementation(function (this: Element, init) {
      const root = attachShadow.call(this, init);
      regions.push(root);
      return root;
    });
  });
  afterAll(() => shadows.mockRestore());

  const slowHead = async () => {
    await wait(1500);
    return <title>Order 42</title>;
  };
  const screens: Screen[] = [
    {
      segment: "home",
      head: <title>Home</title>,
      draw: () => (
        <button type="button" id="open">
          open
        </button>
      ),
    },
    { segment: "order", transition: "stack", head: slowHead, draw: () => <h1 id="order">Order</h1> },
    { segment: "cart", head: <title>Cart</title>, draw: () => <input id="coupon" /> },
  ];

  const openInDocument = async () => {
    document.body.replaceChildren((await open("/en/home", screens)).container);
    act(() => document.getElementById("open")?.focus());
  };

  test("takes the focus as it is drawn, is said once its head has answered, and gives the focus back on a Back", async () => {
    await openInDocument();

    await push("/order");
    expect(focused()).toBe("order");
    expect(said()).toBe("");
    await drawnWithin(1500);
    expect(said()).toBe("Order 42");

    await back();
    expect(focused()).toBe("open");
    expect(said()).toBe("Home");
  });

  test("is not said once the visitor has moved on, nor again as it is refreshed", async () => {
    await openInDocument();
    await push("/order");
    await push("/cart");
    expect(said()).toBe("Cart");
    await drawnWithin(2000);
    expect(said()).toBe("Cart");
    act(() => client.router.refresh());
    await drawnWithin(600);
    expect(said()).toBe("Cart");
  });
});

describe("the title of a route", () => {
  const titled = (title: string) => async () => ({
    default: layout()
      .head(<title>{title}</title>)
      .render(({ children }) => children),
  });
  const modules = {
    "./__root_layout.tsx": async () => ({ default: () => null, generateHead: async () => <title>App</title> }),
    "./_index.tsx": async () => ({ default: page().render(() => "index") }),
    "./shop/_layout.tsx": titled("Shop"),
    "./shop/_index.tsx": async () => ({ default: page().render(() => "shop") }),
    "./shop/[itemId].tsx": async () => ({
      default: page()
        .param("itemId", String)
        .head(async ({ itemId }) => <title>{`Item ${itemId}`}</title>)
        .render(() => "item"),
    }),
    "./notes.tsx": async () => ({ default: page().render(() => "notes") }),
    "./notes/_layout.tsx": titled("Notes"),
    "./notes/one.tsx": async () => ({ default: page().render(() => "one") }),
  };
  const props = { params: { lang: "en", itemId: "7" }, searchParams: {} };
  const device = { info: { platform: "web" }, topSafeArea: 0, bottomSafeArea: 0 } as unknown as Device;

  const csrTitles = async (context: CsrRouteContext) => {
    const { pathRoutes } = (await CsrRouteTable.boot(context, { device, basePaths: null })).snapshot();
    const titles: Record<string, string> = {};
    for (const pathRoute of pathRoutes) {
      document.title = appName;
      CsrHead.begin();
      const { path } = pathRoute;
      CsrHead.follow({ ...props, href: path, pathname: path, search: "", hash: "", pathRoute }, undefined);
      await elapse(0);
      titles[pathRoute.path] = document.title;
    }
    return titles;
  };

  test("is what a server render writes, whether its module came with the bundle or with the visit", async () => {
    const served: Record<string, string> = {};
    for (const { path, resolveHead } of new RouteTreeBuilder(modules as never).build()) {
      const nodes = RouteHead.snapshotOf(await resolveHead?.(props))?.nodes;
      served[path] = nodes?.find(({ tag }) => tag === "title")?.text ?? "";
    }
    const { "./__root_layout.tsx": root, ...declared } = modules;
    const byVisit = Object.fromEntries(
      Object.entries(declared).map(([key, loader]) => {
        const args = key.includes("itemId") ? [{ kind: "param", name: "itemId" }] : [];
        return [key, { loader, isAsyncDefault: true, declaration: { args } }];
      }),
    );
    expect(served).toEqual({
      "/:lang": "App",
      "/:lang/shop": "Shop",
      "/:lang/shop/:itemId": "Item 7",
      "/:lang/notes": "App",
      "/:lang/notes/one": "Notes",
    });
    expect(await csrTitles(modules as never)).toEqual(served);
    expect(await csrTitles({ "./__root_layout.tsx": root, ...byVisit } as never)).toEqual(served);
  });
});
