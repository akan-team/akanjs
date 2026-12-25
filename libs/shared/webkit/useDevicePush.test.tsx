import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import type { PushOff as PushOffClass } from "../../util/webkit/pushOff";

const originals = { window: globalThis.window, document: globalThis.document };

describe("useDevicePush", () => {
  const device = { selfId: "" as string, permission: "granted", token: "token-1" as string | null, isDown: false };
  const kept = new Map<string, string>();
  const told: string[] = [];
  const listeners = new Map<string, () => void>();
  let turnToken: (token: { token: string }) => void = () => undefined;
  let leave: () => void = () => undefined;
  let pushOff: typeof PushOffClass;

  const settled = async () => await Bun.sleep(5);
  const open = async () => {
    leave();
    const { useDevicePush } = await import("./useDevicePush");
    useDevicePush({
      onToken: ({ token }) => {
        if (device.isDown) throw new Error("base.error.serverUnreachable");
        told.push(token);
      },
      onNone: (permission) => void told.push(`none:${permission}`),
    });
    await settled();
    return told.splice(0);
  };
  const on = async (event: string) => {
    listeners.get(event)?.();
    await settled();
    return told.splice(0);
  };

  beforeEach(async () => {
    Object.assign(device, { selfId: "me", permission: "granted", token: "token-1", isDown: false });
    kept.clear();
    told.length = 0;
    listeners.clear();
    leave = () => undefined;
    const target = {
      visibilityState: "visible",
      addEventListener: (name: string, listener: () => void) => listeners.set(name, listener),
      removeEventListener: (name: string) => listeners.delete(name),
    };
    Object.defineProperty(globalThis, "window", { value: target, configurable: true, writable: true });
    Object.defineProperty(globalThis, "document", { value: target, configurable: true, writable: true });
    void mock.module("react", () => ({
      useRef: (first: unknown) => ({ current: first }),
      useEffect: (run: () => () => void) => void (leave = run()),
    }));
    void mock.module("akanjs/client", () => ({
      storage: {
        getItem: async (key: string) => await Promise.resolve(kept.get(key) ?? null),
        setItem: async (key: string, value: string) => await Promise.resolve(void kept.set(key, value)),
        removeItem: async (key: string) => await Promise.resolve(void kept.delete(key)),
      },
    }));
    ({ PushOff: pushOff } = await import("../../util/webkit/pushOff"));
    void mock.module("./cookie", () => ({ getLiveSelf: () => (device.selfId ? { id: device.selfId } : undefined) }));
    void mock.module("@libs/util/webkit", () => ({
      PushOff: pushOff,
      usePushNotification: () => ({
        getPermission: async () => await Promise.resolve(device.permission),
        getToken: async () => await Promise.resolve(device.token ? { token: device.token } : undefined),
        onTokenChange: (listener: typeof turnToken) => {
          turnToken = listener;
          return () => undefined;
        },
      }),
    }));
  });

  afterEach(() => {
    leave();
    for (const [key, value] of Object.entries(originals))
      Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  });

  it("registers the device again on every visit, once for a person", async () => {
    expect(await open()).toEqual(["token-1"]);
    expect(await on("online")).toEqual([]);
    expect(await on("visibilitychange")).toEqual([]);
    expect(await open()).toEqual(["token-1"]);
  });

  it("leaves a device alone whose person turned push off on it, on the next visit and when its token changes", async () => {
    await pushOff.keep("me", true);
    expect(await open()).toEqual(["none:granted"]);
    turnToken({ token: "token-2" });
    await settled();
    expect(told).toEqual([]);
    await pushOff.keep("me", false);
    expect(await open()).toEqual(["token-1"]);
  });

  it("still registers it for the next person who signs in there", async () => {
    await pushOff.keep("me", true);
    await open();
    device.selfId = "";
    await on("akan:auth");
    device.selfId = "other";
    expect(await on("akan:auth")).toEqual(["token-1"]);
  });

  it("registers as soon as the person comes back from allowing notifications in the system's settings", async () => {
    device.permission = "denied";
    expect(await open()).toEqual(["none:denied"]);
    device.permission = "granted";
    expect(await on("visibilitychange")).toEqual(["token-1"]);
    expect(await on("visibilitychange")).toEqual([]);
  });

  it("tries again once the server is back", async () => {
    device.isDown = true;
    expect(await open()).toEqual([]);
    device.isDown = false;
    expect(await on("online")).toEqual(["token-1"]);
  });
});
