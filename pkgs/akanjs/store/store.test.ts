import { describe, expect, mock, spyOn, test } from "bun:test";
import {
  ACTION_META,
  DataList,
  getEnv,
  Int,
  SLICE_META,
  STATE_DERIVED_META,
  STATE_INIT_META,
  STATE_META,
} from "akanjs/base";
import { Translator } from "akanjs/client/translator";
import { AbortSignals, Logger } from "akanjs/common";
import { ConstantRegistry, MAX_PAGE_SIZE, via } from "akanjs/constant";
import { type ClientSignal, HttpClient, restoreRemoteError } from "akanjs/fetch";
import type { SerializedSignal } from "akanjs/signal";
import { isValidElement } from "react";
import { LiveReads, type LiveRoomReads, type LiveSubscribePolicy } from "../fetch/client/liveReads";
import { notedOldPage } from "../fetch/client/oldPage";
import { ReadRound } from "../fetch/client/readRound";
import type { RootStoreCls } from "./rootStore";
import { store, type StoreCls } from "./store";
import { laterMoment, MemoryStorage, setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

const StoreTestInput = via((f) => ({
  title: f(String),
  count: f(Int, { default: 0 }),
  tags: f([String]),
  settings: f(Map, { of: String, default: () => new Map<string, string>() }).optional(),
}));
const StoreTestObject = via(StoreTestInput, (f) => ({
  memo: f(String).optional(),
}));
const StoreTestLight = via(StoreTestObject, ["title"] as const, () => ({}));
const StoreTestFull = via(StoreTestObject, StoreTestLight, () => ({}));
const StoreTestInsight = via(StoreTestFull, (f) => ({
  count: f(Int, { default: 0 }),
}));
const storeTestConstant = ConstantRegistry.buildModel(
  "storeTestItem",
  StoreTestInput,
  StoreTestObject,
  StoreTestFull,
  StoreTestLight,
  StoreTestInsight,
  { StoreTestInput, StoreTestObject, StoreTestFull, StoreTestLight, StoreTestInsight },
);
const setupEnv = () => setTestEnv("storetest");

const installBrowser = (searchParams: Record<string, string | string[]> = {}) => {
  const localStorage = new MemoryStorage();
  const sessionStorage = new MemoryStorage();
  const win = {
    localStorage,
    addEventListener: () => undefined,
    sessionStorage,
    location: { pathname: "/store-test", protocol: "http:", hostname: "localhost", host: "localhost" },
  };
  Object.defineProperty(globalThis, "window", { value: win, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: sessionStorage, configurable: true });
  return { localStorage, sessionStorage, searchParams };
};

const uninstallBrowser = () => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");
  Reflect.deleteProperty(globalThis, "sessionStorage");
};

const makeRoot = (refName: string, ...stores: (StoreCls | RootStoreCls)[]) => StoreRegistry.merge(refName, ...stores);

const makeSignal = () => {
  const calls: Record<string, ReturnType<typeof mock>> = {
    createStoreTestItem: mock(
      async (data: Record<string, unknown>) => new StoreTestFull({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", ...data }),
    ),
    updateStoreTestItem: mock(async (id: string, data: Record<string, unknown>) => new StoreTestFull({ id, ...data })),
    mergeStoreTestItem: mock(
      async (idOrModel: string | { id: string }, data: Record<string, unknown>) =>
        new StoreTestFull({ id: typeof idOrModel === "string" ? idOrModel : idOrModel.id, title: "merged", ...data }),
    ),
    removeStoreTestItem: mock(
      async (id: string) => new StoreTestFull({ id, title: "removed", removedAt: new Date() } as never),
    ),
    storeTestItem: mock(
      async (id: string) => new StoreTestFull({ id, title: "loaded", settings: { theme: "dark" } } as never),
    ),
    storeTestItemList: mock(async () => [
      new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" }),
      new StoreTestLight({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Ben" }),
    ]),
    storeTestItemInsight: mock(async () => new StoreTestInsight({ count: 2 })),
    storeTestItemListByTitle: mock(async () => [
      new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada", createdAt: new Date(300) } as never),
      new StoreTestLight({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Ben", createdAt: new Date(100) } as never),
    ]),
    storeTestItemInsightByTitle: mock(async () => new StoreTestInsight({ count: 2 })),
  };
  const sortValueMap = new Map([
    ["storeTestItem", { latest: { createdAt: -1 as const }, named: { title: 1 as const } }],
  ]);
  const rooms: {
    args: unknown[];
    handleEvent: (event: unknown) => void;
    onResync?: () => void;
    onRefused?: (error: unknown) => void;
    reads?: LiveRoomReads;
    open: boolean;
  }[] = [];
  const recordRoom = (...argData: unknown[]) => {
    const handleEvent = argData.at(-2) as (event: unknown) => void;
    const policy = argData.at(-1) as LiveSubscribePolicy;
    const room = {
      args: argData.slice(0, -2),
      handleEvent,
      onResync: policy?.onResync,
      onRefused: policy?.onRefused,
      reads: policy?.reads,
      open: true,
    };
    rooms.push(room);
    return () => {
      room.open = false;
    };
  };
  calls.subscribeStoreTestItemLiveByTitle = mock(recordRoom) as never;
  calls.subscribeStoreTestItemLiveBySearch = mock(recordRoom) as never;
  const fetch = new Proxy(calls, {
    get(target, key: string) {
      if (key === "sortValueMap") return sortValueMap;
      target[key] ??= mock(async () => null);
      return target[key];
    },
  });
  const serializedSignal: SerializedSignal = {
    prefix: "storeTestItem",
    endpoint: {},
    slice: {
      "": { args: [{ type: "search", name: "query", refName: "String", nullable: true }] },
      byTitle: { args: [{ type: "param", name: "title", refName: "String" }], live: { sort: ["latest", "named"] } },
      byTags: { args: [{ type: "search", name: "tags", refName: "String", arrDepth: 1, nullable: true }] },
      bySearch: {
        args: [
          { type: "param", name: "title", refName: "String" },
          { type: "search", name: "text", refName: "String", nullable: true },
        ],
        live: { sort: ["latest"], pauseOn: ["text"] },
      },
    },
  };
  return {
    rooms,
    refName: "storeTestItem",
    _slice: { [SLICE_META]: {} },
    cnst: storeTestConstant,
    fetch,
    serializedSignal,
    slices: [],
    calls,
  } as unknown as ClientSignal<"storeTestItem"> & { calls: typeof calls; rooms: typeof rooms };
};

describe("store factory", () => {
  test("creates state metadata, initializer metadata, action metadata, and derived metadata", () => {
    setupEnv();
    class PreferenceStore extends store(
      "preference" as const,
      ({ persist, session }) => ({
        count: persist(Int, { default: 1 }),
        draft: session(String, { default: "hello" }),
        flag: false,
      }),
      ({ computed, search }) => ({
        countLabel: computed(["count"], (count) => `count:${count}`),
        query: search("q", String, { default: "" }),
      }),
    ) {
      increment() {
        const { count } = this.get();
        this.set({ count: count + 1 });
      }
    }
    StoreRegistry.register(PreferenceStore);

    expect(PreferenceStore.refName).toBe("preference");
    expect(PreferenceStore[STATE_META]).toMatchObject({ count: 1, draft: "hello", flag: false, query: "" });
    expect(PreferenceStore[STATE_INIT_META].count()).toBe(1);
    expect(PreferenceStore[STATE_DERIVED_META].persistSession.count.kind).toBe("persist");
    expect(PreferenceStore[STATE_DERIVED_META].persistSession.draft.kind).toBe("session");
    expect(PreferenceStore[STATE_DERIVED_META].computed.countLabel.selector(3)).toBe("count:3");
    expect(PreferenceStore[ACTION_META].increment).toBeInstanceOf(Function);
  });

  test("merges lib store state, actions, and derived metadata while rejecting duplicate derived keys", () => {
    setupEnv();
    class LibStore extends store(
      "storeLib" as const,
      () => ({ libCount: 1 }),
      ({ computed }) => ({ libLabel: computed(["libCount"], (count) => `lib:${count}`) }),
    ) {
      setLibCount(value: number) {
        this.set({ libCount: value });
      }
    }
    StoreRegistry.register(LibStore);

    class MainStore extends store("storeMain" as const, () => ({ mainCount: 2 }), LibStore) {}

    expect(MainStore[STATE_META]).toMatchObject({ libCount: 1, mainCount: 2 });
    expect(MainStore[STATE_DERIVED_META].computed.libLabel.selector(4)).toBe("lib:4");
    expect(MainStore[ACTION_META].setLibCount).toBeInstanceOf(Function);

    expect(() =>
      store(
        "storeDuplicate" as const,
        () => ({ value: 1 }),
        ({ computed }) => ({ libLabel: computed(["value"], (value) => value) }),
        LibStore,
      ),
    ).toThrow("Derived state key conflicts with writable state: libLabel");
  });

  test("rejects the old non-factory state shape", () => {
    setupEnv();

    expect(() => store("legacy" as const, { count: 1 } as never)).toThrow(
      "store() now requires a state factory: store(sig, ({ persist, session }) => ({ ... }))",
    );
  });
});

describe("StoreInstance runtime", () => {
  test("supports get, set, immer updates, pick, subscriptions, selector subscriptions, and derived protection", async () => {
    setupEnv();
    class RuntimeStore extends store(
      "runtime" as const,
      () => ({
        count: 1,
        countCopy: 0,
        nested: { value: "a" },
      }),
      ({ computed }) => ({
        label: computed(["count"], (count) => `count:${count}`),
      }),
    ) {
      copyCount() {
        this.set({ countCopy: this.pick("count").count as number });
      }
    }
    StoreRegistry.register(RuntimeStore);
    const instance = new StoreInstance(makeRoot("runtimeRoot", RuntimeStore));
    const rootEvents: [unknown, unknown][] = [];
    const selectorEvents: [unknown, unknown][] = [];
    const unsubscribeRoot = instance.sub((state, prev) => rootEvents.push([state.count, prev.count]));
    const unsubscribeSelector = instance.sub(
      (state) => state.count,
      (count, prev) => selectorEvents.push([count, prev]),
      {
        fireImmediately: true,
      },
    );

    expect(instance.get()).toMatchObject({ count: 1, label: "count:1" });
    instance.set({ count: 2 });
    instance.set((state) => {
      (state.nested as { value: string }).value = "b";
      state.count = 3;
    });

    expect(instance.get()).toMatchObject({ count: 3, nested: { value: "b" }, label: "count:3" });
    await instance.do.copyCount();
    expect(instance.get().countCopy).toBe(3);
    expect(rootEvents.map(([count, prev]) => [count, prev])).toEqual([
      [2, 1],
      [3, 2],
      [3, 3],
    ]);
    expect(selectorEvents).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
    ]);

    unsubscribeRoot();
    unsubscribeSelector();
    instance.set({ count: 4 });
    expect(rootEvents).toHaveLength(3);
    expect(selectorEvents).toHaveLength(3);
    expect(() => instance.set({ label: "manual" })).toThrow("Cannot set derived state directly: label");
  });

  test("a set that names a derived key changes nothing", () => {
    setupEnv();
    class DerivedGuardStore extends store(
      "derivedGuard" as const,
      () => ({ total: 1 }),
      ({ computed }) => ({
        totalLabel: computed(["total"], (total) => `total:${total}`),
      }),
    ) {}
    StoreRegistry.register(DerivedGuardStore);
    const instance = new StoreInstance(makeRoot("derivedGuardRoot", DerivedGuardStore));
    const before = instance.get();
    let setNum = 0;
    instance.subscribe(() => {
      setNum++;
    });

    expect(() => instance.set({ total: 2, totalLabel: "manual" })).toThrow(
      "Cannot set derived state directly: totalLabel",
    );
    expect(instance.get()).toBe(before);
    expect(setNum).toBe(0);

    instance.set((state) => {
      state.totalLabel = "manual";
    });
    expect(instance.get()).toMatchObject({ total: 1, totalLabel: "total:1" });
  });

  test("a computed key that reads a lib store's computed key follows it on every write", () => {
    setupEnv();
    class ChainLibStore extends store(
      "chainLib" as const,
      () => ({ base: 1 }),
      ({ computed }) => ({ doubled: computed(["base"], (base) => base * 2) }),
    ) {}
    class ChainStore extends store(
      "chainApp" as const,
      () => ({ other: 0 }),
      ({ computed }) => ({ quadrupled: computed(["doubled"] as never, (doubled: number) => doubled * 2) }),
      ChainLibStore,
    ) {}
    const instance = new StoreInstance(makeRoot("chainRoot", ChainStore));

    expect(instance.get()).toMatchObject({ doubled: 2, quadrupled: 4 });
    instance.set({ base: 3 });
    expect(instance.get()).toMatchObject({ doubled: 6, quadrupled: 12 });
    instance.set((state) => {
      state.base = 5;
    });
    expect(instance.get()).toMatchObject({ doubled: 10, quadrupled: 20 });
  });

  test("shows translated error messages when actions reject", async () => {
    setupEnv();
    Translator.seed("en", {
      actionTest: { error: { blocked: { t: "Blocked {name}" } } },
    });
    Translator.setActiveLocale("en");
    class RuntimeMessageStore extends store("runtimeMessage" as const, () => ({
      messages: [] as { content: string; type: string; key: string; duration: number }[],
    })) {
      showMessage(message: { content: string; type: string; key: string; duration: number }) {
        const { messages } = this.get();
        this.set({ messages: [...messages, message] });
      }
      async failWithTranslatedError() {
        const error = new Error("actionTest.error.blocked") as Error & { data: { name: string } };
        error.data = { name: "Ada" };
        throw error;
      }
    }
    StoreRegistry.register(RuntimeMessageStore);
    const instance = new StoreInstance(makeRoot("runtimeMessageRoot", RuntimeMessageStore));

    await expect(instance.do.failWithTranslatedError()).rejects.toThrow("actionTest.error.blocked");
    expect(instance.get().messages).toEqual([
      { content: "Blocked Ada", type: "error", key: "failWithTranslatedError" },
    ]);
  });

  test("an action rejects with its own error when building its message throws or its texts fail to load, and nothing is unhandled", async () => {
    setupEnv();
    Translator.seed("en", { actionTest: { error: { blocked: { t: "Blocked" } } } });
    Translator.setActiveLocale("en");
    class UnreadableMessageStore extends store("unreadableMessage" as const, () => ({ shown: 0 })) {
      showMessage() {
        this.set({ shown: this.get().shown + 1 });
      }
      async fail() {
        throw new Error("actionTest.error.blocked");
      }
    }
    StoreRegistry.register(UnreadableMessageStore);
    const instance = new StoreInstance(makeRoot("unreadableMessageRoot", UnreadableMessageStore));
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    const translate = spyOn(Translator, "translateByLocale").mockImplementation(() => {
      throw new Error("translator broke");
    });
    try {
      await expect(instance.do.fail()).rejects.toThrow("actionTest.error.blocked");
      translate.mockRestore();
      const ready = spyOn(Translator, "ready").mockImplementation(() => Promise.reject(new Error("file gone")));
      await expect(instance.do.fail()).rejects.toThrow("actionTest.error.blocked");
      await new Promise((resolve) => setTimeout(resolve, 0));
      ready.mockRestore();
      expect(unhandled).toEqual([]);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(instance.get().shown).toBe(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      translate.mockRestore();
      warn.mockRestore();
    }
  });

  test("a silent action rejects with its own error and shows no toast, while its siblings still show theirs", async () => {
    setupEnv();
    const refused = new Error("silentTest.error.revokedRefreshToken");
    class SilentMessageStore extends store("silentMessage" as const, () => ({
      messages: [] as { content: string; key: string }[],
    })) {
      static silent = ["refreshQuietly"] satisfies (keyof SilentMessageStore)[];
      showMessage(message: { content: string; key: string }) {
        this.set({ messages: [...this.get().messages, { content: message.content, key: message.key }] });
      }
      async refreshQuietly() {
        throw refused;
      }
      async failLoudly() {
        throw new Error("silentTest.error.loud");
      }
    }
    StoreRegistry.register(SilentMessageStore);
    const instance = new StoreInstance(makeRoot("silentMessageRoot", SilentMessageStore));

    await expect(instance.do.refreshQuietly()).rejects.toBe(refused);
    expect(instance.get().messages).toEqual([]);
    await expect(instance.do.failLoudly()).rejects.toThrow("silentTest.error.loud");
    expect(instance.get().messages).toMatchObject([{ key: "failLoudly" }]);
  });

  //? A real process: the runner's own `unhandledRejection` handler would fail the suite on the rejection this needs.
  test("a dropped action leaves an unhandled rejection for a bug alone, not for a failure already answered", async () => {
    const proc = Bun.spawn([process.execPath, `${import.meta.dir}/droppedAction.fixture.ts`], {
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
    });
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    expect(exitCode).toBe(0);
    expect(JSON.parse(stdout.slice(stdout.lastIndexOf("\n")))).toEqual({
      unhandled: ["TypeError: a bug in the action"],
      toasts: ["signin", "breakDown"],
    });
  });

  test("an action that rejects with an abort shows no toast, whatever reason the signal was aborted with", async () => {
    setupEnv();
    const hang = () => new Promise<never>(() => undefined);
    class AbortReasonStore extends store("abortReason" as const, () => ({ messages: [] as { key: string }[] })) {
      showMessage(message: { key: string }) {
        this.set({ messages: [...this.get().messages, { key: message.key }] });
      }
      async waitFor(policy: { signal: AbortSignal }) {
        await AbortSignals.race(hang(), policy.signal);
      }
      async waitOn(signal: AbortSignal) {
        await AbortSignals.race(hang(), signal);
      }
      async supersedeItself() {
        const own = new AbortController();
        const waiting = AbortSignals.race(hang(), own.signal);
        own.abort(new Error("abortReason.error.superseded"));
        await waiting;
      }
      async failWith(_policy: { signal: AbortSignal }) {
        throw new Error("abortReason.error.real");
      }
      async stopWhenRefused(policy: { signal: AbortSignal }) {
        await AbortSignals.race(hang(), policy.signal);
      }
    }
    StoreRegistry.register(AbortReasonStore);
    const instance = new StoreInstance(makeRoot("abortReasonRoot", AbortReasonStore));

    const left = new AbortController();
    const waiting = instance.do.waitFor({ signal: left.signal });
    left.abort("left the page");
    await expect(waiting).rejects.toBe("left the page");
    const closed = new AbortController();
    const waitingOn = instance.do.waitOn(closed.signal);
    closed.abort(42);
    await expect(waitingOn).rejects.toBe(42);
    await expect(instance.do.supersedeItself()).rejects.toThrow("abortReason.error.superseded");
    expect(instance.get().messages).toEqual([]);

    await expect(instance.do.failWith({ signal: new AbortController().signal })).rejects.toThrow(
      "abortReason.error.real",
    );
    expect(instance.get().messages).toEqual([{ key: "failWith" }]);

    const batch = new AbortController();
    const refused = restoreRemoteError({ error: "abortReason.error.forbidden" }, 403);
    const stopping = instance.do.stopWhenRefused({ signal: batch.signal });
    batch.abort(refused);
    await expect(stopping).rejects.toBe(refused);
    expect(instance.get().messages).toEqual([{ key: "failWith" }, { key: "stopWhenRefused" }]);
  });

  test("a generated action a lib store lists in static silent stays silent in the store extending it", async () => {
    setupEnv();
    const signal = makeSignal();
    const refused = new Error("storeTestItem.error.locked");
    signal.calls.removeStoreTestItem = mock(async () => {
      throw refused;
    });
    class SilentLibItemStore extends store(signal, () => ({
      messages: [] as { content: string; key: string }[],
    })) {
      static silent = ["removeStoreTestItem"] satisfies (keyof SilentLibItemStore)[];
      showMessage(message: { content: string; key: string }) {
        this.set({ messages: [...this.get().messages, { content: message.content, key: message.key }] });
      }
    }
    StoreRegistry.register(SilentLibItemStore);
    class SilentAppItemStore extends store(signal, () => ({}), SilentLibItemStore) {}
    StoreRegistry.register(SilentAppItemStore);
    const instance = new StoreInstance(makeRoot("silentAppItemRoot", SilentAppItemStore));

    await expect(instance.do.removeStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa")).rejects.toBe(refused);
    expect(instance.get().messages).toEqual([]);
  });

  test("a generated write hands its failure's key to the caller's onError, then rejects and toasts as before", async () => {
    setupEnv();
    const signal = makeSignal();
    const locked = restoreRemoteError({ error: "storeTestItem.error.locked" }, 409);
    signal.calls.removeStoreTestItem = mock(async () => {
      throw locked;
    });
    signal.calls.updateStoreTestItem = mock(async () => {
      throw locked;
    });
    class ReportingItemStore extends store(signal, () => ({ messages: [] as { key: string }[] })) {
      showMessage(message: { key: string }) {
        this.set({ messages: [...this.get().messages, { key: message.key }] });
      }
    }
    StoreRegistry.register(ReportingItemStore);
    const instance = new StoreInstance(makeRoot("reportingItemRoot", ReportingItemStore));
    const reported: string[] = [];
    const onError = (key: string) => void reported.push(key);
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";

    await expect(instance.do.removeStoreTestItem(id, { onError })).rejects.toBe(locked);
    await expect(
      instance.do.updateStoreTestItem(id, { title: "updated", count: 0, tags: [] }, { onError }),
    ).rejects.toBe(locked);
    expect(reported).toEqual(["storeTestItem.error.locked", "storeTestItem.error.locked"]);
    expect(instance.get().messages).toEqual([{ key: "removeStoreTestItem" }, { key: "updateStoreTestItem" }]);
    expect(signal.calls.removeStoreTestItem.mock.calls[0]).toEqual([id, {}]);

    const aborted = new DOMException("The operation was aborted.", "AbortError");
    signal.calls.removeStoreTestItem = mock(async () => {
      throw aborted;
    });
    await expect(instance.do.removeStoreTestItem(id, { onError })).rejects.toBe(aborted);
    expect(reported).toHaveLength(2);
  });

  test("merge<Model> hands its failure's key to onError too, and a write whose landing throws after the server took it reports none", async () => {
    setupEnv();
    const signal = makeSignal();
    const locked = restoreRemoteError({ error: "storeTestItem.error.locked" }, 409);
    signal.calls.mergeStoreTestItem = mock(async () => {
      throw locked;
    });
    class ReportingMergeStore extends store(signal, () => ({})) {}
    StoreRegistry.register(ReportingMergeStore);
    const instance = new StoreInstance(makeRoot("reportingMergeRoot", ReportingMergeStore));
    const reported: string[] = [];
    const onError = (key: string) => void reported.push(key);
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";

    await expect(instance.do.mergeStoreTestItem(id, { title: "merged" }, { onError })).rejects.toBe(locked);
    expect(reported).toEqual(["storeTestItem.error.locked"]);
    expect(signal.calls.mergeStoreTestItem.mock.calls[0]).toEqual([id, { title: "merged" }, {}]);

    signal.calls.mergeStoreTestItem = mock(async () => null);
    signal.calls.updateStoreTestItem = mock(async () => null);
    await expect(instance.do.mergeStoreTestItem(id, { title: "merged" }, { onError })).rejects.toThrow();
    await expect(
      instance.do.updateStoreTestItem(id, { title: "updated", count: 0, tags: [] }, { onError }),
    ).rejects.toThrow();
    expect(reported).toHaveLength(1);
  });

  test("a static silent name that is no action of the store is reported at registration", () => {
    setupEnv();
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      class MisnamedSilentStore extends store("misnamedSilent" as const, () => ({ count: 0 })) {
        static silent = ["refreshQuitely"];
        async refreshQuietly() {
          return;
        }
      }
      StoreRegistry.register(MisnamedSilentStore);
      expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
        "[misnamedSilentStore] static silent names refreshQuitely, which is not an action of the store.",
      ]);
    } finally {
      warn.mockRestore();
    }
  });

  test("hydrates and syncs persist/session storage and materializes search params only in browser", () => {
    setupEnv();
    const browser = installBrowser();
    class BrowserStore extends store(
      "browser" as const,
      ({ persist, session }) => ({
        count: persist(Int, { default: 1, key: "count" }),
        draft: session(String, { default: "empty", key: "draft" }),
        searchParams: {} as Record<string, string | string[]>,
      }),
      ({ search }) => ({
        q: search("q", String, { default: "default" }),
      }),
    ) {}
    const countKey = BrowserStore[STATE_DERIVED_META].persistSession.count.storageKey;
    const draftKey = BrowserStore[STATE_DERIVED_META].persistSession.draft.storageKey;
    browser.localStorage.setItem(countKey, JSON.stringify(5));
    browser.sessionStorage.setItem(draftKey, JSON.stringify("saved"));

    const instance = new StoreInstance(makeRoot("browserRoot", BrowserStore));
    expect(instance.get()).toMatchObject({ count: 5, draft: "saved", q: "default" });
    instance.set({ count: 6, draft: "next", searchParams: { q: "from-url" } });
    expect(browser.localStorage.getItem(countKey)).toBe("6");
    expect(browser.sessionStorage.getItem(draftKey)).toBe('"next"');
    expect(instance.get().q).toBe("from-url");

    uninstallBrowser();
    const serverInstance = new StoreInstance(makeRoot("serverBrowserRoot", BrowserStore));
    serverInstance.set({ searchParams: { q: "ignored" } });
    expect(serverInstance.get().q).toBe("default");
  });
});

describe("signal generated store contract", () => {
  test("injects model and slice state, form setters, model actions, and slice actions", async () => {
    setupEnv();
    const signal = makeSignal();
    class ItemStore extends store(signal, () => ({ customReady: true })) {}
    StoreRegistry.register(ItemStore);
    const instance = new StoreInstance(makeRoot("itemRoot", ItemStore));

    expect(ItemStore[STATE_META]).toHaveProperty("storeTestItemForm");
    expect(ItemStore[STATE_META]).toHaveProperty("storeTestItemListByTitle");
    expect(ItemStore[ACTION_META]).toHaveProperty("newStoreTestItem");
    expect(ItemStore[ACTION_META]).toHaveProperty("initStoreTestItemByTitle");
    expect(instance.get().storeTestItemForm).toBeInstanceOf(StoreTestInput);
    expect(instance.get().storeTestItemListByTitle).toBeInstanceOf(DataList);
    expect(instance.get()).toMatchObject({
      queryArgsOfStoreTestItem: [],
      queryArgsOfStoreTestItemByTitle: [],
      queryArgsOfStoreTestItemByTags: [],
    });
    expect(instance.slice.storeTestItemByTitle).toMatchObject({
      sliceName: "storeTestItemByTitle",
      refName: "storeTestItem",
      argLength: 1,
    });

    await instance.do.newStoreTestItem({ title: "draft", tags: ["x"] }, { modal: "edit", setDefault: true });
    expect(instance.get()).toMatchObject({ storeTestItem: null, storeTestItemModal: "edit" });
    expect(instance.get().storeTestItemForm).toMatchObject({ title: "draft", tags: ["x"] });
    await instance.do.setTitleOnStoreTestItem("patched");
    expect(instance.get().storeTestItemForm).toMatchObject({ title: "patched" });
    await instance.do.addTagsOnStoreTestItem("y");
    expect(instance.get().storeTestItemForm).toMatchObject({ tags: ["x", "y"] });
    await instance.do.subTagsOnStoreTestItem(0);
    expect(instance.get().storeTestItemForm).toMatchObject({ tags: ["y"] });
    await instance.do.writeOnStoreTestItem("memo", "note");
    expect(instance.get().storeTestItemForm).toMatchObject({ memo: "note" });

    await instance.do.createStoreTestItem({ title: "created", count: 0, tags: [] });
    expect(signal.calls.createStoreTestItem).toHaveBeenCalled();
    expect(instance.get().storeTestItem).toBeInstanceOf(StoreTestFull);
    expect(instance.get().storeTestItemList).toBeInstanceOf(DataList);

    await instance.do.updateStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa", { title: "updated", count: 0, tags: [] });
    expect(signal.calls.updateStoreTestItem).toHaveBeenCalled();
    await instance.do.removeStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa");
    expect(signal.calls.removeStoreTestItem).toHaveBeenCalled();
    await instance.do.resetStoreTestItem();
    expect(instance.get()).toMatchObject({ storeTestItem: null, storeTestItemModal: null });

    await instance.do.initStoreTestItemByTitle("Ada", { default: { title: "base" } });
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenCalledWith("Ada", 0, 20, "latest", expect.any(Object));
    expect(instance.get()).toMatchObject({
      queryArgsOfStoreTestItemByTitle: ["Ada"],
      pageOfStoreTestItemByTitle: 1,
      limitOfStoreTestItemByTitle: 20,
      lastPageOfStoreTestItemByTitle: 1,
    });
    expect(instance.get().storeTestItemListByTitle).toBeInstanceOf(DataList);

    await instance.do.selectStoreTestItemByTitle(new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "Ada" }));
    expect(instance.get().storeTestItemSelectionByTitle).toBeInstanceOf(DataList);
    await instance.do.setPageOfStoreTestItemByTitle(2);
    await instance.do.loadMoreOfStoreTestItemByTitle();
    await instance.do.setLimitOfStoreTestItemByTitle(10);
    await instance.do.setQueryArgsOfStoreTestItemByTitle("Ben");
    await instance.do.setQueryArgsOfStoreTestItemByTitle((prev: string) => [`${prev}!`]);
    await instance.do.setSortOfStoreTestItemByTitle("titleAsc");
    expect(instance.get()).toMatchObject({
      pageOfStoreTestItemByTitle: 1,
      limitOfStoreTestItemByTitle: 10,
      queryArgsOfStoreTestItemByTitle: ["Ben!"],
      sortOfStoreTestItemByTitle: "titleAsc",
    });
  });

  test("keeps the newest page request and drops a slower one that answers after it", async () => {
    setupEnv();
    const signal = makeSignal();
    const gates: Array<() => void> = [];
    signal.calls.storeTestItemListByTitle = mock(
      async () =>
        await new Promise<InstanceType<typeof StoreTestLight>[]>((resolve) => {
          const page = gates.length + 1;
          gates.push(() => resolve([new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: `page${page}` })]));
        }),
    );
    class RaceStore extends store(signal, () => ({})) {}
    StoreRegistry.register(RaceStore);
    const instance = new StoreInstance(makeRoot("raceRoot", RaceStore));

    const first = instance.do.initStoreTestItemByTitle("Ada");
    gates[0]?.();
    await first;

    const toPage2 = instance.do.setPageOfStoreTestItemByTitle(2);
    const toPage3 = instance.do.setPageOfStoreTestItemByTitle(3);
    gates[2]?.();
    await toPage3;
    gates[1]?.();
    await toPage2;

    expect(instance.get().pageOfStoreTestItemByTitle).toBe(3);
    const rows = [...(instance.get().storeTestItemListByTitle as DataList<InstanceType<typeof StoreTestLight>>)];
    expect(rows.map((row) => row.title)).toEqual(["page3"]);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
  });

  test("aborts the request a newer page request supersedes, which then writes nothing and shows no error", async () => {
    setupEnv();
    const signal = makeSignal();
    const requests: { signal: AbortSignal; answer: () => void }[] = [];
    signal.calls.storeTestItemListByTitle = mock(
      async (_title: string, skip: number, _limit: number, _sort: string, option: { signal: AbortSignal }) =>
        await new Promise<InstanceType<typeof StoreTestLight>[]>((resolve, reject) => {
          option.signal.addEventListener("abort", () => reject(option.signal.reason));
          requests.push({
            signal: option.signal,
            answer: () => resolve([new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: `skip${skip}` })]),
          });
        }),
    );
    class AbortStore extends store(signal, () => ({ messages: [] as unknown[] })) {
      showMessage(message: unknown) {
        this.set({ messages: [...this.get().messages, message] });
      }
    }
    StoreRegistry.register(AbortStore);
    const instance = new StoreInstance(makeRoot("abortRoot", AbortStore));
    const first = instance.do.initStoreTestItemByTitle("Ada", { limit: 1 });
    requests[0]?.answer();
    await first;

    const toPage2 = instance.do.setPageOfStoreTestItemByTitle(2);
    const toPage3 = instance.do.setPageOfStoreTestItemByTitle(3);
    expect(requests[1]?.signal.aborted).toBe(true);
    expect(requests[2]?.signal.aborted).toBe(false);
    requests[2]?.answer();
    await Promise.all([toPage2, toPage3]);

    expect(instance.get().pageOfStoreTestItemByTitle).toBe(3);
    const rows = [...(instance.get().storeTestItemListByTitle as DataList<InstanceType<typeof StoreTestLight>>)];
    expect(rows.map((row) => row.title)).toEqual(["skip2"]);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
    expect(instance.get().messages).toEqual([]);

    const more = instance.do.loadMoreOfStoreTestItemByTitle();
    const refresh = instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    expect(requests[3]?.signal.aborted).toBe(true);
    requests[4]?.answer();
    await Promise.all([more, refresh]);
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(false);
    expect(instance.get().messages).toEqual([]);
  });

  test("a refresh reads in a round of its own, and a first load joins what is already asked", async () => {
    setupEnv();
    class RoundStore extends store(makeSignal(), () => ({})) {}
    StoreRegistry.register(RoundStore);
    const instance = new StoreInstance(makeRoot("roundRoot", RoundStore));
    const round = ReadRound.current;
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
    expect(ReadRound.current).toBe(round);
    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    expect(ReadRound.current).toBe(round + 1);
  });

  test("ends a load its caller aborts without a write, an error or a spinner left on", async () => {
    setupEnv();
    const signal = makeSignal();
    class CallerAbortStore extends store(signal, () => ({ messages: [] as unknown[] })) {
      showMessage(message: unknown) {
        this.set({ messages: [...this.get().messages, message] });
      }
    }
    StoreRegistry.register(CallerAbortStore);
    const instance = new StoreInstance(makeRoot("callerAbortRoot", CallerAbortStore));
    await instance.do.initStoreTestItemByTitle("Ada");
    signal.calls.storeTestItemListByTitle = mock(
      async (_title: string, _skip: number, _limit: number, _sort: string, option: { signal: AbortSignal }) =>
        await new Promise<InstanceType<typeof StoreTestLight>[]>((_resolve, reject) => {
          option.signal.addEventListener("abort", () => reject(option.signal.reason));
        }),
    );
    const controller = new AbortController();

    const toPage2 = instance.do.setPageOfStoreTestItemByTitle(2, { signal: controller.signal });
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(true);
    controller.abort();
    await toPage2;

    expect(instance.get().pageOfStoreTestItemByTitle).toBe(1);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
    expect(instance.get().messages).toEqual([]);
  });

  test("a load called with a signal already aborted sends nothing and leaves the live load running", async () => {
    setupEnv();
    const signal = makeSignal();
    class SpentSignalStore extends store(signal, () => ({})) {}
    StoreRegistry.register(SpentSignalStore);
    const instance = new StoreInstance(makeRoot("spentSignalRoot", SpentSignalStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 1 });
    const requests: { signal: AbortSignal; answer: () => void }[] = [];
    signal.calls.storeTestItemListByTitle = mock(
      async (_title: string, skip: number, _limit: number, _sort: string, option: { signal: AbortSignal }) =>
        await new Promise<InstanceType<typeof StoreTestLight>[]>((resolve) => {
          requests.push({
            signal: option.signal,
            answer: () => resolve([new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: `skip${skip}` })]),
          });
        }),
    );
    const spent = new AbortController();
    spent.abort();

    const toPage2 = instance.do.setPageOfStoreTestItemByTitle(2);
    await instance.do.setPageOfStoreTestItemByTitle(3, { signal: spent.signal });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.signal.aborted).toBe(false);
    requests[0]?.answer();
    await toPage2;
    expect(instance.get().pageOfStoreTestItemByTitle).toBe(2);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);

    const more = instance.do.loadMoreOfStoreTestItemByTitle();
    await instance.do.loadMoreOfStoreTestItemByTitle({ signal: spent.signal });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.signal.aborted).toBe(false);
    requests[1]?.answer();
    await more;
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(true);
  });

  const abortableSlice = async (rootName: string) => {
    setupEnv();
    const signal = makeSignal();
    class AbortableSliceStore extends store(signal, () => ({ messages: [] as { type: string; key: string }[] })) {
      showMessage(message: { type: string; key: string }) {
        this.set({ messages: [...this.get().messages, { type: message.type, key: message.key }] });
      }
    }
    StoreRegistry.register(AbortableSliceStore);
    const instance = new StoreInstance(makeRoot(rootName, AbortableSliceStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 1 });
    const listed = mock(
      async (_title: string, _skip: number, _limit: number, _sort: string, option: { signal: AbortSignal }) =>
        await new Promise<never>((_resolve, reject) => {
          option.signal.addEventListener("abort", () => reject(HttpClient.abortErrorOf(option.signal)));
        }),
    );
    signal.calls.storeTestItemListByTitle = listed;
    const state = () => instance.get() as unknown as Record<string, unknown>;
    const before = state();
    const changed = () =>
      Object.keys(state()).filter((key) => key !== "messages" && !Object.is(before[key], state()[key]));
    return { instance, listed, changed, messages: () => state().messages };
  };
  type AbortableSlice = Awaited<ReturnType<typeof abortableSlice>>["instance"];
  const sliceLoads: [string, (instance: AbortableSlice, policy: { signal: AbortSignal }) => Promise<unknown>][] = [
    ["initStoreTestItemByTitle", async (instance, policy) => await instance.do.initStoreTestItemByTitle("Ben", policy)],
    [
      "refreshStoreTestItemByTitle",
      async (instance, policy) => await instance.do.refreshStoreTestItemByTitle({ invalidate: true, ...policy }),
    ],
    [
      "setPageOfStoreTestItemByTitle",
      async (instance, policy) => await instance.do.setPageOfStoreTestItemByTitle(2, policy),
    ],
    [
      "setLimitOfStoreTestItemByTitle",
      async (instance, policy) => await instance.do.setLimitOfStoreTestItemByTitle(5, policy),
    ],
    [
      "setSortOfStoreTestItemByTitle",
      async (instance, policy) => await instance.do.setSortOfStoreTestItemByTitle("titleAsc", policy),
    ],
    [
      "setQueryArgsOfStoreTestItemByTitle",
      async (instance, policy) => await instance.do.setQueryArgsOfStoreTestItemByTitle("Ben", policy),
    ],
    [
      "loadMoreOfStoreTestItemByTitle",
      async (instance, policy) => await instance.do.loadMoreOfStoreTestItemByTitle(policy),
    ],
  ];
  const timedOut = () => new DOMException("The operation timed out.", "TimeoutError");

  test.each(sliceLoads)(
    "%s ends on its caller's abort with no write, no error and no spinner",
    async (action, load) => {
      const { instance, listed, changed, messages } = await abortableSlice(`callerAbort-${action}`);
      const leaving = new AbortController();
      const loading = load(instance, { signal: leaving.signal });
      expect(listed).toHaveBeenCalledTimes(1);
      leaving.abort(new Error("left the page"));
      expect(await loading).toBeUndefined();
      expect(changed()).toEqual(action === "initStoreTestItemByTitle" ? ["defaultStoreTestItem"] : []);
      expect(messages()).toEqual([]);
    },
  );

  test.each(sliceLoads)(
    "%s rejects with the slow-server error once its caller's timeout fires",
    async (action, load) => {
      const { instance, changed, messages } = await abortableSlice(`callerTimeout-${action}`);
      const deadline = new AbortController();
      const loading = load(instance, { signal: deadline.signal }).catch((error: unknown) => error);
      deadline.abort(timedOut());
      expect(await loading).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
      expect(changed()).toEqual(action === "initStoreTestItemByTitle" ? ["defaultStoreTestItem"] : []);
      expect(messages()).toEqual([{ type: "error", key: action }]);
    },
  );

  test.each(sliceLoads)("%s given a spent signal sends nothing and changes nothing", async (action, load) => {
    const { instance, listed, changed, messages } = await abortableSlice(`spentSignal-${action}`);
    const spent = new AbortController();
    spent.abort("gone");
    expect(await load(instance, { signal: spent.signal })).toBeUndefined();
    const timedOutAlready = await load(instance, { signal: AbortSignal.abort(timedOut()) }).catch((error) => error);
    expect(timedOutAlready).toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
    expect(listed).not.toHaveBeenCalled();
    expect(changed()).toEqual([]);
    expect(messages()).toEqual([{ type: "error", key: action }]);
  });

  test("a page request under AbortSignal.timeout surfaces the slow-server error, not silence", async () => {
    const { instance } = await abortableSlice("realTimeoutRoot");
    const paging = instance.do.setPageOfStoreTestItemByTitle(2, { signal: AbortSignal.timeout(5) });
    await expect(paging).rejects.toMatchObject({ error: "base.error.gatewayTimeout", statusCode: 408 });
    expect(instance.get().pageOfStoreTestItemByTitle).toBe(1);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
  });

  test("an init abandoned mid-flight, or one with nothing to change, keeps a loaded-more list whole, and one that lands starts it over", async () => {
    setupEnv();
    const signal = makeSignal();
    const listed = mock(
      async (_title: string, skip: number, limit: number, _sort: string, option: { signal: AbortSignal }) => {
        await Promise.resolve();
        if (option.signal.aborted) throw option.signal.reason;
        return new Array(limit)
          .fill(null)
          .map((_, i) => new StoreTestLight({ id: `${skip + i}`.padStart(24, "0"), title: `row${skip + i}` } as never));
      },
    );
    signal.calls.storeTestItemListByTitle = listed;
    class FreshInitStore extends store(signal, () => ({})) {}
    StoreRegistry.register(FreshInitStore);
    const instance = new StoreInstance(makeRoot("freshInitRoot", FreshInitStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(true);

    const leaving = new AbortController();
    const abandoned = instance.do.initStoreTestItemByTitle("Ada", {
      limit: 2,
      invalidate: true,
      signal: leaving.signal,
    });
    expect(listed).toHaveBeenCalledTimes(3);
    leaving.abort();
    await abandoned;
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(true);
    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    expect(listed).toHaveBeenLastCalledWith("Ada", 0, 4, "latest", expect.any(Object));

    listed.mockClear();
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
    expect(listed).not.toHaveBeenCalled();
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(true);
    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    expect(listed).toHaveBeenLastCalledWith("Ada", 0, 4, "latest", expect.any(Object));

    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2, invalidate: true });
    expect(listed).toHaveBeenLastCalledWith("Ada", 0, 2, "latest", expect.any(Object));
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(false);
    expect((instance.get().storeTestItemListByTitle as DataList<InstanceType<typeof StoreTestLight>>).length).toBe(2);
  });

  test.each(["refetch", "load-more"] as const)(
    "drops a %s that answers after the slice was seeded with other arguments",
    async (request) => {
      setupEnv();
      const signal = makeSignal();
      class SeedStore extends store(signal, () => ({})) {}
      StoreRegistry.register(SeedStore);
      const instance = new StoreInstance(makeRoot("seedRoot", SeedStore));
      await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
      let answer = () => {};
      signal.calls.storeTestItemListByTitle = mock(
        async () =>
          await new Promise<InstanceType<typeof StoreTestLight>[]>((resolve) => {
            answer = () => resolve([new StoreTestLight({ id: "cccccccccccccccccccccccc", title: "Ada" })]);
          }),
      );

      const pending =
        request === "refetch"
          ? instance.do.refreshStoreTestItemByTitle({ invalidate: true })
          : instance.do.loadMoreOfStoreTestItemByTitle();
      const seeded = new DataList([new StoreTestLight({ id: "dddddddddddddddddddddddd", title: "Ben" })]);
      instance.set({
        queryArgsOfStoreTestItemByTitle: ["Ben"],
        storeTestItemListByTitle: seeded,
        storeTestItemListLoadingByTitle: false,
      });
      answer();
      await pending;

      expect(instance.get().queryArgsOfStoreTestItemByTitle).toEqual(["Ben"]);
      expect(instance.get().storeTestItemListByTitle).toBe(seeded);
    },
  );

  test("loads more from the tail of the list, not from a page number", async () => {
    setupEnv();
    const signal = makeSignal();
    const rowsOf = (from: number, count: number) =>
      new Array(count)
        .fill(null)
        .map((_, i) => new StoreTestLight({ id: `${from + i}`.padStart(24, "0"), title: `row${from + i}` } as never));
    signal.calls.storeTestItemListByTitle = mock(async (_title: string, skip: number, limit: number) =>
      rowsOf(skip, Math.min(limit, 5 - skip)),
    );
    class MoreStore extends store(signal, () => ({})) {}
    StoreRegistry.register(MoreStore);
    const instance = new StoreInstance(makeRoot("moreRoot", MoreStore));
    const titles = () =>
      [...(instance.get().storeTestItemListByTitle as DataList<InstanceType<typeof StoreTestLight>>)].map(
        (row) => row.title,
      );

    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
    expect(titles()).toEqual(["row0", "row1"]);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(true);

    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenLastCalledWith("Ada", 2, 2, "latest", expect.any(Object));
    expect(titles()).toEqual(["row0", "row1", "row2", "row3"]);
    expect(instance.get().pageOfStoreTestItemByTitle).toBe(1);
    expect(instance.get().isCumulativeOfStoreTestItemByTitle).toBe(true);

    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(titles()).toEqual(["row0", "row1", "row2", "row3", "row4"]);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(false);

    signal.calls.storeTestItemListByTitle.mockClear();
    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(signal.calls.storeTestItemListByTitle).not.toHaveBeenCalled();

    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenLastCalledWith("Ada", 0, 5, "latest", expect.any(Object));
    expect(titles()).toEqual(["row0", "row1", "row2", "row3", "row4"]);
  });

  test("keeps loading more past a limit the server caps at MAX_PAGE_SIZE", async () => {
    setupEnv();
    const signal = makeSignal();
    const total = MAX_PAGE_SIZE + 3;
    signal.calls.storeTestItemListByTitle = mock(async (_title: string, skip: number, limit: number) =>
      new Array(Math.max(Math.min(limit || MAX_PAGE_SIZE, MAX_PAGE_SIZE, total - skip), 0))
        .fill(null)
        .map((_, i) => new StoreTestLight({ id: `${skip + i}`.padStart(24, "0"), title: `row${skip + i}` } as never)),
    );
    class CappedStore extends store(signal, () => ({})) {}
    StoreRegistry.register(CappedStore);
    const instance = new StoreInstance(makeRoot("cappedRoot", CappedStore));
    const loaded = () => (instance.get().storeTestItemListByTitle as DataList<{ id: string }>).length;

    await instance.do.initStoreTestItemByTitle("Ada", { limit: 10000 });
    expect(loaded()).toBe(MAX_PAGE_SIZE);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(true);

    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenLastCalledWith(
      "Ada",
      MAX_PAGE_SIZE,
      10000,
      "latest",
      expect.any(Object),
    );
    expect(loaded()).toBe(total);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(false);
  });

  test("a limit of 0 from a later page lists every row from the first page", async () => {
    setupEnv();
    const signal = makeSignal();
    class UnlimitStore extends store(signal, () => ({})) {}
    StoreRegistry.register(UnlimitStore);
    const instance = new StoreInstance(makeRoot("unlimitRoot", UnlimitStore));
    await instance.do.initStoreTestItemByTitle("Ada", { page: 2, limit: 20 });

    await instance.do.setLimitOfStoreTestItemByTitle(0);
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenLastCalledWith("Ada", 0, 0, "latest", expect.any(Object));
    expect(instance.get()).toMatchObject({ pageOfStoreTestItemByTitle: 1, lastPageOfStoreTestItemByTitle: 1 });

    await instance.do.setLimitOfStoreTestItemByTitle(20);
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenLastCalledWith("Ada", 0, 20, "latest", expect.any(Object));
    expect(instance.get().pageOfStoreTestItemByTitle).toBe(1);
  });

  test("a refetch keeps the slice's `insight: false` until the next init", async () => {
    setupEnv();
    const signal = makeSignal();
    class CountlessStore extends store(signal, () => ({})) {}
    StoreRegistry.register(CountlessStore);
    const instance = new StoreInstance(makeRoot("countlessRoot", CountlessStore));
    await instance.do.initStoreTestItemByTitle("Ada", { insight: false });
    expect(signal.calls.storeTestItemInsightByTitle).not.toHaveBeenCalled();

    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    await instance.do.setQueryArgsOfStoreTestItemByTitle("Ben");
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenCalledTimes(3);
    expect(signal.calls.storeTestItemInsightByTitle).not.toHaveBeenCalled();
    expect((instance.get().storeTestItemInsightByTitle as { count: number }).count).toBe(2);

    await instance.do.initStoreTestItemByTitle("Cyd");
    expect(signal.calls.storeTestItemInsightByTitle).toHaveBeenCalledTimes(1);
  });

  test("tells a load that reads the shown rows again from one that asks for others", async () => {
    setupEnv();
    const signal = makeSignal();
    class RefreshStore extends store(signal, () => ({})) {}
    StoreRegistry.register(RefreshStore);
    const instance = new StoreInstance(makeRoot("refreshRoot", RefreshStore));
    const refreshingDuring = async (load: () => unknown) => {
      const loading = load();
      expect(instance.get().storeTestItemListLoadingByTitle).toBe(true);
      const isRefreshing = instance.get().isRefreshingOfStoreTestItemByTitle;
      await loading;
      expect(instance.get().isRefreshingOfStoreTestItemByTitle).toBe(false);
      return isRefreshing;
    };

    expect(await refreshingDuring(() => instance.do.initStoreTestItemByTitle("Ada"))).toBe(false);
    expect(await refreshingDuring(() => instance.do.refreshStoreTestItemByTitle())).toBe(true);
    expect(await refreshingDuring(() => instance.do.refreshStoreTestItemByTitle({ page: 2 }))).toBe(false);
    expect(await refreshingDuring(() => instance.do.setPageOfStoreTestItemByTitle(1))).toBe(false);
    expect(await refreshingDuring(() => instance.do.setQueryArgsOfStoreTestItemByTitle("Bob"))).toBe(false);
    expect(await refreshingDuring(() => instance.do.refreshStoreTestItemByTitle())).toBe(true);
  });

  test("clears the list spinner when a page request fails", async () => {
    setupEnv();
    const signal = makeSignal();
    class FailStore extends store(signal, () => ({})) {}
    StoreRegistry.register(FailStore);
    const instance = new StoreInstance(makeRoot("failRoot", FailStore));

    await instance.do.initStoreTestItemByTitle("Ada");
    signal.calls.storeTestItemListByTitle = mock(async () => {
      throw new Error("network gone");
    });

    await expect(instance.do.setPageOfStoreTestItemByTitle(2)).rejects.toThrow("network gone");
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
  });

  test("names the closed endpoint when the slice serves no create", async () => {
    setupEnv();
    const signal = makeSignal();
    const fetch = new Proxy(signal.fetch, {
      get: (target, key) => (key === "createStoreTestItem" ? undefined : Reflect.get(target, key)),
    });
    class ClosedStore extends store({ ...signal, fetch }, () => ({})) {}
    StoreRegistry.register(ClosedStore);
    const instance = new StoreInstance(makeRoot("closedRoot", ClosedStore));

    await expect(instance.do.createStoreTestItem({ title: "created", count: 0, tags: [] })).rejects.toMatchObject({
      error: "base.error.endpointClosed",
      statusCode: 404,
      data: { endpoint: "createStoreTestItem" },
    });
  });

  test("seeds the edit form with a cloned map, not an empty object", async () => {
    setupEnv();
    const signal = makeSignal();
    class EditStore extends store(signal, () => ({})) {}
    StoreRegistry.register(EditStore);
    const instance = new StoreInstance(makeRoot("editRoot", EditStore));

    await instance.do.editStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa");
    const model = instance.get().storeTestItem as { settings: Map<string, string> };
    const form = () => instance.get().storeTestItemForm as { settings: Map<string, string> };

    expect(form().settings).toBeInstanceOf(Map);
    expect(form().settings.get("theme")).toBe("dark");
    expect(form().settings).not.toBe(model.settings);

    await instance.do.writeOnStoreTestItem("settings.theme", "light");
    expect(form().settings.get("theme")).toBe("light");
    expect(model.settings.get("theme")).toBe("dark");
    expect(storeTestConstant.input.purify(form() as never)).toMatchObject({ settings: { theme: "light" } });
  });

  test("stamps every slice stale on every write and clears it on refresh", async () => {
    setupEnv();
    const signal = makeSignal();
    class StaleStore extends store(signal, () => ({})) {}
    StoreRegistry.register(StaleStore);
    const instance = new StoreInstance(makeRoot("staleRoot", StaleStore));

    const staleAtKeys = ["storeTestItemStaleAt", "storeTestItemStaleAtByTitle", "storeTestItemStaleAtByTags"];
    const staleAts = () => staleAtKeys.map((key) => instance.get()[key] as Date);
    const expectRestamped = async (previous: Date[], write: () => unknown) => {
      await write();
      staleAts().forEach((staleAt, idx) => {
        expect(staleAt).not.toBe(previous[idx]);
      });
      return staleAts();
    };
    staleAts().forEach((staleAt) => {
      expect(staleAt.getTime()).toBe(0);
    });

    const before = Date.now();
    await instance.do.createStoreTestItem(
      { title: "created", count: 0, tags: [] },
      { sliceName: "storeTestItemByTitle" },
    );
    staleAts().forEach((staleAt) => {
      expect(staleAt.getTime()).toBeGreaterThanOrEqual(before);
    });

    await instance.do.refreshStoreTestItem({ invalidate: true });
    expect((instance.get().storeTestItemInitAt as Date).getTime()).toBeGreaterThanOrEqual(
      (instance.get().storeTestItemStaleAt as Date).getTime(),
    );

    let previous = staleAts();
    previous = await expectRestamped(previous, async () => {
      await instance.do.newStoreTestItem({ title: "formed", tags: [] });
      await instance.do.createStoreTestItemInForm({ sliceName: "storeTestItemByTags" });
    });
    previous = await expectRestamped(previous, () =>
      instance.do.updateStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa", { title: "updated", count: 0, tags: [] }),
    );
    previous = await expectRestamped(previous, () =>
      instance.do.setStoreTestItem(new StoreTestLight({ id: "aaaaaaaaaaaaaaaaaaaaaaaa", title: "pushed" }) as never),
    );
    previous = await expectRestamped(previous, () => instance.do.mergeStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa", {}));
    await expectRestamped(previous, () => instance.do.removeStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa"));
  });

  test("invalidate<Model> stamps every slice stale without a request", async () => {
    setupEnv();
    const signal = makeSignal();
    class InvalidateStore extends store(signal, () => ({})) {}
    StoreRegistry.register(InvalidateStore);
    const instance = new StoreInstance(makeRoot("invalidateRoot", InvalidateStore));
    await instance.do.initStoreTestItemByTitle("Ada");
    const initAt = (instance.get().storeTestItemInitAtByTitle as Date).getTime();
    Object.values(signal.calls).forEach((call) => {
      call.mockClear();
    });
    await laterMoment();

    await instance.do.invalidateStoreTestItem();
    ["storeTestItemStaleAt", "storeTestItemStaleAtByTitle", "storeTestItemStaleAtByTags"].forEach((key) => {
      expect((instance.get()[key] as Date).getTime()).toBeGreaterThan(initAt);
    });
    Object.values(signal.calls).forEach((call) => {
      expect(call).not.toHaveBeenCalled();
    });
  });

  test("a model write lands in one set across every slice holding the row, and leaves the old lists as they were", async () => {
    setupEnv();
    const signal = makeSignal();
    class OneWriteStore extends store(signal, () => ({})) {}
    StoreRegistry.register(OneWriteStore);
    const instance = new StoreInstance(makeRoot("oneWriteRoot", OneWriteStore));
    await instance.do.initStoreTestItem();
    await instance.do.initStoreTestItemByTitle("Ada");
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    type Rows = DataList<InstanceType<typeof StoreTestLight>>;
    const listsOf = () => [instance.get().storeTestItemList as Rows, instance.get().storeTestItemListByTitle as Rows];
    const setsDuring = async (write: () => unknown) => {
      let setNum = 0;
      const unsubscribe = instance.subscribe(() => {
        setNum++;
      });
      await write();
      unsubscribe();
      return setNum;
    };

    const untouched = instance.get().storeTestItemListByTags;
    const loaded = listsOf();
    expect(await setsDuring(() => instance.do.updateStoreTestItem(id, { title: "updated", count: 0, tags: [] }))).toBe(
      1,
    );
    expect(listsOf().map((list) => list.get(id)?.title)).toEqual(["updated", "updated"]);
    expect(loaded.map((list) => list.get(id)?.title)).toEqual(["Ada", "Ada"]);

    const updated = listsOf();
    expect(
      await setsDuring(() => instance.do.setStoreTestItem(new StoreTestLight({ id, title: "pushed" }) as never)),
    ).toBe(1);
    expect(listsOf().map((list) => list.get(id)?.title)).toEqual(["pushed", "pushed"]);
    expect(updated.map((list) => list.get(id)?.title)).toEqual(["updated", "updated"]);

    expect(await setsDuring(() => instance.do.removeStoreTestItem(id))).toBe(1);
    expect(listsOf().map((list) => list.has(id))).toEqual([false, false]);
    expect(instance.get().storeTestItemListByTags).toBe(untouched);

    await instance.do.createStoreTestItem(
      { title: "created", count: 0, tags: [] },
      { sliceName: "storeTestItemNowhere" },
    );
    expect(instance.get()).toMatchObject({ storeTestItemLoading: false, storeTestItem: { title: "created" } });
  });

  test("overlapping creates each add their row and count to the list", async () => {
    setupEnv();
    const signal = makeSignal();
    class OverlappingCreateStore extends store(signal, () => ({})) {}
    StoreRegistry.register(OverlappingCreateStore);
    const instance = new StoreInstance(makeRoot("overlappingCreateRoot", OverlappingCreateStore));
    await instance.do.initStoreTestItem({}, { limit: 2 });
    expect(instance.get().lastPageOfStoreTestItem).toBe(1);
    const answers: ((model: unknown) => void)[] = [];
    signal.calls.createStoreTestItem = mock(() => new Promise((resolve) => answers.push(resolve)));

    const first = instance.do.createStoreTestItem({ title: "one", count: 0, tags: [] });
    const second = instance.do.createStoreTestItem({ title: "two", count: 0, tags: [] });
    answers[0]?.(new StoreTestFull({ id: "cccccccccccccccccccccccc", title: "one" } as never));
    await first;
    answers[1]?.(new StoreTestFull({ id: "dddddddddddddddddddddddd", title: "two" } as never));
    await second;

    const rows = [...(instance.get().storeTestItemList as DataList<InstanceType<typeof StoreTestLight>>)];
    expect(rows.map((row) => row.title)).toEqual(["two", "one", "Ada", "Ben"]);
    expect((instance.get().storeTestItemInsight as { count: number }).count).toBe(4);
    expect(instance.get().lastPageOfStoreTestItem).toBe(2);
  });

  const deferredCall = () => {
    const pending: { resolve: (model: unknown) => void; reject: (error: Error) => void }[] = [];
    const call = mock(
      (..._args: unknown[]) =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );
    return {
      call,
      answer: (model: unknown, idx = pending.length - 1) => pending[idx]?.resolve(model),
      refuse: (error: Error) => pending.at(-1)?.reject(error),
    };
  };
  const setsDuring = async (instance: StoreInstance, write: () => unknown) => {
    let setNum = 0;
    const unsubscribe = instance.subscribe(() => {
      setNum++;
    });
    await write();
    unsubscribe();
    return setNum;
  };
  type Rows = DataList<InstanceType<typeof StoreTestLight>>;

  test("merge<Model> marks the open model loading under its own key, then lands in one set", async () => {
    setupEnv();
    const signal = makeSignal();
    class MergeLoadingStore extends store(signal, () => ({})) {}
    StoreRegistry.register(MergeLoadingStore);
    const instance = new StoreInstance(makeRoot("mergeLoadingRoot", MergeLoadingStore));
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await instance.do.initStoreTestItem();
    await instance.do.initStoreTestItemByTitle("Ada");
    await instance.do.viewStoreTestItem(id);
    const merge = deferredCall();
    signal.calls.mergeStoreTestItem = merge.call;

    const merging = instance.do.mergeStoreTestItem(id, { title: "merged" });
    expect(instance.get().storeTestItemLoading).toBe(id);
    expect(instance.get()).not.toHaveProperty("modelLoading");

    const setNum = await setsDuring(instance, async () => {
      merge.answer(new StoreTestFull({ id, title: "merged" } as never));
      await merging;
    });
    expect(setNum).toBe(1);
    expect(instance.get()).toMatchObject({ storeTestItemLoading: false, storeTestItem: { title: "merged" } });
    const lists = [instance.get().storeTestItemList as Rows, instance.get().storeTestItemListByTitle as Rows];
    expect(lists.map((list) => list.get(id)?.title)).toEqual(["merged", "merged"]);
  });

  type Open = (instance: StoreInstance, id: string) => Promise<unknown>;
  const viewIt: Open = (instance, id) => instance.do.viewStoreTestItem(id) as Promise<unknown>;
  const editIt: Open = (instance, id) => instance.do.editStoreTestItem(id) as Promise<unknown>;
  const failedWrites: [string, string, Open, Open][] = [
    [
      "merge<Model>",
      "storeTestItemLoading",
      viewIt,
      (instance, id) => instance.do.mergeStoreTestItem(id, { title: "merged" }) as Promise<unknown>,
    ],
    [
      "update<Model>",
      "storeTestItemLoading",
      viewIt,
      (instance, id) =>
        instance.do.updateStoreTestItem(id, { title: "updated", count: 0, tags: [] }) as Promise<unknown>,
    ],
    [
      "update<Model>InForm",
      "storeTestItemLoading",
      editIt,
      (instance) => instance.do.updateStoreTestItemInForm() as Promise<unknown>,
    ],
    [
      "create<Model>",
      "storeTestItemLoading",
      viewIt,
      (instance) => instance.do.createStoreTestItem({ title: "created", count: 0, tags: [] }) as Promise<unknown>,
    ],
    [
      "create<Model>InForm",
      "storeTestItemLoading",
      (instance) => instance.do.newStoreTestItem({ title: "formed", tags: [] }) as Promise<unknown>,
      (instance) => instance.do.createStoreTestItemInForm() as Promise<unknown>,
    ],
    ["view<Model>", "storeTestItemLoading", viewIt, viewIt],
    ["edit<Model>", "storeTestItemFormLoading", viewIt, editIt],
  ];
  for (const [action, flagKey, open, write] of failedWrites)
    test(`a failed ${action} ends the loading it started`, async () => {
      setupEnv();
      const signal = makeSignal();
      class FailedWriteStore extends store(signal, () => ({})) {}
      StoreRegistry.register(FailedWriteStore);
      const instance = new StoreInstance(makeRoot(`failedWriteRoot${action}`, FailedWriteStore));
      const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
      await open(instance, id);
      const refuse = mock(async () => {
        throw new Error("network gone");
      });
      for (const endpoint of ["mergeStoreTestItem", "updateStoreTestItem", "createStoreTestItem", "storeTestItem"])
        signal.calls[endpoint] = refuse;

      await expect(write(instance, id)).rejects.toThrow("network gone");
      expect(refuse).toHaveBeenCalledTimes(1);
      expect(instance.get()[flagKey]).toBe(false);
    });

  test("a failed write leaves the loading flag to a view<Model> that started during its request", async () => {
    setupEnv();
    const signal = makeSignal();
    class FailedDuringViewStore extends store(signal, () => ({})) {}
    StoreRegistry.register(FailedDuringViewStore);
    const instance = new StoreInstance(makeRoot("failedDuringViewRoot", FailedDuringViewStore));
    const [first, second] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
    await instance.do.viewStoreTestItem(first);
    const merge = deferredCall();
    const view = deferredCall();
    signal.calls.mergeStoreTestItem = merge.call;
    signal.calls.storeTestItem = view.call;

    const merging = instance.do.mergeStoreTestItem(first, { title: "merged" });
    const viewing = instance.do.viewStoreTestItem(second);
    merge.refuse(new Error("network gone"));
    await expect(merging).rejects.toThrow("network gone");
    expect(instance.get().storeTestItemLoading).toBe(second);
    view.answer(new StoreTestFull({ id: second, title: "second" } as never));
    await viewing;
    expect(instance.get()).toMatchObject({ storeTestItemLoading: false, storeTestItem: { id: second } });
  });

  test("a view<Model> of the same record during a write keeps its own loading flag", async () => {
    setupEnv();
    const signal = makeSignal();
    class SameRecordViewStore extends store(signal, () => ({})) {}
    StoreRegistry.register(SameRecordViewStore);
    const instance = new StoreInstance(makeRoot("sameRecordViewRoot", SameRecordViewStore));
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await instance.do.viewStoreTestItem(id);
    const merge = deferredCall();
    const view = deferredCall();
    signal.calls.mergeStoreTestItem = merge.call;
    signal.calls.storeTestItem = view.call;

    const merging = instance.do.mergeStoreTestItem(id, { title: "merged" });
    const viewing = instance.do.viewStoreTestItem(id);
    merge.answer(new StoreTestFull({ id, title: "merged" } as never));
    await merging;
    expect(instance.get()).toMatchObject({ storeTestItemLoading: id, storeTestItem: { title: "merged" } });
    view.answer(new StoreTestFull({ id, title: "fresh" } as never));
    await viewing;
    expect(instance.get()).toMatchObject({ storeTestItemLoading: false, storeTestItem: { title: "fresh" } });
  });

  test("a write whose landing throws still ends its loading", async () => {
    setupEnv();
    const signal = makeSignal();
    class ThrowingLandStore extends store(signal, () => ({})) {}
    StoreRegistry.register(ThrowingLandStore);
    const instance = new StoreInstance(makeRoot("throwingLandRoot", ThrowingLandStore));
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await instance.do.viewStoreTestItem(id);
    signal.calls.mergeStoreTestItem = mock(async () => null);

    await expect(instance.do.mergeStoreTestItem(id, { title: "merged" })).rejects.toThrow();
    expect(instance.get().storeTestItemLoading).toBe(false);
  });

  test("a view<Model> or edit<Model> overtaken by another does not land its record", async () => {
    setupEnv();
    const signal = makeSignal();
    class OvertakenOpenStore extends store(signal, () => ({})) {}
    StoreRegistry.register(OvertakenOpenStore);
    const instance = new StoreInstance(makeRoot("overtakenOpenRoot", OvertakenOpenStore));
    const [first, second] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
    const read = deferredCall();
    signal.calls.storeTestItem = read.call;

    const openTwice = async (open: Open) => {
      const opening = open(instance, first);
      const reopening = open(instance, second);
      read.answer(new StoreTestFull({ id: second, title: "second" } as never));
      await reopening;
      read.answer(new StoreTestFull({ id: first, title: "first" } as never), read.call.mock.calls.length - 2);
      await opening;
    };

    await openTwice(viewIt);
    expect(instance.get()).toMatchObject({ storeTestItem: { id: second }, storeTestItemLoading: false });
    await openTwice(editIt);
    expect(instance.get()).toMatchObject({
      storeTestItem: { id: second },
      storeTestItemForm: { id: second, title: "second" },
      storeTestItemFormLoading: false,
    });
  });

  const failedOpens: [string, Open, string][] = [
    ["view<Model>", viewIt, "view"],
    ["edit<Model>", editIt, "edit"],
  ];
  for (const [action, open, modal] of failedOpens)
    test(`a failed ${action} that is still the latest open closes its modal, unless the modal already shows that record`, async () => {
      setupEnv();
      const signal = makeSignal();
      class FailedOpenStore extends store(signal, () => ({})) {}
      StoreRegistry.register(FailedOpenStore);
      const instance = new StoreInstance(makeRoot(`failedOpenRoot${action}`, FailedOpenStore));
      const [first, second] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
      const loaded = signal.calls.storeTestItem;
      const read = deferredCall();
      signal.calls.storeTestItem = read.call;

      const opening = open(instance, first);
      const failing = open(instance, second);
      read.refuse(new Error("network gone"));
      await expect(failing).rejects.toThrow("network gone");
      expect(instance.get().storeTestItemModal).toBeNull();
      read.answer(new StoreTestFull({ id: first, title: "first" } as never), 0);
      await opening;
      expect(instance.get()).toMatchObject({ storeTestItemModal: null, storeTestItem: null });

      signal.calls.storeTestItem = loaded;
      await open(instance, first);
      signal.calls.storeTestItem = read.call;
      const refreshing = open(instance, first);
      read.refuse(new Error("network gone"));
      await expect(refreshing).rejects.toThrow("network gone");
      expect(instance.get()).toMatchObject({ storeTestItemModal: modal, storeTestItem: { id: first } });
    });

  test("a create<Model> leaves the open model and its modal to a view<Model> opened during its request", async () => {
    setupEnv();
    const signal = makeSignal();
    class CreateDuringViewStore extends store(signal, () => ({})) {}
    StoreRegistry.register(CreateDuringViewStore);
    const instance = new StoreInstance(makeRoot("createDuringViewRoot", CreateDuringViewStore));
    const create = deferredCall();
    signal.calls.createStoreTestItem = create.call;

    const creating = instance.do.createStoreTestItem({ title: "created", count: 0, tags: [] });
    expect(instance.get().storeTestItemLoading).toBe(true);
    await instance.do.viewStoreTestItem("aaaaaaaaaaaaaaaaaaaaaaaa");
    create.answer(new StoreTestFull({ id: "cccccccccccccccccccccccc", title: "created" } as never));
    await creating;
    expect(instance.get()).toMatchObject({
      storeTestItem: { id: "aaaaaaaaaaaaaaaaaaaaaaaa" },
      storeTestItemModal: "view",
      storeTestItemLoading: false,
    });
  });

  test("update<Model>InForm leaves the form and modal to an edit<Model> of another record opened during the save", async () => {
    setupEnv();
    const signal = makeSignal();
    class EditDuringSaveStore extends store(signal, () => ({})) {}
    StoreRegistry.register(EditDuringSaveStore);
    const instance = new StoreInstance(makeRoot("editDuringSaveRoot", EditDuringSaveStore));
    const [first, second] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
    const loaded = signal.calls.storeTestItem;
    const save = deferredCall();
    const read = deferredCall();
    signal.calls.updateStoreTestItem = save.call;
    const editFirst = async () => {
      signal.calls.storeTestItem = loaded;
      await instance.do.editStoreTestItem(first);
      signal.calls.storeTestItem = read.call;
    };
    const editedSecond = { storeTestItemForm: { id: second, title: "second" }, storeTestItemModal: "edit" };

    await editFirst();
    await instance.do.setTitleOnStoreTestItem("edited");
    const saving = instance.do.updateStoreTestItemInForm();
    const editing = instance.do.editStoreTestItem(second);
    read.answer(new StoreTestFull({ id: second, title: "second" } as never));
    await editing;
    save.answer(new StoreTestFull({ id: first, title: "edited" } as never));
    await saving;
    expect(instance.get()).toMatchObject({ ...editedSecond, storeTestItemFormLoading: false });

    await editFirst();
    const resaving = instance.do.updateStoreTestItemInForm();
    const reediting = instance.do.editStoreTestItem(second);
    save.answer(new StoreTestFull({ id: first, title: "loaded" } as never));
    await resaving;
    expect(instance.get()).toMatchObject({ storeTestItemModal: "edit", storeTestItemFormLoading: second });
    read.answer(new StoreTestFull({ id: second, title: "second" } as never));
    await reediting;
    expect(instance.get()).toMatchObject({ ...editedSecond, storeTestItemFormLoading: false });
  });

  const viewRaces: [
    string,
    "mergeStoreTestItem" | "updateStoreTestItem",
    (instance: StoreInstance, id: string) => Promise<unknown>,
    (instance: StoreInstance, id: string) => Promise<unknown>,
  ][] = [
    [
      "merge<Model>",
      "mergeStoreTestItem",
      (instance, id) => instance.do.viewStoreTestItem(id) as Promise<unknown>,
      (instance, id) => instance.do.mergeStoreTestItem(id, { title: "written" }) as Promise<unknown>,
    ],
    [
      "update<Model>",
      "updateStoreTestItem",
      (instance, id) => instance.do.viewStoreTestItem(id) as Promise<unknown>,
      (instance, id) =>
        instance.do.updateStoreTestItem(id, { title: "written", count: 0, tags: [] }) as Promise<unknown>,
    ],
    [
      "update<Model>InForm",
      "updateStoreTestItem",
      (instance, id) => instance.do.editStoreTestItem(id) as Promise<unknown>,
      (instance) => instance.do.updateStoreTestItemInForm() as Promise<unknown>,
    ],
  ];
  for (const [action, endpoint, open, write] of viewRaces)
    test(`${action} leaves the open model and its loading flag to a view<Model> that started during the request`, async () => {
      setupEnv();
      const signal = makeSignal();
      class ViewRaceStore extends store(signal, () => ({})) {}
      StoreRegistry.register(ViewRaceStore);
      const instance = new StoreInstance(makeRoot(`viewRaceRoot${action}`, ViewRaceStore));
      const [first, second] = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"];
      const loaded = signal.calls.storeTestItem;
      const written = deferredCall();
      const view = deferredCall();
      signal.calls[endpoint] = written.call;
      const openThenHold = async (id: string) => {
        signal.calls.storeTestItem = loaded;
        await open(instance, id);
        signal.calls.storeTestItem = view.call;
      };

      await openThenHold(first);
      const writing = write(instance, first);
      const viewing = instance.do.viewStoreTestItem(second);
      written.answer(new StoreTestFull({ id: first, title: "written" } as never));
      await writing;
      expect(instance.get()).toMatchObject({
        storeTestItemLoading: second,
        storeTestItemModal: "view",
        storeTestItem: { id: first, title: "written" },
      });
      view.answer(new StoreTestFull({ id: second, title: "second" } as never));
      await viewing;
      expect(instance.get()).toMatchObject({ storeTestItemLoading: false, storeTestItem: { id: second } });

      await openThenHold(second);
      const rewriting = write(instance, second);
      const reviewing = instance.do.viewStoreTestItem(first);
      view.answer(new StoreTestFull({ id: first, title: "first" } as never));
      await reviewing;
      written.answer(new StoreTestFull({ id: second, title: "written again" } as never));
      await rewriting;
      expect(instance.get()).toMatchObject({
        storeTestItemLoading: false,
        storeTestItemModal: "view",
        storeTestItem: { id: first, title: "first" },
      });
    });

  test("update<Model>InForm lands the answer, the lists and the form reset in one set", async () => {
    setupEnv();
    const signal = makeSignal();
    class UpdateInFormStore extends store(signal, () => ({})) {}
    StoreRegistry.register(UpdateInFormStore);
    const instance = new StoreInstance(makeRoot("updateInFormRoot", UpdateInFormStore));
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await instance.do.initStoreTestItem();
    await instance.do.initStoreTestItemByTitle("Ada");
    await instance.do.editStoreTestItem(id);
    await instance.do.setTitleOnStoreTestItem("edited");
    const update = deferredCall();
    signal.calls.updateStoreTestItem = update.call;

    const updating = instance.do.updateStoreTestItemInForm();
    expect(instance.get().storeTestItemLoading).toBe(id);
    expect(update.call.mock.calls[0]?.[1]).toMatchObject({ title: "edited" });

    const setNum = await setsDuring(instance, async () => {
      update.answer(new StoreTestFull({ id, title: "edited" } as never));
      await updating;
    });
    expect(setNum).toBe(1);
    expect(instance.get()).toMatchObject({
      storeTestItemLoading: false,
      storeTestItem: { title: "edited" },
      storeTestItemForm: { title: "" },
    });
    const lists = [instance.get().storeTestItemList as Rows, instance.get().storeTestItemListByTitle as Rows];
    expect(lists.map((list) => list.get(id)?.title)).toEqual(["edited", "edited"]);
  });

  test("a remove the server answers without removedAt updates the row in place, in one set", async () => {
    setupEnv();
    const signal = makeSignal();
    class SoftRemoveStore extends store(signal, () => ({})) {}
    StoreRegistry.register(SoftRemoveStore);
    const instance = new StoreInstance(makeRoot("softRemoveRoot", SoftRemoveStore));
    const id = "aaaaaaaaaaaaaaaaaaaaaaaa";
    await instance.do.initStoreTestItem();
    await instance.do.initStoreTestItemByTitle("Ada");
    await instance.do.viewStoreTestItem(id);
    signal.calls.removeStoreTestItem = mock(
      async (rowId: string) => new StoreTestFull({ id: rowId, title: "archived" }),
    );
    const insights = [instance.get().storeTestItemInsight, instance.get().storeTestItemInsightByTitle];

    expect(await setsDuring(instance, () => instance.do.removeStoreTestItem(id, { modal: null }))).toBe(1);
    const lists = [instance.get().storeTestItemList as Rows, instance.get().storeTestItemListByTitle as Rows];
    expect(lists.map((list) => list.get(id)?.title)).toEqual(["archived", "archived"]);
    expect([instance.get().storeTestItemInsight, instance.get().storeTestItemInsightByTitle]).toEqual(insights);
    expect(instance.get().storeTestItemModal).toBeNull();

    await instance.do.viewStoreTestItem(id);
    await instance.do.removeStoreTestItem("cccccccccccccccccccccccc", { modal: null });
    expect(instance.get().storeTestItemModal).toBe("view");
  });

  test("a create into a loaded slice that is not live prepends the row and counts it there only", async () => {
    setupEnv();
    const signal = makeSignal();
    signal.calls.storeTestItemListByTags = mock(async () => [
      new StoreTestLight({ id: "bbbbbbbbbbbbbbbbbbbbbbbb", title: "Ben" }),
    ]);
    signal.calls.storeTestItemInsightByTags = mock(async () => new StoreTestInsight({ count: 1 }));
    class NonLiveCreateStore extends store(signal, () => ({})) {}
    StoreRegistry.register(NonLiveCreateStore);
    const instance = new StoreInstance(makeRoot("nonLiveCreateRoot", NonLiveCreateStore));
    await instance.do.initStoreTestItem();
    await instance.do.initStoreTestItemByTitle("Ada");
    await instance.do.initStoreTestItemByTags(["a"]);
    const untouched = [instance.get().storeTestItemList, instance.get().storeTestItemListByTitle];

    await instance.do.createStoreTestItem(
      { title: "created", count: 0, tags: [] },
      { sliceName: "storeTestItemByTags" },
    );
    expect([...(instance.get().storeTestItemListByTags as Rows)].map((row) => row.title)).toEqual(["created", "Ben"]);
    expect((instance.get().storeTestItemInsightByTags as { count: number }).count).toBe(2);
    expect([instance.get().storeTestItemList, instance.get().storeTestItemListByTitle]).toEqual(untouched);
  });
});

describe("StoreRegistry and root assembly", () => {
  test("registers prototype actions, merges roots, and builds a singleton with use/do/slice facades", async () => {
    setupEnv();
    class FirstStore extends store("firstStore" as const, () => ({ firstValue: 1 })) {
      setFirstToTwo() {
        this.set({ firstValue: 2 });
      }
    }
    class SecondStore extends store("secondStore" as const, () => ({ secondValue: "a" })) {
      setSecond(value: string) {
        this.set({ secondValue: value });
      }
    }
    StoreRegistry.register(FirstStore);
    StoreRegistry.register(SecondStore);
    const FirstRoot = StoreRegistry.merge("firstRoot" as const, FirstStore);
    const Root = StoreRegistry.merge("combinedRoot" as const, FirstRoot, SecondStore);

    expect(StoreRegistry.get("firstStore")).toBe(FirstStore);
    expect(FirstStore[ACTION_META].setFirstToTwo).toBeInstanceOf(Function);
    expect(Root[STATE_META]).toMatchObject({ firstValue: 1, secondValue: "a" });
    expect(Root[ACTION_META]).toHaveProperty("setFirstToTwo");
    expect(Root[ACTION_META]).toHaveProperty("setSecond");

    const built = StoreRegistry.build(Root);
    const same = StoreRegistry.build(Root);
    expect(same).toBe(built);
    await built.do.setFirstToTwo();
    await built.do.setSecond("b");
    expect(built.get()).toMatchObject({ firstValue: 2, secondValue: "b" });
    await built.do.setFirstValue(3);
    expect(built.get().firstValue).toBe(3);
    expect(built.use).toHaveProperty("firstValue");
  });

  test("a model's own piece loading after the whole runtime built its store adds no second store", async () => {
    setupEnv();
    const signal = makeSignal();
    class HandedStore extends store(signal, () => ({ handedDraft: "" })) {
      writeHandedDraft(value: string) {
        this.set({ handedDraft: value });
      }
    }
    class BesideStore extends store("besideStore" as const, () => ({ besideValue: 1 })) {}
    const whole = StoreRegistry.build(
      StoreRegistry.merge(
        "wholeRuntimeRoot" as const,
        StoreRegistry.register(HandedStore),
        StoreRegistry.register(BesideStore),
      ),
    );
    await whole.do.writeHandedDraft("typed before the reference loaded");
    const sliceActions = whole.do as unknown as Record<string, (title: string) => Promise<void>>;
    await sliceActions.initStoreTestItemByTitle("Ada");
    const rows = whole.get().storeTestItemListByTitle;
    const sliceBefore = whole.slice.storeTestItemByTitle;
    const heard: string[] = [];
    const unsubscribe = whole.sub(
      (state) => state.handedDraft,
      (draft) => heard.push(draft),
    );
    const listCalls = signal.calls.storeTestItemListByTitle.mock.calls.length;

    const piece = StoreRegistry.register(HandedStore);
    const afterPiece = StoreRegistry.build(StoreRegistry.merge("storeTestItem" as const, piece));

    expect(afterPiece as unknown).toBe(whole);
    expect(StoreRegistry.get("storeTestItem")).toBe(HandedStore);
    expect(heard).toEqual([]);
    expect(afterPiece.get()).toMatchObject({ handedDraft: "typed before the reference loaded", besideValue: 1 });
    expect(afterPiece.get().storeTestItemListByTitle).toBe(rows);
    expect(sliceBefore.get().storeTestItemList).toBe(rows);
    expect(afterPiece.slice.storeTestItemByTitle.get().storeTestItemList).toBe(rows);
    expect(signal.calls.storeTestItemListByTitle.mock.calls.length).toBe(listCalls);

    await afterPiece.do.writeHandedDraft("typed after");
    expect(heard).toEqual(["typed after"]);
    expect(whole.get().handedDraft).toBe("typed after");
    unsubscribe();
  });

  test("builds slice facades from root slice metadata", async () => {
    setupEnv();
    const signal = makeSignal();
    class SliceStore extends store(signal, () => ({})) {}
    StoreRegistry.register(SliceStore);
    const instance = new StoreInstance(makeRoot("sliceRoot", SliceStore));
    const slice = instance.slice.storeTestItemByTitle as {
      do: Record<string, (...args: unknown[]) => Promise<void>>;
      get: () => Record<string, unknown>;
      use: Record<string, () => unknown>;
    };

    expect(slice.get()).toMatchObject({
      pageOfStoreTestItem: 1,
      limitOfStoreTestItem: 20,
      sortOfStoreTestItem: "latest",
    });
    await slice.do.initStoreTestItem("Ada");
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenCalled();
    await slice.do.setPageOfStoreTestItem(2);
    expect(instance.get().pageOfStoreTestItemByTitle).toBe(2);
    expect(slice.use).toHaveProperty("pageOfStoreTestItem");
  });

  test("erases action return types on the do facade while keeping args and promise-ness", () => {
    setupEnv();
    class ReturningStore extends store("returningStore" as const, () => ({ returnedValue: 1 })) {
      syncReturn(value: number) {
        this.set({ returnedValue: value });
        return value;
      }
      async asyncReturn(value: number) {
        this.set({ returnedValue: value });
        return { value };
      }
    }
    StoreRegistry.register(ReturningStore);
    const built = StoreRegistry.build(StoreRegistry.merge("returningRoot" as const, ReturningStore));

    type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
    const syncIsVoid: Exact<ReturnType<typeof built.do.syncReturn>, void> = true;
    const asyncIsVoid: Exact<ReturnType<typeof built.do.asyncReturn>, Promise<void>> = true;
    const argsSurvive: Exact<Parameters<typeof built.do.syncReturn>, [value: number]> = true;
    const setterIsVoid: Exact<ReturnType<typeof built.do.setReturnedValue>, void> = true;

    expect([syncIsVoid, asyncIsVoid, argsSurvive, setterIsVoid]).toEqual([true, true, true, true]);
  });
});

describe("StoreInstance with a root added later", () => {
  test("keeps the earlier state, notifies once, hydrates the added persisted key and lets an earlier action reach the added one", async () => {
    setupEnv();
    const browser = installBrowser();
    class EarlyStore extends store("earlyStore" as const, () => ({ earlyValue: 1 })) {
      async askLate(value: string) {
        await (this as unknown as { markLate: (value: string) => Promise<void> }).markLate(value);
      }
    }
    class LateStore extends store("lateStore" as const, ({ persist }) => ({
      lateValue: "initial",
      lateCount: persist(Int, { default: 1, key: "lateCount" }),
    })) {
      markLate(value: string) {
        this.set({ lateValue: value });
      }
    }
    StoreRegistry.register(EarlyStore);
    StoreRegistry.register(LateStore);
    browser.localStorage.setItem(LateStore[STATE_DERIVED_META].persistSession.lateCount.storageKey, JSON.stringify(7));
    const instance = new StoreInstance(makeRoot("earlyRoot", EarlyStore));
    instance.set({ earlyValue: 2 });
    await expect(instance.do.askLate("before")).rejects.toThrow(TypeError);
    let notified = 0;
    instance.subscribe(() => notified++);

    instance.addStore(makeRoot("lateRoot", LateStore));

    expect(notified).toBe(1);
    expect(instance.get()).toMatchObject({ earlyValue: 2, lateValue: "initial", lateCount: 7 });
    await instance.do.askLate("after");
    expect(instance.get().lateValue).toBe("after");
    uninstallBrowser();
  });

  test("keeps st.do.<action> and a generated setter the same function when a later root repeats their store", () => {
    setupEnv();
    class RepeatedStore extends store("repeatedStore" as const, () => ({ repeatedValue: 1 })) {
      bumpRepeated() {
        this.set({ repeatedValue: 2 });
      }
    }
    class BesideStore extends store("besideStore" as const, () => ({ besideValue: 1 })) {}
    StoreRegistry.register(RepeatedStore);
    StoreRegistry.register(BesideStore);
    const instance = new StoreInstance(makeRoot("repeatedRoot", RepeatedStore));
    const { bumpRepeated, setRepeatedValue } = instance.do;

    instance.addStore(makeRoot("besideRoot", RepeatedStore, BesideStore));

    expect(instance.do.bumpRepeated).toBe(bumpRepeated);
    expect(instance.do.setRepeatedValue).toBe(setRepeatedValue);
  });

  test("lets a later root's static silent quiet an action an earlier root built from the same method", async () => {
    setupEnv();
    class LoudLibStore extends store("quietedStore" as const, () => ({ messages: [] as { key: string }[] })) {
      showMessage(message: { key: string }) {
        this.set({ messages: [...this.get().messages, { key: message.key }] });
      }
      async failThing() {
        throw new Error("quietedStore.error.failed");
      }
    }
    StoreRegistry.register(LoudLibStore);
    class QuietAppStore extends store("quietedStore" as const, () => ({}), LoudLibStore) {
      static silent = ["failThing"] satisfies (keyof QuietAppStore)[];
    }
    StoreRegistry.register(QuietAppStore);
    const instance = new StoreInstance(makeRoot("loudLibRoot", LoudLibStore));
    const { failThing } = instance.do;

    instance.addStore(makeRoot("quietAppRoot", QuietAppStore));

    await expect(instance.do.failThing()).rejects.toThrow("quietedStore.error.failed");
    expect(instance.get().messages).toEqual([]);
    expect(instance.do.failThing).toBe(failThing);
  });

  test("keeps a declared set<Key> action when a later root that does not declare it is added", async () => {
    setupEnv();
    class DeclaringStore extends store("declaringStore" as const, () => ({ declaredValue: 1 })) {
      setDeclaredValue(value: number) {
        this.set({ declaredValue: value * 10 });
      }
    }
    class UnrelatedStore extends store("unrelatedStore" as const, () => ({ unrelatedValue: 1 })) {}
    StoreRegistry.register(DeclaringStore);
    StoreRegistry.register(UnrelatedStore);
    const instance = new StoreInstance(makeRoot("declaringRoot", DeclaringStore));
    const { setDeclaredValue } = instance.do;

    instance.addStore(makeRoot("unrelatedRoot", UnrelatedStore));
    await instance.do.setDeclaredValue(2);

    expect(instance.do.setDeclaredValue).toBe(setDeclaredValue);
    expect(instance.get().declaredValue).toBe(20);
    expect(instance.generatedSetters.has("setDeclaredValue")).toBe(false);
  });

  test("keeps a lib store's persisted value when the app store extending it redeclares the key as plain state, whichever root comes first", () => {
    setupEnv();
    const browser = installBrowser();
    class PaletteLibStore extends store("paletteStore" as const, ({ persist }) => ({
      paletteMode: persist(String, { default: "system", key: "paletteMode" }),
    })) {}
    StoreRegistry.register(PaletteLibStore);
    class PaletteAppStore extends store("paletteStore" as const, () => ({ paletteMode: "dark" }), PaletteLibStore) {}
    StoreRegistry.register(PaletteAppStore);
    browser.localStorage.setItem(
      PaletteLibStore[STATE_DERIVED_META].persistSession.paletteMode.storageKey,
      JSON.stringify("light"),
    );
    const [libRoot, appRoot] = [
      makeRoot("paletteLibRoot", PaletteLibStore),
      makeRoot("paletteAppRoot", PaletteAppStore),
    ];

    const answers = [[libRoot, appRoot], [appRoot, libRoot], [appRoot], [libRoot, appRoot, libRoot, appRoot]].map(
      ([first, ...rest]) => {
        const instance = new StoreInstance(first ?? libRoot);
        for (const root of rest) instance.addStore(root);
        return instance.get().paletteMode;
      },
    );

    expect(answers).toEqual(["light", "light", "light", "light"]);
    uninstallBrowser();
  });

  test("keeps what an app store overrides when its lib's own piece loads again after it", async () => {
    setupEnv();
    const [libSignal, appSignal] = [makeSignal(), makeSignal()];
    const seen: string[] = [];
    class LibItemStore extends store(libSignal, () => ({})) {
      static silent = ["sayWhose"] satisfies (keyof LibItemStore)[];
      sayWhose() {
        seen.push("lib");
      }
      async initStoreTestItemByTitle() {
        seen.push("lib list");
      }
    }
    StoreRegistry.register(LibItemStore);
    class AppItemStore extends store(appSignal, () => ({})) {
      sayWhose() {
        seen.push("app");
      }
      async initStoreTestItemByTitle() {
        seen.push("app list");
      }
    }
    StoreRegistry.register(AppItemStore);
    const instance = new StoreInstance(makeRoot("overriddenLibRoot", LibItemStore));
    instance.addStore(makeRoot("overridingAppRoot", AppItemStore));
    const { sayWhose } = instance.do;

    StoreRegistry.register(LibItemStore);
    instance.addStore(makeRoot("lateLibPiece", LibItemStore));
    await instance.do.sayWhose();
    await (instance.slice.storeTestItemByTitle as { do: Record<string, () => Promise<void>> }).do.initStoreTestItem();

    expect(seen).toEqual(["app", "app list"]);
    expect(instance.do.sayWhose).toBe(sayWhose);
    expect(instance.actionOwners.get("sayWhose")?.silent).toBeUndefined();
    expect(StoreRegistry.get("storeTestItem")).toBe(AppItemStore);
  });

  test("replaces st.do.<action> when a later root brings a different method under its name", async () => {
    setupEnv();
    class ReplacedStore extends store("replacedStore" as const, () => ({ replacedValue: 1 })) {
      markReplaced() {
        this.set({ replacedValue: 2 });
      }
    }
    StoreRegistry.register(ReplacedStore);
    const instance = new StoreInstance(makeRoot("replacedRoot", ReplacedStore));
    const before = instance.do.markReplaced;
    class EditedStore extends store("replacedStore" as const, () => ({ replacedValue: 1 })) {
      markReplaced() {
        this.set({ replacedValue: 3 });
      }
    }
    StoreRegistry.register(EditedStore);

    instance.addStore(makeRoot("editedRoot", EditedStore));
    await instance.do.markReplaced();

    expect(instance.do.markReplaced).not.toBe(before);
    expect(instance.get().replacedValue).toBe(3);
  });

  test("touches only the keys the added root brings, however many roots were added before it", () => {
    setupEnv();
    const browser = installBrowser();
    const work = { selectors: 0, searches: 0, storageReads: 0, useWrites: 0, doWrites: 0, derivedMetaReads: 0 };
    const readItem = browser.localStorage.getItem.bind(browser.localStorage);
    browser.localStorage.getItem = (key: string) => {
      work.storageReads++;
      return readItem(key);
    };
    const countedStore = (index: number) => {
      class CountedStore extends store(
        `countedStore${index}`,
        ({ persist }) => ({ [`plain${index}`]: 0, [`kept${index}`]: persist(Int, { default: 0 }) }),
        ({ computed, search }) => ({
          [`label${index}`]: computed([`plain${index}`], (plain) => {
            work.selectors++;
            return `${plain}`;
          }),
          [`query${index}`]: search(`q${index}`, String, { default: "" }),
        }),
      ) {}
      StoreRegistry.register(CountedStore);
      const searchMeta = CountedStore[STATE_DERIVED_META].search[`query${index}`];
      const { parseSearch, getDefault } = searchMeta;
      searchMeta.parseSearch = (searchParams) => {
        work.searches++;
        return parseSearch(searchParams);
      };
      searchMeta.getDefault = () => {
        work.searches++;
        return getDefault();
      };
      const { computed } = CountedStore[STATE_DERIVED_META];
      computed[`label${index}`] = new Proxy(computed[`label${index}`], {
        get: (target, property, receiver) => {
          work.derivedMetaReads++;
          return Reflect.get(target, property, receiver);
        },
      });
      return CountedStore;
    };
    const instance = new StoreInstance(makeRoot("countedRoot0", countedStore(0)));
    const counted = <T extends object>(facade: T, key: "useWrites" | "doWrites") =>
      new Proxy(facade, {
        set: (target, property, value, receiver) => {
          work[key]++;
          return Reflect.set(target, property, value, receiver);
        },
      });
    instance.use = counted(instance.use, "useWrites");
    instance.do = counted(instance.do, "doWrites");
    const workOf = (root: RootStoreCls) => {
      for (const key of Object.keys(work) as (keyof typeof work)[]) work[key] = 0;
      instance.addStore(root);
      return { ...work };
    };
    const workPerRoot = Array.from({ length: 40 }, (_, index) => {
      const added = countedStore(index + 1);
      return {
        added: workOf(makeRoot(`countedRoot${index + 1}`, added)),
        repeated: workOf(makeRoot(`repeatedRoot${index + 1}`, added)),
      };
    });

    expect(workPerRoot[0].added).toEqual({
      selectors: 2,
      searches: 2,
      storageReads: 2,
      useWrites: 4,
      doWrites: 2,
      derivedMetaReads: 6,
    });
    expect(workPerRoot[0].repeated).toMatchObject({ selectors: 0, searches: 0, storageReads: 0 });
    expect(workPerRoot.at(-1)).toEqual(workPerRoot[0]);
    expect(Object.keys(instance.get())).toHaveLength(41 * 4);
    uninstallBrowser();
  });
});

describe("StoreInstance facades on an unknown key", () => {
  const withNodeEnv = <T>(nodeEnv: string, run: () => T) => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = nodeEnv;
    try {
      return run();
    } finally {
      process.env.NODE_ENV = previous;
    }
  };

  test("throws in development, naming the facade and the key", () => {
    setupEnv();
    class KnownStore extends store("knownStore" as const, () => ({ knownValue: 1 })) {}
    StoreRegistry.register(KnownStore);
    const instance = withNodeEnv("development", () => new StoreInstance(makeRoot("knownRoot", KnownStore)));

    expect(() => instance.do.missingAction).toThrow("st.do.missingAction is not registered");
    expect(() => instance.use.missingValue).toThrow("st.use.missingValue is not registered");
    expect(() => instance.slice.missingSlice).toThrow("st.slice.missingSlice is not registered");
    expect(instance.do.setKnownValue).toBeInstanceOf(Function);
    expect("missingAction" in instance.do).toBe(false);
    expect(instance.do.then).toBeUndefined();
  });

  test("lets React's element check read a facade handed as a prop in development", () => {
    setupEnv();
    class PropStore extends store("propStore" as const, () => ({ propValue: 1 })) {}
    StoreRegistry.register(PropStore);
    const instance = withNodeEnv("development", () => new StoreInstance(makeRoot("propRoot", PropStore)));

    expect(isValidElement(instance.use)).toBe(false);
    expect(isValidElement(instance.do)).toBe(false);
    expect(isValidElement(instance.slice)).toBe(false);
  });

  test("answers undefined in production and under test", () => {
    setupEnv();
    class QuietStore extends store("quietStore" as const, () => ({ quietValue: 1 })) {}
    StoreRegistry.register(QuietStore);
    for (const nodeEnv of ["production", "test"]) {
      const instance = withNodeEnv(nodeEnv, () => new StoreInstance(makeRoot("quietRoot", QuietStore)));

      expect(instance.do.missingAction).toBeUndefined();
      expect(instance.use.missingValue).toBeUndefined();
      expect(instance.slice.missingSlice).toBeUndefined();
    }
  });

  test("calling a key of a store the page did not load throws in production, naming the key", () => {
    setupEnv();
    class LoadedStore extends store("loadedStore" as const, () => ({ loadedValue: 1 })) {}
    StoreRegistry.register(LoadedStore);
    const instance = withNodeEnv("production", () => new StoreInstance(makeRoot("loadedRoot", LoadedStore)));

    expect(() => instance.use.absentValue()).toThrow(TypeError);
    expect(() => instance.use.absentValue()).toThrow("use.absentValue is not a function");
    expect(() => instance.do.setAbsentValue(2)).toThrow("do.setAbsentValue is not a function");
    expect(() => (instance.slice.absentSlice as { use: unknown }).use).toThrow("slice.absentSlice");
    expect(instance.do.setLoadedValue).toBeInstanceOf(Function);
  });
});

describe("live sync store action", () => {
  const liveState = (instance: StoreInstance) => {
    const state = instance.get() as Record<string, any>;
    return {
      ids: [...(state.storeTestItemListByTitle as DataList<{ id: string }>)].map((item) => item.id),
      titles: [...(state.storeTestItemListByTitle as DataList<{ id: string; title: string }>)].map(
        (item) => item.title,
      ),
      count: (state.storeTestItemInsightByTitle as { count: number }).count,
      staleAt: (state.storeTestItemStaleAtByTitle as Date).getTime(),
      lastPage: state.lastPageOfStoreTestItemByTitle as number,
    };
  };
  const arrange = async () => {
    setupEnv();
    const signal = makeSignal();
    class LiveStore extends store(signal, () => ({})) {}
    StoreRegistry.register(LiveStore);
    const instance = new StoreInstance(makeRoot(`liveRoot${Math.random()}`, LiveStore));
    await instance.do.initStoreTestItemByTitle("Ada");
    return { instance, signal };
  };
  const light = (id: string, title: string, createdAt: number) => ({ id, title, createdAt: new Date(createdAt) });

  test("an update replaces a row the window holds and ignores one it does not", async () => {
    const { instance } = await arrange();
    await instance.do.applyLiveStoreTestItemByTitle({
      op: "update",
      id: "aaaaaaaaaaaaaaaaaaaaaaaa",
      light: light("aaaaaaaaaaaaaaaaaaaaaaaa", "Ada Lovelace", 300),
    });
    expect(liveState(instance).titles).toEqual(["Ada Lovelace", "Ben"]);
    expect(liveState(instance).count).toBe(2);

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "update",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 400),
    });
    expect(liveState(instance).titles).toEqual(["Ada Lovelace", "Ben"]);
  });

  test("an update moves a row to the place its new value has, and lets one of a later page in", async () => {
    const { instance } = await arrange();
    await instance.do.initStoreTestItemByTitle("Ada", { sort: "named", limit: 2 });
    const update = async (id: string, title: string) =>
      await instance.do.applyLiveStoreTestItemByTitle({ op: "update", id, light: light(id, title, 300) });
    await update("aaaaaaaaaaaaaaaaaaaaaaaa", "Zoe");
    expect(liveState(instance).titles).toEqual(["Ben", "Zoe"]);
    await update("cccccccccccccccccccccccc", "Cyd");
    expect(liveState(instance).titles).toEqual(["Ben", "Cyd"]);
    expect(liveState(instance).count).toBe(2);
    expect((instance.get() as Record<string, unknown>).hasMoreOfStoreTestItemByTitle).toBe(true);
  });

  test("a leave drops the row and lowers the count", async () => {
    const { instance } = await arrange();
    const before = liveState(instance).staleAt;
    await instance.do.applyLiveStoreTestItemByTitle({ op: "leave", id: "aaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(liveState(instance).ids).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbb"]);
    expect(liveState(instance).count).toBe(1);
    expect(liveState(instance).staleAt).toBeGreaterThanOrEqual(before);

    await instance.do.applyLiveStoreTestItemByTitle({ op: "leave", id: "cccccccccccccccccccccccc" });
    expect(liveState(instance).count).toBe(1);
  });

  test("a leave takes the row out of the chosen ones, from another page and while the list is read too", async () => {
    const { instance } = await arrange();
    const onAnotherPage = "cccccccccccccccccccccccc";
    const rows = [...(instance.get().storeTestItemListByTitle as DataList<{ id: string }>)];
    const chosen = () =>
      [...(instance.get().storeTestItemSelectionByTitle as DataList<{ id: string }>)].map(({ id }) => id);
    await instance.do.selectStoreTestItemByTitle([...rows, { id: onAnotherPage }]);
    await instance.do.applyLiveStoreTestItemByTitle({ op: "leave", id: "aaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(chosen()).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbb", onAnotherPage]);
    await instance.do.applyLiveStoreTestItemByTitle({ op: "leave", id: onAnotherPage });
    expect(chosen()).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbb"]);

    instance.set({ storeTestItemListLoadingByTitle: true });
    await instance.do.applyLiveStoreTestItemByTitle({ op: "leave", id: "bbbbbbbbbbbbbbbbbbbbbbbb" });
    expect(chosen()).toEqual([]);
  });

  test("an enter places the row by the declared sort and raises the count", async () => {
    const { instance } = await arrange();
    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 200),
    });
    expect(liveState(instance).titles).toEqual(["Ada", "Cyd", "Ben"]);
    expect(liveState(instance).count).toBe(3);
    expect(liveState(instance).lastPage).toBe(1);
  });

  test("keeps placing rows after the list has loaded more", async () => {
    setupEnv();
    const signal = makeSignal();
    const server = [400, 300, 200, 100].map(
      (at) =>
        new StoreTestLight({ id: `${at}`.padStart(24, "0"), title: `row${at}`, createdAt: new Date(at) } as never),
    );
    signal.calls.storeTestItemListByTitle = mock(async (_title: string, skip: number, limit: number) =>
      server.slice(skip, skip + limit),
    );
    class LoadMoreLiveStore extends store(signal, () => ({})) {}
    StoreRegistry.register(LoadMoreLiveStore);
    const instance = new StoreInstance(makeRoot("loadMoreLiveRoot", LoadMoreLiveStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 2 });
    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(liveState(instance).titles).toEqual(["row400", "row300", "row200", "row100"]);

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 250),
    });
    expect(liveState(instance).titles).toEqual(["row400", "row300", "Cyd", "row200", "row100"]);

    expect(liveState(instance).count).toBe(3);
  });

  test("a row past the tail waits for the rows the server still holds", async () => {
    setupEnv();
    const signal = makeSignal();
    const server = [400, 300].map(
      (at) =>
        new StoreTestLight({ id: `${at}`.padStart(24, "0"), title: `row${at}`, createdAt: new Date(at) } as never),
    );
    signal.calls.storeTestItemListByTitle = mock(async (_title: string, skip: number, limit: number) =>
      server.slice(skip, skip + limit),
    );
    class TailStore extends store(signal, () => ({})) {}
    StoreRegistry.register(TailStore);
    const instance = new StoreInstance(makeRoot("tailRoot", TailStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 1 });
    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(true);

    const oldest = {
      op: "enter" as const,
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 50),
    };
    await instance.do.applyLiveStoreTestItemByTitle(oldest);
    expect(liveState(instance).titles).toEqual(["row400", "row300"]);

    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(false);
    await instance.do.applyLiveStoreTestItemByTitle(oldest);
    expect(liveState(instance).titles).toEqual(["row400", "row300", "Cyd"]);
  });

  test("a row pushed out of a page that held the whole list, and one that lands past it, can be loaded", async () => {
    setupEnv();
    const signal = makeSignal();
    const rowOf = (at: number) => light(`${at}`.padStart(24, "0"), `row${at}`, at);
    let stored = [200, 100];
    signal.calls.storeTestItemListByTitle = mock(async (_title: string, skip: number, limit: number) =>
      stored.slice(skip, skip + limit).map((at) => new StoreTestLight(rowOf(at) as never)),
    );
    class PushedStore extends store(signal, () => ({})) {}
    StoreRegistry.register(PushedStore);
    const instance = new StoreInstance(makeRoot("pushedRoot", PushedStore));
    const enter = async (at: number) => {
      stored = [...stored, at].sort((left, right) => right - left);
      await instance.do.applyLiveStoreTestItemByTitle({ op: "enter", id: rowOf(at).id, light: rowOf(at) });
    };
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 3 });
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(false);
    await enter(300);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(false);

    await enter(400);
    expect(liveState(instance).titles).toEqual(["row400", "row300", "row200"]);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(true);
    await instance.do.loadMoreOfStoreTestItemByTitle();
    expect(liveState(instance).titles).toEqual(["row400", "row300", "row200", "row100"]);

    stored = [];
    await instance.do.initStoreTestItemByTitle("Ben", { limit: 1 });
    await enter(200);
    await enter(100);
    expect(liveState(instance).titles).toEqual(["row200"]);
    expect(instance.get().hasMoreOfStoreTestItemByTitle).toBe(true);
  });

  test("a `limit: 0` list keeps every row an enter adds and stays on one page", async () => {
    setupEnv();
    const signal = makeSignal();
    const server = Array.from({ length: 25 }, (_, idx) => {
      const at = 1000 - idx * 10;
      return new StoreTestLight({ id: `${at}`.padStart(24, "0"), title: `row${at}`, createdAt: new Date(at) } as never);
    });
    signal.calls.storeTestItemListByTitle = mock(async () => server);
    signal.calls.storeTestItemInsightByTitle = mock(async () => new StoreTestInsight({ count: server.length }));
    class UnpagedStore extends store(signal, () => ({})) {}
    StoreRegistry.register(UnpagedStore);
    const instance = new StoreInstance(makeRoot("unpagedRoot", UnpagedStore));
    await instance.do.initStoreTestItemByTitle("Ada", { limit: 0 });
    expect(liveState(instance).lastPage).toBe(1);

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "dddddddddddddddddddddddd",
      light: light("dddddddddddddddddddddddd", "Dee", 2000),
    });
    expect(liveState(instance).titles).toHaveLength(26);
    expect(liveState(instance).titles.at(-1)).toBe("row760");

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 10),
    });
    expect(liveState(instance).titles).toHaveLength(27);
    expect(liveState(instance).titles.at(-1)).toBe("Cyd");
    expect(liveState(instance).count).toBe(27);
    expect(liveState(instance).lastPage).toBe(1);
  });

  test("places rows once the limit drops to 0 from a later page", async () => {
    const { instance } = await arrange();
    await instance.do.setPageOfStoreTestItemByTitle(2);
    await instance.do.setLimitOfStoreTestItemByTitle(0);
    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 200),
    });
    expect(liveState(instance).titles).toEqual(["Ada", "Cyd", "Ben"]);
  });

  test("a `limit: 0` list the server capped below its count leaves a row past its tail to a refetch", async () => {
    const { instance, signal } = await arrange();
    signal.calls.storeTestItemInsightByTitle = mock(async () => new StoreTestInsight({ count: 600 }));
    await instance.do.refreshStoreTestItemByTitle({ invalidate: true, limit: 0 });
    const before = liveState(instance).staleAt;

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 50),
    });
    expect(liveState(instance).titles).toEqual(["Ada", "Ben"]);
    expect(liveState(instance).count).toBe(601);
    expect(liveState(instance).staleAt).toBeGreaterThanOrEqual(before);

    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "dddddddddddddddddddddddd",
      light: light("dddddddddddddddddddddddd", "Dee", 200),
    });
    expect(liveState(instance).titles).toEqual(["Ada", "Dee", "Ben"]);
  });

  test("the same enter twice does not count the row twice", async () => {
    const { instance } = await arrange();
    const event = {
      op: "enter" as const,
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 200),
    };
    await instance.do.applyLiveStoreTestItemByTitle(event);
    await instance.do.applyLiveStoreTestItemByTitle(event);
    expect(liveState(instance).titles).toEqual(["Ada", "Cyd", "Ben"]);
    expect(liveState(instance).count).toBe(3);
  });

  test("an enter on a sort the slice did not allowlist counts and refetches instead of guessing", async () => {
    const { instance } = await arrange();
    await instance.do.setSortOfStoreTestItemByTitle("titleAsc");
    const before = liveState(instance).staleAt;
    await instance.do.applyLiveStoreTestItemByTitle({
      op: "enter",
      id: "cccccccccccccccccccccccc",
      light: light("cccccccccccccccccccccccc", "Cyd", 200),
    });
    expect(liveState(instance).ids).not.toContain("cccccccccccccccccccccccc");
    expect(liveState(instance).count).toBe(3);
    expect(liveState(instance).staleAt).toBeGreaterThanOrEqual(before);
  });

  test("a local create on a live slice places the row and is not counted twice", async () => {
    const { instance, signal } = await arrange();
    const created = "cccccccccccccccccccccccc";
    signal.calls.createStoreTestItem = mock(
      async (data: Record<string, unknown>) =>
        new StoreTestFull({ id: created, ...data, createdAt: new Date(200) } as never),
    );
    await instance.do.newStoreTestItem({ title: "Cyd", count: 0, tags: [] });
    await instance.do.createStoreTestItemInForm({ sliceName: "storeTestItemByTitle" });
    expect(liveState(instance).titles).toEqual(["Ada", "Cyd", "Ben"]);
    expect(liveState(instance).count).toBe(3);

    await instance.do.applyLiveStoreTestItemByTitle({ op: "enter", id: created, light: light(created, "Cyd", 200) });
    expect(liveState(instance).count).toBe(3);
    expect(liveState(instance).ids.filter((id) => id === created)).toHaveLength(1);
  });

  test("watching a live slice opens its generated room and closes it on release", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    expect(signal.rooms).toHaveLength(1);
    expect(signal.rooms[0].args).toEqual(["Ada"]);
    expect(signal.rooms[0].open).toBe(true);

    signal.rooms[0].handleEvent({ op: "leave", id: "aaaaaaaaaaaaaaaaaaaaaaaa" });
    expect(liveState(instance).ids).toEqual(["bbbbbbbbbbbbbbbbbbbbbbbb"]);

    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    expect(signal.rooms).toHaveLength(1);

    await instance.do.watchLiveStoreTestItemByTitle(["Ben"]);
    expect(signal.rooms[0].open).toBe(false);
    expect(signal.rooms).toHaveLength(2);
    expect(signal.rooms[1].args).toEqual(["Ben"]);

    await instance.do.watchLiveStoreTestItemByTitle(null);
    await instance.do.watchLiveStoreTestItemByTitle(null);
    await instance.do.watchLiveStoreTestItemByTitle(null);
    expect(signal.rooms[1].open).toBe(false);
  });

  test("a room stays open until the last of its watchers releases it", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    await instance.do.watchLiveStoreTestItemByTitle(null);
    expect(signal.rooms).toHaveLength(1);
    expect(signal.rooms[0].open).toBe(true);

    await instance.do.watchLiveStoreTestItemByTitle(null);
    expect(signal.rooms[0].open).toBe(false);
  });

  test("a release and a watch of the same query within one tick keep the room", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    const release = instance.do.watchLiveStoreTestItemByTitle(null);
    const watch = instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    await Promise.all([release, watch]);
    expect(signal.rooms).toHaveLength(1);
    expect(signal.rooms[0].open).toBe(true);
  });

  test("a room reopened over rows it stopped covering reads the list again", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    await laterMoment();
    await instance.do.watchLiveStoreTestItemByTitle(null);

    signal.calls.storeTestItemListByTitle.mockClear();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    expect(liveState(instance).staleAt).toBeGreaterThan(0);
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenCalledTimes(1);
  });

  test("a room reopened over rows loaded since it closed, or for other arguments, leaves the list fresh", async () => {
    const { instance } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    await instance.do.watchLiveStoreTestItemByTitle(null);
    await laterMoment();
    await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    expect(liveState(instance).staleAt).toBe(0);

    await instance.do.watchLiveStoreTestItemByTitle(null);
    await laterMoment();
    await instance.do.watchLiveStoreTestItemByTitle(["Ben"]);
    expect(liveState(instance).staleAt).toBe(0);
  });

  const arrangeRead = async () => {
    const { instance, signal } = await arrange();
    let reads = 0;
    const ask = signal.calls.storeTestItemListByTitle;
    signal.calls.storeTestItemListByTitle = mock(async (...args: unknown[]) => {
      reads += 1;
      const cursor = `read-${reads}`;
      return LiveReads.note(await ask(...args), cursor);
    });
    const load = () => instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    await load();
    const watch = (args: unknown[] | null) => instance.do.watchLiveStoreTestItemByTitle(args);
    const subscribed = (idx: number, current?: boolean) => signal.rooms[idx].reads?.subscribed(current);
    return {
      instance,
      signal,
      load,
      watch,
      subscribed,
      cursorsOf: (idx: number) => signal.rooms[idx].reads?.cursors(),
    };
  };

  test("a room is asked about the rows on screen when it opens, and not again once the server answered", async () => {
    for (const current of [true, false, undefined]) {
      const { signal, watch, subscribed, cursorsOf } = await arrangeRead();
      await watch(["Ada"]);
      expect(cursorsOf(0)).toEqual(["read-1"]);
      subscribed(0, current);
      expect(cursorsOf(0)).toBeUndefined();
      await watch(["Ada"]);
      expect(signal.rooms).toHaveLength(1);
    }
  });

  test("rows read before the room was live are asked about again, and those read since are not", async () => {
    const { signal, load, watch, subscribed, cursorsOf } = await arrangeRead();
    await watch(["Ada"]);
    expect(cursorsOf(0)).toEqual(["read-1"]);
    const held = Promise.withResolvers<void>();
    const ask = signal.calls.storeTestItemListByTitle;
    signal.calls.storeTestItemListByTitle = mock(async (...args: unknown[]) => {
      const rows = await ask(...args);
      await held.promise;
      return rows;
    });
    const loading = load();
    subscribed(0, false);
    held.resolve();
    await loading;
    expect(signal.rooms.map(({ open }) => open)).toEqual([false, true]);
    expect(cursorsOf(1)).toEqual(["read-2"]);

    subscribed(1, false);
    await load();
    expect(signal.rooms).toHaveLength(2);
    expect(cursorsOf(1)).toBeUndefined();
  });

  test("rows read before the room was live need no second question once the server vouched for older ones", async () => {
    const { signal, load, watch, subscribed, cursorsOf } = await arrangeRead();
    await watch(["Ada"]);
    cursorsOf(0);
    const loading = load();
    subscribed(0, true);
    await loading;
    expect(signal.rooms).toHaveLength(1);
    expect(cursorsOf(0)).toBeUndefined();
  });

  test("rows loaded while a server that knows no cursors had not answered are asked about once, then left alone", async () => {
    const { signal, load, watch, subscribed, cursorsOf } = await arrangeRead();
    await watch(["Ada"]);
    cursorsOf(0);
    await load();
    subscribed(0);
    expect(signal.rooms).toHaveLength(2);
    expect(cursorsOf(1)).toEqual(["read-2"]);
    subscribed(1);
    expect(signal.rooms).toHaveLength(2);
  });

  test("a list a page seeds over an open room is asked about, and the same list shown again is not", async () => {
    const { instance, signal, watch, subscribed, cursorsOf } = await arrangeRead();
    await watch(["Ada"]);
    cursorsOf(0);
    subscribed(0, true);
    const seeded = LiveReads.note(new DataList([]), "page-read");
    instance.set({ storeTestItemInitListByTitle: seeded, storeTestItemListByTitle: seeded });
    await watch(["Ada"]);
    expect(signal.rooms.map(({ open }) => open)).toEqual([false, true]);
    expect(cursorsOf(1)).toEqual(["page-read"]);
    subscribed(1, true);
    await watch(["Ada"]);
    expect(signal.rooms).toHaveLength(2);
  });

  test("a filled pauseOn argument opens no room, and clearing it opens one", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemBySearch(["Ada", "lovelace"]);
    expect(signal.rooms).toHaveLength(0);

    await instance.do.watchLiveStoreTestItemBySearch(["Ada", null]);
    expect(signal.rooms).toHaveLength(1);
    // Trimmed and re-expanded like the list query; the fetch handler sends the hole as null so room ids match.
    expect(signal.rooms[0].args).toEqual(["Ada", undefined]);

    await instance.do.watchLiveStoreTestItemBySearch(["Ada", "lovelace"]);
    expect(signal.rooms[0].open).toBe(false);
    expect(signal.rooms).toHaveLength(1);
  });

  test("a room the server refused shows why, marks the list stale, and is subscribed again only by the next watch", async () => {
    setupEnv();
    Translator.seed("en", { base: { error: { liveRoomLimit: { t: "Live updates stopped" } } } });
    Translator.setActiveLocale("en");
    const signal = makeSignal();
    class LiveStore extends store(signal, () => ({})) {}
    class LiveRefusalMessageStore extends store("liveRefusalMessage" as const, () => ({
      messages: [] as { content: string; type: string; key: string; duration: number }[],
    })) {
      showMessage(message: { content: string; type: string; key: string; duration: number }) {
        this.set({ messages: [...this.get().messages, message] });
      }
    }
    StoreRegistry.register(LiveStore);
    StoreRegistry.register(LiveRefusalMessageStore);
    const instance = new StoreInstance(makeRoot(`liveRefusalRoot${Math.random()}`, LiveStore, LiveRefusalMessageStore));
    await instance.do.initStoreTestItemByTitle("Ada");
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);

    signal.rooms[0].onRefused?.({ error: "base.error.liveRoomLimit", statusCode: 429, data: { limit: 256 } });
    expect((instance.get() as { messages: unknown[] }).messages).toEqual([
      { type: "error", key: "watchLiveStoreTestItemByTitle", duration: 5, content: "Live updates stopped" },
    ]);
    expect(liveState(instance).staleAt).toBeGreaterThan(0);
    expect(signal.rooms).toHaveLength(1);

    await instance.do.watchLiveStoreTestItemByTitle(null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signal.rooms).toHaveLength(1);
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    expect(signal.rooms).toHaveLength(2);
    expect(signal.rooms[1].open).toBe(true);
  });

  test("a room that the newer server no longer has leaves a notice that was closed closed, at each later watch", async () => {
    const { instance, signal } = await arrange();
    const asks: string[] = [];
    Object.assign(globalThis, {
      document: {},
      __AKAN_BUILT_AT__: 1,
      __AKAN_ASK_RELOAD__: (_reload: unknown, _isUnsure: boolean, words: string) => !!asks.push(words),
    });
    try {
      for (const turn of [0, 1, 2]) {
        await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
        const refusal = { error: "Not Found", statusCode: 404, code: "routeNotFound", builtAt: 2 };
        signal.rooms[turn].onRefused?.(
          notedOldPage(restoreRemoteError(refusal, 404), refusal, `${getEnv().serverHttpUri}/ws`),
        );
        await instance.do.watchLiveStoreTestItemByTitle(null);
      }
      expect(asks).toEqual(["base.newVersion"]);
    } finally {
      for (const name of ["document", "__AKAN_BUILT_AT__", "__AKAN_ASK_RELOAD__"])
        Reflect.deleteProperty(globalThis, name);
    }
  });

  test("a room that comes back after a drop reloads the list", async () => {
    const { instance, signal } = await arrange();
    await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
    signal.calls.storeTestItemListByTitle.mockClear();
    signal.rooms[0].onResync?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(signal.calls.storeTestItemListByTitle).toHaveBeenCalled();
  });

  test("the reload after a drop is retried, and one that still fails leaves the list stale for the next mount to read", async () => {
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    try {
      const { instance, signal } = await arrange();
      await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
      signal.calls.storeTestItemListByTitle = mock(async () => {
        throw new Error("the server is still starting");
      });
      await new Promise((resolve) => setTimeout(resolve, 2));
      signal.rooms[0].onResync?.();
      await new Promise((resolve) => setTimeout(resolve, 5));
      const [asked] = signal.calls.storeTestItemListByTitle.mock.calls as unknown[][];
      expect(asked?.at(-1)).toMatchObject({ untilAnswered: true });
      expect(warn).toHaveBeenCalledTimes(1);
      const initAt = (instance.get().storeTestItemInitAtByTitle as Date).getTime();
      expect(liveState(instance).staleAt).toBeGreaterThan(initAt);
      expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  test("a reload given up on a server too slow is made once more as the tab is shown again, while its room is open", async () => {
    const warn = spyOn(Logger, "warn").mockImplementation(() => undefined);
    const tick = () => new Promise((resolve) => setTimeout(resolve, 2));
    const page = { window: new EventTarget(), document: new EventTarget() };
    const comesBack = async () => {
      page.window.dispatchEvent(new Event("online"));
      await tick();
    };
    try {
      const { instance, signal } = await arrange();
      Object.assign(globalThis, page);
      const list = signal.calls.storeTestItemListByTitle;
      const resync = async (error: string) => {
        list.mockClear();
        list.mockImplementationOnce(async () => {
          throw Object.assign(new Error(error), { error });
        });
        await tick();
        signal.rooms.at(-1)?.onResync?.();
        await tick();
      };
      await instance.do.watchLiveStoreTestItemByTitle(["Ada"]);
      await resync("base.error.gatewayTimeout");
      expect(list).toHaveBeenCalledTimes(1);
      await comesBack();
      await comesBack();
      expect(list).toHaveBeenCalledTimes(2);

      await resync("storeTestItem.error.notMember");
      await comesBack();
      expect(list).toHaveBeenCalledTimes(1);

      await resync("base.error.gatewayTimeout");
      await instance.do.refreshStoreTestItemByTitle({ invalidate: true });
      await comesBack();
      expect(list).toHaveBeenCalledTimes(2);

      await resync("base.error.gatewayTimeout");
      await instance.do.watchLiveStoreTestItemByTitle(null);
      await comesBack();
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      for (const name of Object.keys(page)) Reflect.deleteProperty(globalThis, name);
      warn.mockRestore();
    }
  });

  test("an event that lands during a refetch is not applied, and the refetch reads the rows once more", async () => {
    const { instance, signal } = await arrange();
    const ada = light("aaaaaaaaaaaaaaaaaaaaaaaa", "Ada", 300);
    const cyd = light("cccccccccccccccccccccccc", "Cyd", 400);
    const releases: (() => void)[] = [];
    signal.calls.storeTestItemListByTitle = mock(
      async () =>
        await new Promise<unknown[]>((resolve) => {
          const rows = releases.length ? [cyd, ada] : [ada];
          releases.push(() => resolve(rows));
        }),
    );
    const refetch = instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    await laterMoment(() => releases[0]);
    await instance.do.applyLiveStoreTestItemByTitle({ op: "enter", id: cyd.id, light: cyd });
    expect(liveState(instance).ids).not.toContain(cyd.id);

    releases[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(releases).toHaveLength(2);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(true);
    releases[1]?.();
    await refetch;

    const after = liveState(instance);
    expect(after.titles).toEqual(["Cyd", "Ada"]);
    expect((instance.get().storeTestItemInitAtByTitle as Date).getTime()).toBeGreaterThanOrEqual(after.staleAt);
    expect(instance.get().storeTestItemListLoadingByTitle).toBe(false);
  });

  test("a load reads its rows at most twice, however many events land meanwhile", async () => {
    const { instance, signal } = await arrange();
    const releases: (() => void)[] = [];
    signal.calls.storeTestItemListByTitle = mock(
      async () =>
        await new Promise<unknown[]>((resolve) => {
          releases.push(() => resolve([light("aaaaaaaaaaaaaaaaaaaaaaaa", "Ada", 300)]));
        }),
    );
    const refetch = instance.do.refreshStoreTestItemByTitle({ invalidate: true });
    for (const round of [0, 1]) {
      await laterMoment(() => releases[round]);
      await instance.do.applyLiveStoreTestItemByTitle({ op: "invalidate", id: "cccccccccccccccccccccccc" });
      releases[round]?.();
    }
    await refetch;
    expect(releases).toHaveLength(2);
    expect(liveState(instance).staleAt).toBeGreaterThan((instance.get().storeTestItemInitAtByTitle as Date).getTime());
  });

  test("an invalidate stamps the list stale and touches nothing else", async () => {
    const { instance } = await arrange();
    const before = liveState(instance);
    await instance.do.applyLiveStoreTestItemByTitle({ op: "invalidate", id: "cccccccccccccccccccccccc" });
    const after = liveState(instance);
    expect(after.ids).toEqual(before.ids);
    expect(after.count).toBe(before.count);
    expect(after.staleAt).toBeGreaterThanOrEqual(before.staleAt);
  });
});

describe("a store reached through several roots", () => {
  const parts = (root: RootStoreCls) =>
    (root as unknown as { [key: symbol]: (StoreCls | RootStoreCls)[] })[Symbol.for("akanjs.store.parts")];
  const libsOf = () => {
    class BaseStore extends store("reachBase" as const, () => ({ baseCount: 1 })) {
      greet() {
        return "base";
      }
    }
    class OverStore extends store("reachOver" as const, () => ({ overCount: 2 })) {
      greet() {
        return "over";
      }
    }
    class SideStore extends store("reachSide" as const, () => ({ sideCount: 3 })) {}
    class AppStore extends store("reachApp" as const, () => ({ appCount: 4 })) {}
    for (const leaf of [BaseStore, OverStore, SideStore, AppStore]) StoreRegistry.register(leaf);
    const base = makeRoot("reachBaseRoot", BaseStore);
    const over = makeRoot("reachOverRoot", base, OverStore);
    const side = makeRoot("reachSideRoot", base, SideStore);
    return { BaseStore, OverStore, SideStore, AppStore, base, over, side };
  };

  test("is merged once, where it appears last, so the root is the one merging every root whole gave", () => {
    setupEnv();
    const { BaseStore, OverStore, SideStore, AppStore, base, over, side } = libsOf();
    const app = makeRoot("reachAppRoot", base, over, side, AppStore);

    expect(parts(app)).toEqual([OverStore, BaseStore, SideStore, AppStore]);
    expect(app[STATE_META]).toEqual({ baseCount: 1, overCount: 2, sideCount: 3, appCount: 4 });
    expect(Object.keys(app[STATE_INIT_META]).sort((a, b) => a.localeCompare(b))).toEqual([
      "appCount",
      "baseCount",
      "overCount",
      "sideCount",
    ]);
    //? `side` brings the base store again after `over`, so the base's own `greet` is the one left standing: what
    //? merging the three roots one after another always did.
    expect(app[ACTION_META].greet).toBe(BaseStore.prototype.greet);
    expect(Object.getOwnPropertyNames(app.prototype)).toEqual(["constructor"]);
    expect(makeRoot("reachOrderRoot", base, side, over)[ACTION_META].greet).toBe(OverStore.prototype.greet);
  });

  test("is added to the instance once: a root that brings it again leaves its state, accessors and slices as they stand", () => {
    setupEnv();
    const signal = makeSignal();
    class ItemStore extends store(signal, () => ({ customReady: true })) {}
    class PlainStore extends store("reachPlain" as const, () => ({ plainCount: 1 })) {}
    StoreRegistry.register(ItemStore);
    StoreRegistry.register(PlainStore);
    const lib = makeRoot("reachLibRoot", ItemStore);
    const instance = new StoreInstance(lib);
    instance.set({ customReady: false });
    const before = {
      use: instance.use.customReady,
      init: instance.do.initStoreTestItemByTitle,
      slice: instance.slice.storeTestItemByTitle,
    };

    instance.addStore(makeRoot("reachAppOverLib", lib, PlainStore));

    expect(instance.get()).toMatchObject({ customReady: false, plainCount: 1 });
    expect(instance.use.customReady).toBe(before.use);
    expect(instance.do.initStoreTestItemByTitle).toBe(before.init);
    expect(instance.slice.storeTestItemByTitle).toBe(before.slice);
    expect(instance.use.plainCount).toBeInstanceOf(Function);
  });

  test("has a slice rebuilt when a later root overrides an action the slice hands on", async () => {
    setupEnv();
    const signal = makeSignal();
    const seen: string[] = [];
    class ItemStore extends store(signal, () => ({})) {}
    StoreRegistry.register(ItemStore);
    class OverItemStore extends store(signal, () => ({}), ItemStore) {
      async initStoreTestItemByTitle(title: string) {
        seen.push(title);
      }
    }
    StoreRegistry.register(OverItemStore);
    const instance = new StoreInstance(makeRoot("reachSliceLib", ItemStore));
    const before = instance.slice.storeTestItemByTitle;

    instance.addStore(makeRoot("reachSliceApp", OverItemStore));
    const rebuilt = instance.slice.storeTestItemByTitle as {
      do: { initStoreTestItem: (title: string) => Promise<void> };
    };
    await rebuilt.do.initStoreTestItem("Ada");

    expect(instance.slice.storeTestItemByTitle).not.toBe(before);
    expect(seen).toEqual(["Ada"]);
    expect(instance.slice.storeTestItemBySearch).toBeDefined();
  });
});
