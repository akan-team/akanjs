import "../../test/registerDom";
import { afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import { PendingNavigation } from "../../client/pendingNavigation";
import { TabHistory } from "../../test/tabHistory.fixture";
import { mount, setTestEnv, waitFor } from "../testHelpers.fixture";

let ClientSsrBridge: typeof import("./Client").ClientSsrBridge;
let ShellState: typeof import("akanjs/client").ShellState;
let router: typeof import("akanjs/client").router;
let csrLocation: typeof import("akanjs/client").csrLocation;
let usePageLocation: typeof import("../../webkit/usePageLocation").usePageLocation;

beforeAll(async () => {
  setTestEnv("bridgetest");
  (window as unknown as { happyDOM: { setURL: (url: string) => void } }).happyDOM.setURL("http://localhost/en/from");
  ({ ShellState, router, csrLocation } = await import("akanjs/client"));
  ({ usePageLocation } = await import("../../webkit/usePageLocation"));
  ({ ClientSsrBridge } = await import("./Client"));
});

describe("ClientSsrBridge", () => {
  afterEach(() => {
    PendingNavigation.clear();
    globalThis.__AKAN_RSC_NAVIGATE__ = undefined;
  });

  test("the store's path follows a navigation the RSC client started itself, as a redirect does", () => {
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    expect(ShellState.get().pathname).toBe("/en/from");

    act(() => {
      PendingNavigation.begin("http://localhost/en/to?step=2");
    });

    expect(ShellState.get()).toMatchObject({ pathname: "/en/to", path: "/to", searchParams: { step: "2" } });
    unmount();
  });

  test("router.back() gives up a push whose page has not come, and else goes back in the history", () => {
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    const historyBack = spyOn(window.history, "back").mockImplementation(() => undefined);
    const drop = mock(() => PendingNavigation.clear());
    act(() => {
      PendingNavigation.begin("http://localhost/en/to").drop = drop;
      router.back();
    });
    expect([drop.mock.calls.length, historyBack.mock.calls.length]).toEqual([1, 0]);
    expect(ShellState.get().pathname).toBe("/en/from");

    act(() => void router.back());
    expect([drop.mock.calls.length, historyBack.mock.calls.length]).toEqual([1, 1]);
    historyBack.mockRestore();
    unmount();
  });

  test("the store stays on the page on screen while the browser undoes a Back that gave up a pressed page", async () => {
    const entries = new TabHistory("http://localhost/en/list");
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    csrLocation.push({}, "/en/from?tab=2");
    act(() => {
      PendingNavigation.begin("http://localhost/en/to").drop = () => PendingNavigation.clear();
    });
    expect(ShellState.get().path).toBe("/to");

    act(() => window.history.back());
    await waitFor(() => PendingNavigation.entry() === null);
    await waitFor(() => window.location.pathname === "/en/from");

    expect(ShellState.get()).toMatchObject({ pathname: "/en/from", path: "/from", searchParams: { tab: "2" } });
    entries.restore();
    unmount();
  });

  test("a page asked for right after two backs is opened over the page the second lands on", async () => {
    const entries = new TabHistory("http://localhost/en/list");
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    csrLocation.push({}, "/en/item");
    csrLocation.push({}, "/en/photo");
    const asked: [string, string][] = [];
    globalThis.__AKAN_RSC_NAVIGATE__ = async (href) => void asked.push([window.location.pathname, href]);

    act(() => {
      router.back();
      router.back();
      router.push("/to");
    });
    await act(async () => await router.navigation());
    await Bun.sleep(5 * TabHistory.landingMs);
    expect(asked).toEqual([["/en/list", "/en/to"]]);
    expect(window.location.pathname).toBe("/en/list");
    entries.restore();
    unmount();
  });

  test("a page asked for right after router.back() is opened over the page the back lands on", async () => {
    const entries = new TabHistory("http://localhost/en/list");
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    csrLocation.push({}, "/en/from");
    const asked: [string, string][] = [];
    globalThis.__AKAN_RSC_NAVIGATE__ = async (href) => void asked.push([window.location.pathname, href]);

    act(() => {
      router.back();
      router.push("/to");
    });
    await act(async () => await router.navigation());
    expect(asked).toEqual([["/en/list", "/en/to"]]);
    expect(ShellState.get().path).toBe("/to");

    csrLocation.push({}, "/en/from");
    asked.splice(0);
    act(() => {
      router.back();
      router.replace("/from?tab=2", { shallow: true });
    });
    expect(asked).toEqual([["/en/from", "/en/from?tab=2"]]);
    await waitFor(() => window.location.pathname === "/en/list");

    csrLocation.push({}, "/en/from");
    asked.splice(0);
    act(() => {
      router.back();
      router.redirect("/gate");
    });
    expect(asked).toEqual([["/en/from", "/en/gate"]]);
    entries.restore();
    unmount();
  });

  test("a refresh asked for while a navigation loads leaves the store on the page it goes to", () => {
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    act(() => {
      PendingNavigation.begin("http://localhost/en/to?step=2");
      router.refresh();
    });
    expect(ShellState.get()).toMatchObject({ pathname: "/en/to", path: "/to", searchParams: { step: "2" } });

    act(() => {
      PendingNavigation.clear();
      router.refresh();
    });
    expect(ShellState.get()).toMatchObject({ pathname: "/en/from", path: "/from" });
    unmount();
  });

  test("a navigation to the location a push already moved the store to writes nothing", () => {
    const { unmount } = mount(<ClientSsrBridge lang="en" />);
    act(() => ShellState.set({ pathname: "/en/chat/b", path: "/chat/b", searchParams: { thread: "1" } }));
    let writes = 0;
    const unsubscribe = ShellState.subscribe(() => {
      writes += 1;
    });

    act(() => {
      PendingNavigation.begin("http://localhost/en/chat/b?thread=1");
    });
    unsubscribe();

    expect(writes).toBe(0);
    unmount();
  });

  test("a shallow replace writes the store's query before it returns, so a field kept in the URL reads back each keystroke", () => {
    const asked: string[] = [];
    globalThis.__AKAN_RSC_NAVIGATE__ = async (href, options) => void (options?.shallow && asked.push(href));
    const Probe = () => <p>{JSON.stringify(usePageLocation().searchParams)}</p>;
    const { container, unmount } = mount(
      <>
        <ClientSsrBridge lang="en" />
        <Probe />
      </>,
    );

    let afterFirst: unknown;
    act(() => {
      router.replace("/from?name=pi", { shallow: true, scrollToTop: false });
      afterFirst = ShellState.get().searchParams;
      router.replace("/from?name=pika", { shallow: true, scrollToTop: false });
    });

    expect(afterFirst).toEqual({ name: "pi" });
    expect(container.textContent).toBe(JSON.stringify({ name: "pika" }));
    expect(asked.map((href) => new URL(href, "http://localhost").search)).toEqual(["?name=pi", "?name=pika"]);
    unmount();
  });
});
