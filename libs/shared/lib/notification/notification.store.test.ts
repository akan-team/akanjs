import { beforeEach, describe, expect, it, mock } from "bun:test";
import type { NotificationStore } from "./notification.store";

const network = { isDown: false, back: Promise.withResolvers<void>() };
const answer = async <T>(value: T) => {
  await Promise.resolve();
  if (network.isDown) throw new Error("base.error.serverUnreachable");
  return value;
};
const answerOnceBack = async <T>(value: T, policy?: { untilAnswered?: boolean }) => {
  if (network.isDown && policy?.untilAnswered) await network.back.promise;
  return await answer(value);
};

const offOf = new Map<string, boolean>();
const connected: string[] = [];

class FakeRoot {
  state: Record<string, unknown> = { deviceToken: null, pushPermission: "default", pushRegistered: "unknown" };
  get() {
    return this.state;
  }
  set(patch: Record<string, unknown>) {
    this.state = { ...this.state, ...patch };
  }
}

describe("Notification Store", () => {
  let notifications: NotificationStore;

  beforeEach(async () => {
    void mock.module("akanjs/store", () => ({ store: () => FakeRoot }));
    void mock.module("@libs/shared/client", () => ({ msg: {} }));
    void mock.module("@libs/shared/webkit", () => ({ getLiveSelf: () => ({ id: "me" }) }));
    void mock.module("@libs/util/webkit", () => ({
      PushOff: { keep: async (userId: string, isOff: boolean) => await Promise.resolve(void offOf.set(userId, isOff)) },
      DesktopPush: { connect: async (userId: string) => await Promise.resolve(void connected.push(userId)) },
    }));
    offOf.clear();
    connected.length = 0;
    void mock.module("../useClient", () => ({
      sig: {},
      fetch: {
        hasNotiDeviceTokenOfSelf: async (token: string, policy?: { untilAnswered?: boolean }) =>
          await answerOnceBack(token === "token-1", policy),
        addNotiDeviceTokenOfSelf: async ({ token }: { token: string }) => await answer(token !== "refused"),
        subNotiDeviceTokenOfSelf: async () => await answer(true),
      },
    }));
    const { NotificationStore: Store } = await import("./notification.store");
    notifications = new Store();
    network.isDown = false;
    network.back = Promise.withResolvers<void>();
  });

  it("does not know whether push is on while the server is out of reach, and knows once it is back", async () => {
    network.isDown = true;
    const read = notifications.loadPushState("token-1", "granted");
    expect(notifications.get()).toMatchObject({
      deviceToken: "token-1",
      pushPermission: "granted",
      pushRegistered: "unknown",
    });
    network.isDown = false;
    network.back.resolve();
    await read;
    expect(notifications.get().pushRegistered).toBe(true);
  });

  it("drops an answer about a token this device no longer has", async () => {
    network.isDown = true;
    const late = notifications.loadPushState("token-1", "granted");
    await notifications.loadPushState(null, "denied");
    network.isDown = false;
    network.back.resolve();
    await late;
    expect(notifications.get()).toMatchObject({ deviceToken: null, pushRegistered: false });
  });

  it("tells whoever renews a token that it was not stored, so that it is tried again, but not the person", async () => {
    const { NotificationStore: Store } = await import("./notification.store");
    network.isDown = true;
    await expect(notifications.renewPushToken({ token: "token-1" } as never)).rejects.toThrow();
    expect(Store.silent).toEqual(["renewPushToken"]);
    expect(notifications.get().pushRegistered).toBe("unknown");
  });

  it("remembers that the person turned push off here, until they turn it on: a renewed token says nothing of either", async () => {
    await notifications.renewPushToken({ token: "token-1" } as never);
    expect(offOf.size).toBe(0);
    await notifications.unregisterPushToken("token-1");
    expect([offOf.get("me"), notifications.get().pushRegistered]).toEqual([true, false]);
    await notifications.registerPushToken({ token: "token-1" } as never);
    expect([offOf.get("me"), notifications.get().pushRegistered]).toEqual([false, true]);
  });

  it("has a desktop connect once its token is stored, and only then", async () => {
    const desktop = { provider: "akan", platform: "macos" };
    await notifications.renewPushToken({ ...desktop, token: "refused" } as never);
    expect([connected, notifications.get().pushRegistered]).toEqual([[], "unknown"]);
    await notifications.renewPushToken({ provider: "fcm", token: "token-1" } as never);
    expect(connected).toEqual([]);
    await notifications.renewPushToken({ ...desktop, token: "token-1" } as never);
    expect([connected, notifications.get().pushRegistered]).toEqual([["me"], true]);
  });

  it("keeps push on when turning it off did not reach the server", async () => {
    await notifications.registerPushToken({ token: "token-1" } as never);
    network.isDown = true;
    await expect(notifications.unregisterPushToken("token-1")).rejects.toThrow();
    expect([offOf.get("me"), notifications.get().pushRegistered]).toEqual([false, true]);
  });
});
