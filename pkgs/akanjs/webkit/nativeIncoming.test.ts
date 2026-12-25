import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { until } from "akanjs/test/until";

const session = { person: "anon" };
mock.module("../client/sessionIdentity", () => ({ sessionPerson: () => session.person }));

let host: MockHost | null = null;
let page = new EventTarget();
const original = globalThis.window;
const inbox = { arrived: 0, calls: [] as string[] };

const install = ({ incomingPage, supported = true }: { incomingPage?: string; supported?: boolean }) => {
  host = installMockHost({
    platform: "android",
    plugins: supported
      ? {
          incoming: {
            methods: {
              list: () => ({ items: [], receiving: 0 }),
              setAccount: ({ account }: { account: string | null }) => void inbox.calls.push(`account ${account}`),
              takeArrived: () => {
                inbox.calls.push("take");
                const count = inbox.arrived;
                inbox.arrived = 0;
                return { count };
              },
            },
            events: ["changed"],
          },
        }
      : {},
  });
  Object.assign(page, { __AKAN_MOBILE_TARGET__: { name: "default", ...(incomingPage ? { incomingPage } : {}) } });
  Object.assign(globalThis, { window: page });
};

beforeEach(() => {
  page = new EventTarget();
  inbox.arrived = 0;
  inbox.calls = [];
  session.person = "anon";
});

afterEach(() => {
  host?.uninstall();
  host = null;
  Object.assign(globalThis, { window: original });
});

const listen = async () => {
  const { NativeIncoming } = await import("./nativeIncoming");
  const opened: string[] = [];
  return { opened, stop: new NativeIncoming((href) => opened.push(href)).listen() };
};
const takes = () => inbox.calls.filter((call) => call === "take").length;

describe("NativeIncoming", () => {
  test("opens the page for what arrived before the app was up, and once for each later one", async () => {
    install({ incomingPage: "/incoming" });
    session.person = "ann";
    inbox.arrived = 1;
    const { opened, stop } = await listen();
    await until(() => opened.length === 1);
    expect(inbox.calls).toEqual(["account ann", "take"]);
    expect(opened).toEqual(["/incoming"]);
    await until(() => host?.subscriptions("incoming", "changed") === 1);
    host?.emit("incoming", "changed", {});
    await until(() => takes() === 2);
    inbox.arrived = 2;
    host?.emit("incoming", "changed", {});
    await until(() => opened.length > 1);
    expect(takes()).toBe(3);
    expect(opened).toEqual(["/incoming", "/incoming"]);
    stop();
  });

  test("tells the inbox who signed in, and nobody after a sign-out", async () => {
    install({ incomingPage: "/incoming" });
    const { stop } = await listen();
    await until(() => takes() === 1);
    session.person = "ann";
    page.dispatchEvent(new Event("akan:auth"));
    session.person = "anon";
    page.dispatchEvent(new Event("akan:auth"));
    await until(() => inbox.calls.length === 4);
    expect(inbox.calls).toEqual(["account null", "take", "account ann", "account null"]);
    stop();
    page.dispatchEvent(new Event("akan:auth"));
    await Promise.resolve();
    expect(inbox.calls).toHaveLength(4);
  });

  test("an app that names no page, or whose binary is older than the inbox, asks for nothing", async () => {
    install({});
    const quiet = await listen();
    await import("akanjs/client/native/incoming");
    expect([inbox.calls, quiet.opened]).toEqual([[], []]);
    host?.uninstall();
    install({ incomingPage: "/incoming", supported: false });
    const old = await listen();
    await import("akanjs/client/native/incoming");
    expect([host?.requests.length, old.opened]).toEqual([0, []]);
    old.stop();
  });
});
