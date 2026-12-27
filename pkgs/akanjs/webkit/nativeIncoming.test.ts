import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { until } from "akanjs/test/until";
import type { AuthEventDetail } from "../client/cookie";

const session = { person: "anon" };
mock.module("../client/sessionIdentity", () => ({ sessionOwner: () => session.person }));

let host: MockHost | null = null;
let page = new EventTarget();
const original = globalThis.window;
const inbox = { arrived: 0, calls: [] as string[] };

interface Installed {
  incomingPage?: string;
  supported?: boolean;
  /** A desktop app instead of a phone's, in its own window or in one beside it. */
  desktop?: "main" | "companion";
}

const install = ({ incomingPage, supported = true, desktop }: Installed) => {
  host = installMockHost({
    platform: desktop ? "linux" : "android",
    plugins: supported
      ? {
          ...(desktop ? { window: { methods: { list: () => [{ id: 1, auxiliary: desktop === "companion" }] } } } : {}),
          incoming: {
            methods: {
              list: () => ({ items: [], receiving: 0 }),
              takeArrived: () => {
                inbox.calls.push("take");
                const count = inbox.arrived;
                inbox.arrived = 0;
                return { count };
              },
            },
            events: ["changed"],
          },
          account: {
            methods: {
              set: ({ account }: { account: string | null }) => void inbox.calls.push(`account ${account}`),
            },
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
  const { NativeAccount } = await import("./nativeAccount");
  const { NativeIncoming } = await import("./nativeIncoming");
  NativeAccount.listen();
  const opened: string[] = [];
  return { opened, stop: new NativeIncoming((href) => opened.push(href)).listen() };
};
const signIn = (person: string) => {
  session.person = person;
  page.dispatchEvent(new CustomEvent<AuthEventDetail>("akan:auth", { detail: { fromTab: false } }));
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

  test("a file opened with a desktop app opens the page too, in the app's own window alone", async () => {
    install({ incomingPage: "/incoming", desktop: "companion" });
    inbox.arrived = 1;
    const beside = await listen();
    await until(() => host?.requests.some(({ method }) => method === "list") ?? false);
    host?.emit("incoming", "changed", {});
    await until(() => (host?.requests.filter(({ method }) => method === "list").length ?? 0) > 1);
    beside.stop();
    expect([takes(), beside.opened]).toEqual([0, []]);
    host?.uninstall();
    install({ incomingPage: "/incoming", desktop: "main" });
    const { opened, stop } = await listen();
    await until(() => opened.length === 1);
    expect(opened).toEqual(["/incoming"]);
    stop();
  });

  test("asks only once the shell knows who is signed in, and tells it itself no more", async () => {
    install({ incomingPage: "/incoming" });
    const { stop } = await listen();
    await until(() => takes() === 1);
    signIn("ann");
    signIn("anon");
    await until(() => inbox.calls.length === 4);
    expect(inbox.calls).toEqual(["account null", "take", "account ann", "account null"]);
    stop();
  });

  test("an app that names no page, or whose binary is older than the inbox, asks for nothing", async () => {
    install({});
    const quiet = await listen();
    await import("akanjs/client/native/incoming");
    expect([takes(), quiet.opened]).toEqual([0, []]);
    host?.uninstall();
    install({ incomingPage: "/incoming", supported: false });
    const old = await listen();
    await import("akanjs/client/native/incoming");
    expect([host?.requests.length, old.opened]).toEqual([0, []]);
    old.stop();
  });
});
