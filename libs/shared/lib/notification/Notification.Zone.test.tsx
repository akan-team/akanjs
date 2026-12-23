import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";

const originalWindow = globalThis.window;
const cleanups: Array<() => void> = [];
const registered: string[] = [];
const page = { self: undefined as { id: string } | undefined };
const pushToken = { token: "t1", provider: "fcm", platform: "web", deviceId: "d1" };
let rotate: (token: typeof pushToken) => void = () => undefined;

let Initialize: typeof import("./Notification.Zone").Initialize;

beforeAll(async () => {
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  mock.module("react", () => ({
    useEffect: (effect: () => () => void) => {
      cleanups.push(effect());
    },
  }));
  mock.module("@libs/shared/client", () => ({
    st: {
      do: {
        loadPushState: async () => undefined,
        registerPushToken: async ({ token }: { token: string }) => {
          registered.push(`${page.self?.id}:${token}`);
        },
      },
    },
  }));
  mock.module("@libs/shared/webkit", () => ({ getSelf: () => page.self }));
  mock.module("@libs/util/webkit", () => ({
    usePushNotification: () => ({
      getPermission: async () => "granted",
      getToken: async () => pushToken,
      onTokenChange: (listener: typeof rotate) => {
        rotate = listener;
        return () => {
          rotate = () => undefined;
        };
      },
    }),
  }));
  ({ Initialize } = await import("./Notification.Zone"));
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  registered.length = 0;
  page.self = undefined;
});

afterAll(() => {
  Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
});

const auth = async (id?: string) => {
  page.self = id ? { id } : undefined;
  window.dispatchEvent(new Event("akan:auth"));
  await Bun.sleep(1);
};

describe("Notification.Zone.Initialize", () => {
  test("registers nothing for a guest, and the device once for whoever signs in without a reload", async () => {
    Initialize({});
    await Bun.sleep(1);
    rotate({ ...pushToken, token: "t2" });
    expect(registered).toEqual([]);

    await auth("u1");
    await auth("u1");
    await auth();
    await auth("u2");
    expect(registered).toEqual(["u1:t1", "u2:t1"]);
  });

  test("hands on a rotated token of a signed-in member", async () => {
    page.self = { id: "u1" };
    Initialize({});
    await Bun.sleep(1);
    rotate({ ...pushToken, token: "t2" });
    await Bun.sleep(1);
    expect(registered).toEqual(["u1:t1", "u1:t2"]);
  });
});
