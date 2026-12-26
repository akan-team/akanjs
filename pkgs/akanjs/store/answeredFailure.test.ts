import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import type { FetchPolicy } from "akanjs/common";
import { restoreRemoteError } from "akanjs/fetch";
import { isTold, quietAnswered } from "../common/answeredFailure";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("answeredfailures");

class AnsweredStore extends store("answered" as const, () => ({ toasts: [] as string[] })) {
  static silent = ["refreshQuietly"] satisfies (keyof AnsweredStore)[];
  showMessage({ key }: { key: string }) {
    this.set({ toasts: [...this.get().toasts, key] });
  }
  async refreshQuietly() {
    throw new Error("silent failure");
  }
  async signin() {
    throw restoreRemoteError({ error: "answered.error.wrongPassword" }, 401);
  }
  async breakDown() {
    throw new TypeError("a bug in the action");
  }
  async readCount(_policy?: FetchPolicy) {
    throw restoreRemoteError({ error: "base.error.gatewayTimeout" }, 504);
  }
}
StoreRegistry.register(AnsweredStore);
const instance = new StoreInstance(StoreRegistry.merge("answeredRoot", AnsweredStore));

const reported: unknown[] = [];
const report = (event: Event) => reported.push((event as PromiseRejectionEvent).reason);

const failureOf = (run: () => unknown) =>
  Promise.resolve(run()).then(
    () => expect.unreachable(),
    (error: unknown) => error,
  );
const rejectUnhandled = (reason: unknown) => {
  const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason });
  window.dispatchEvent(event);
  return event;
};

afterEach(() => {
  window.removeEventListener("unhandledrejection", report);
  reported.length = 0;
});

describe("answered failures", () => {
  test("a failure the user was told of is no uncaught error of the handler that awaited the action", async () => {
    quietAnswered();
    window.addEventListener("unhandledrejection", report);
    const told = await failureOf(() => instance.do.signin());
    const silent = await failureOf(() => instance.do.refreshQuietly());

    expect(told).toMatchObject({ error: "answered.error.wrongPassword" });
    expect(rejectUnhandled(told).defaultPrevented).toBe(true);
    expect(rejectUnhandled(silent).defaultPrevented).toBe(true);
    expect(reported).toEqual([]);
    expect(instance.get().toasts).toEqual(["signin"]);
  });

  test("a read the page made by itself fails with no message, and is no uncaught error either", async () => {
    quietAnswered();
    window.addEventListener("unhandledrejection", report);
    instance.set({ toasts: [] });
    const quiet = await failureOf(() => instance.do.readCount({ untilAnswered: true }));
    expect(rejectUnhandled(quiet).defaultPrevented).toBe(true);
    expect(instance.get().toasts).toEqual([]);
    await failureOf(() => instance.do.readCount());
    expect(instance.get().toasts).toEqual(["readCount"]);
  });

  test("a bug in an action, and a failure no action answered, are still reported", async () => {
    quietAnswered();
    window.addEventListener("unhandledrejection", report);
    const bug = await failureOf(() => instance.do.breakDown());
    const elsewhere = restoreRemoteError({ error: "answered.error.wrongPassword" }, 401);

    expect(rejectUnhandled(bug).defaultPrevented).toBe(false);
    expect(rejectUnhandled(elsewhere).defaultPrevented).toBe(false);
    expect(rejectUnhandled("text").defaultPrevented).toBe(false);
    expect(reported).toEqual([bug, elsewhere, "text"]);
    expect([isTold(bug), isTold(elsewhere)]).toEqual([true, false]);
  });
});
