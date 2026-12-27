import { afterEach, describe, expect, test } from "bun:test";
import { CsrLocation } from "./csrLocation";

const holder = globalThis as unknown as { window?: unknown; __AKAN_MOUNT__?: string };

const onPage = (href: string, mount?: string) => {
  const written: [string, string | undefined][] = [];
  const location = Object.assign(new URL(href), {
    assign: (to: string) => written.push(["assign", to]),
    replace: (to: string) => written.push(["relocate", to]),
  });
  const move = (kind: string) => (_state: unknown, _title: string, to?: string) => {
    written.push([kind, to]);
    if (to !== undefined) location.href = new URL(to, location.href).href;
  };
  holder.window = { location, history: { state: null, pushState: move("push"), replaceState: move("replace") } };
  if (mount === undefined) delete holder.__AKAN_MOUNT__;
  else holder.__AKAN_MOUNT__ = mount;
  return { written, at: new CsrLocation() };
};

afterEach(() => {
  delete holder.window;
  delete holder.__AKAN_MOUNT__;
});

describe("CsrLocation under a host's mount", () => {
  test("reads the route path without the mount, and writes every address with it", () => {
    const { at, written } = onPage("https://host.example/apps/ticket/en/list?tab=open#top", "/apps/ticket");
    expect([at.pathname, at.search, at.hash, at.href]).toEqual([
      "/en/list",
      "?tab=open",
      "#top",
      "/en/list?tab=open#top",
    ]);

    at.push(null, "/en/detail?id=1");
    expect(at.href).toBe("/en/detail?id=1");
    at.replace(null, "/en/detail?id=2");
    at.replace({ kept: true });
    at.assign("/404");
    at.relocate("/ko/list");
    at.assign("https://other.example/x");
    expect(written).toEqual([
      ["push", "/apps/ticket/en/detail?id=1"],
      ["replace", "/apps/ticket/en/detail?id=2"],
      ["replace", undefined],
      ["assign", "/apps/ticket/404"],
      ["relocate", "/apps/ticket/ko/list"],
      ["assign", "https://other.example/x"],
    ]);
  });

  test("reads the mount itself as the root, and an address outside it as it is", () => {
    expect(onPage("https://host.example/apps/ticket", "/apps/ticket").at.pathname).toBe("/");
    expect(onPage("https://host.example/apps/ticket/", "/apps/ticket").at.pathname).toBe("/");
    expect(onPage("https://host.example/apps/ticketing/en", "/apps/ticket").at.pathname).toBe("/apps/ticketing/en");
  });

  test("strip takes the origin and the mount off an address of this app, and leaves a route path alone", () => {
    const { at } = onPage("https://host.example/apps/ticket/en", "/apps/ticket");
    expect(at.strip("https://host.example/apps/ticket/en/list?x=1")).toBe("/en/list?x=1");
    expect(at.strip("https://host.example/apps/ticket?x=1")).toBe("/?x=1");
    expect(at.strip("/apps/ticket/en")).toBe("/apps/ticket/en");
    expect(at.strip("https://other.example/apps/ticket/en")).toBe("https://other.example/apps/ticket/en");
  });

  test("at the origin's root nothing is added or taken off", () => {
    const { at, written } = onPage("https://app.example/en/list");
    expect(at.pathname).toBe("/en/list");
    at.push(null, "/en/detail");
    at.assign("/404");
    expect(written).toEqual([
      ["push", "/en/detail"],
      ["assign", "/404"],
    ]);
    expect(at.strip("https://app.example/en/list")).toBe("/en/list");
  });
});

describe("CsrLocation while the browser undoes a pop", () => {
  const onEntry = (href: string, idx: number) => {
    const { at } = onPage(href, "/apps/ticket");
    at.onPop(() => undefined);
    const { history, location } = holder.window as { history: { state: unknown }; location: URL };
    history.state = { __akanRouter: { idx } };
    const land = (to: string, state: unknown) => {
      location.href = to;
      history.state = state;
    };
    return { at, land };
  };

  test("tells the whole address of the page on screen, not of the entry the browser stands on for a moment", () => {
    const { at, land } = onEntry("https://host.example/apps/ticket/en/detail?id=1#top", 1);
    expect(at.shownHref).toBe("https://host.example/apps/ticket/en/detail?id=1#top");
    at.observe();
    land("https://host.example/apps/ticket/en/list", { __akanRouter: { idx: 0 } });
    expect(at.shownHref).toBe("https://host.example/apps/ticket/en/detail?id=1#top");
    at.observe();
    expect(at.shownHref).toBe("https://host.example/apps/ticket/en/list");
  });

  test("takes a pop for the visitor's own while no router hears it", () => {
    const { at } = onPage("https://host.example/en/detail");
    const { history, location } = holder.window as { history: { state: unknown }; location: URL };
    history.state = { __akanRouter: { idx: 1 } };
    at.observe();
    location.href = "https://host.example/en/list";
    history.state = { __akanRouter: { idx: 0 } };
    const ran: string[] = [];
    at.onceBack(() => ran.push("at once"));
    expect([at.shownHref, ran]).toEqual(["https://host.example/en/list", ["at once"]]);
  });

  test("holds back what needs the page's own entry until the browser is on it again", () => {
    const { at, land } = onEntry("https://host.example/apps/ticket/en/detail", 1);
    const ran: string[] = [];
    at.observe();
    at.onceBack(() => ran.push("at once"));
    land("https://host.example/apps/ticket/en/list", { __akanRouter: { idx: 0 } });
    at.onceBack(() => ran.push("back again"));
    expect(ran).toEqual(["at once"]);

    land("https://host.example/apps/ticket/en/detail", { __akanRouter: { idx: 1 } });
    at.observe();
    at.observe();
    expect(ran).toEqual(["at once", "back again"]);
  });
});
