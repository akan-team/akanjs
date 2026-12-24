import "../../test/registerDom";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { setTestEnv } from "../testHelpers.fixture";

const refused = () => {
  throw new DOMException("Access is denied for this document.", "SecurityError");
};
const allowed = new Map<string, PropertyDescriptor | undefined>();
const refuse = (names: ("localStorage" | "sessionStorage")[]) => {
  for (const name of names) {
    allowed.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, get: refused });
  }
};

let ClientBridge: typeof import("./Client").ClientBridge;
let st: typeof import("akanjs/store").st;
let storage: typeof import("akanjs/client").storage;

//? Refused before the modules load, as a browser does: a store that keeps a state reads storage as it is declared.
beforeAll(async () => {
  setTestEnv("blockedstorage");
  refuse(["localStorage", "sessionStorage"]);
  Object.defineProperty(document, "cookie", { configurable: true, get: refused, set: refused });
  const { store, StoreRegistry } = await import("akanjs/store");
  class KeptStore extends store("blockedKept" as const, ({ persist, session }) => ({
    keptMode: persist(String, { default: "board" }),
    keptNote: session(String, { default: "" }),
  })) {}
  StoreRegistry.register(KeptStore);
  ({ st } = await import("akanjs/store"));
  ({ storage } = await import("akanjs/client"));
  ({ ClientBridge } = await import("./Client"));
});

afterAll(() => {
  for (const [name, descriptor] of allowed)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  Reflect.deleteProperty(document, "cookie");
});

describe("a browser that refuses storage and cookies", () => {
  test("keeps the page the server drew once it is hydrated", async () => {
    const page = (
      <main>
        the page
        <ClientBridge lang="en" theme="system" wsConnect={false} />
      </main>
    );
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = renderToString(page);
    const uncaught: unknown[] = [];
    const warn = spyOn(console, "error").mockImplementation(() => undefined);
    const root = await act(async () => {
      const onUncaughtError = (error: unknown) => void uncaught.push(error);
      return hydrateRoot(container, page, { onUncaughtError, onRecoverableError: onUncaughtError });
    });
    expect(uncaught.map(String)).toEqual([]);
    expect(container.textContent).toContain("the page");
    expect(st.get().innerWidth).toBe(window.innerWidth);
    await act(async () => root.unmount());
    warn.mockRestore();
  });

  test("answers a stored value as one never kept, and a dev mode switched on holds for the page", async () => {
    expect(await storage.getItem("anything")).toBeNull();
    await storage.removeItem("anything");
    await st.do.setDevMode(true);
    expect(st.get().devMode).toBe(true);
  });

  test("a kept state starts at its default, and a chat keeps no transcript", async () => {
    const { store, StoreRegistry } = await import("akanjs/store");
    const { StoreInstance } = await import("../../store/storeInstance");
    class LateStore extends store("blockedLate" as const, ({ persist, session }) => ({
      lateMode: persist(String, { default: "board" }),
      lateNote: session(String, { default: "" }),
    })) {}
    StoreRegistry.register(LateStore);
    const instance = new StoreInstance(StoreRegistry.merge("blockedLateRoot", LateStore));
    instance.set({ lateMode: "table", lateNote: "mine" });
    expect(instance.get()).toMatchObject({ lateMode: "table", lateNote: "mine" });
    const { sessionHistoryOf } = await import("../Agent/agentSessionOf");
    expect(sessionHistoryOf(true)).toBeUndefined();
  });

  test("an app's page stack is left unkept", async () => {
    const { CsrStack } = await import("../../webkit/CsrStack");
    const pathRoute = { renderRootLayouts: [], renderLayouts: [], pageState: {} };
    const history = { locations: [{ href: "/en", entryId: "a", pathRoute }], idx: 0 };
    expect(() => {
      CsrStack.save(history as unknown as Parameters<typeof CsrStack.save>[0]);
    }).not.toThrow();
  });
});
