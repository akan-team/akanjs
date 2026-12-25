import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { background } from "../client/background";
import { registerClientRuntime } from "../client/clientRuntime";
import { initAuth, resetAuth, setAuth } from "../client/cookie";
import { MemoryStorage } from "../store/store.fixture";
import { configureTestEnv } from "../test/testBaseEnv";
import { NativeAccount } from "./nativeAccount";

const tokenOf = (claims: Record<string, unknown>) =>
  `header.${Buffer.from(JSON.stringify({ appName: "board", environment: "testing", ...claims })).toString("base64url")}.signature`;

const told: { account: string | null; signedOut?: boolean }[] = [];
let host: MockHost;
const { window: realWindow, localStorage: realStorage } = globalThis;

beforeEach(() => {
  configureTestEnv("board");
  mock.module("../client/storage", () => ({
    secretStorage: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined },
  }));
  const page = Object.assign(new EventTarget(), { location: new URL("http://localhost/en") });
  Object.defineProperty(globalThis, "window", { value: page, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: new MemoryStorage(), configurable: true });
  const instance = { jwt: null as string | null };
  registerClientRuntime({ fetch: { instance, setJwt: (jwt: string | null) => void (instance.jwt = jwt) } } as never);
  host = installMockHost({
    platform: "android",
    plugins: {
      account: {
        methods: {
          set: (mark: { account: string | null }) => void told.push(mark),
          left: () => ({ left: { track: 12 } }),
        },
      },
    },
  });
});

afterEach(() => {
  told.length = 0;
  host.uninstall();
  Object.defineProperty(globalThis, "window", { value: realWindow, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: realStorage, configurable: true });
});

const heard = async (count: number) => {
  for (let turn = 0; turn < 200 && told.length < count; turn++) await Bun.sleep(1);
  expect(told).toHaveLength(count);
  return told;
};

describe("NativeAccount", () => {
  test("says who is signed in, and whether they signed out or their session ended by itself", async () => {
    NativeAccount.listen();
    initAuth({ jwt: tokenOf({ self: { id: "ann" }, sid: "1" }) });
    setAuth({ jwt: tokenOf({ self: { id: "ann" }, sid: "2" }) });
    resetAuth({ sessionEnded: true });
    setAuth({ jwt: tokenOf({ self: { id: "ann" }, me: { id: "root" } }) });
    setAuth({ jwt: tokenOf({ self: { id: "ben" } }) });
    resetAuth();
    const [ann, again, ended, besideAdmin, ben, left] = await heard(6);
    expect(ann?.account).toBeString();
    expect(again).toEqual(ann);
    expect(ended).toEqual({ account: null });
    expect(besideAdmin).toEqual(ann);
    expect(ben?.account).not.toBe(ann?.account);
    expect(left).toEqual({ account: null, signedOut: true });
  });

  test("asks the shell what waits, and nobody in a browser", async () => {
    expect(await background.left()).toEqual({ track: 12 } as never);
    host.uninstall();
    expect(await background.left()).toEqual({});
  });
});
