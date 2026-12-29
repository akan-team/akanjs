import "../test/registerDom";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Int, STATE_DERIVED_META } from "akanjs/base";
import { until } from "../test/until";
import { store } from "./store";
import { setTestEnv } from "./store.fixture";
import { StoreInstance } from "./storeInstance";
import { StoreRegistry } from "./storeRegistry";

setTestEnv("storepersistence");

class PreferenceStore extends store("preference" as const, ({ persist, session }) => ({
  sizes: persist([Int], { default: () => [1, 1] }),
  seen: persist(Int, { default: 0 }),
  draft: session(Int, { default: 0 }),
})) {
  resize(at: number, size: number) {
    this.set({ sizes: this.get().sizes.map((kept, idx) => (idx === at ? size : kept)) });
  }
}
StoreRegistry.register(PreferenceStore);
const { persistSession } = PreferenceStore[STATE_DERIVED_META];
const storageKeyOf = (key: string) => persistSession[key]?.storageKey ?? "";
const instance = new StoreInstance(StoreRegistry.merge("preferenceRoot", PreferenceStore));

//* What a browser does in this tab once another one wrote: the value is stored, then told.
const writeInAnotherTab = async (key: string | null, value: string | null, isFollowed = () => true) => {
  const oldValue = key === null ? null : localStorage.getItem(key);
  if (key === null) localStorage.clear();
  else if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  window.dispatchEvent(
    Object.assign(new Event("storage"), { key, oldValue, newValue: value, storageArea: localStorage }),
  );
  await until(isFollowed, 5_000, 1);
  await Bun.sleep(5);
};
const isSized = (sizes: number[]) => () => Bun.deepEquals(instance.get().sizes, sizes);

afterAll(() => localStorage.clear());

describe("persisted state in two tabs", () => {
  test("a change made here keeps what another tab saved", async () => {
    await writeInAnotherTab(storageKeyOf("sizes"), "[5,1]", isSized([5, 1]));
    expect(instance.get().sizes).toEqual([5, 1]);

    await instance.do.resize(1, 9);
    expect(localStorage.getItem(storageKeyOf("sizes"))).toBe("[5,9]");
  });

  test("a followed value is not written back, a state set in answer to it is, and a cleared one is the default", async () => {
    const leave = instance.subscribe(() => {
      if (instance.get().seen === 0) instance.set({ seen: 1 });
    });
    //? Spaced as this store never writes it, so a write back would show.
    await writeInAnotherTab(storageKeyOf("sizes"), "[7, 7]", isSized([7, 7]));
    leave();

    expect(instance.get().sizes).toEqual([7, 7]);
    expect(localStorage.getItem(storageKeyOf("sizes"))).toBe("[7, 7]");
    expect(localStorage.getItem(storageKeyOf("seen"))).toBe("1");
    await writeInAnotherTab(null, null, isSized([1, 1]));
    expect([instance.get().sizes, instance.get().seen]).toEqual([[1, 1], 0]);
  });

  test("a value another version saved is left alone, and so is session state", async () => {
    const kept = instance.get();
    await writeInAnotherTab(storageKeyOf("sizes"), "{not json");
    await writeInAnotherTab(storageKeyOf("draft"), "4");
    expect(instance.get()).toBe(kept);
  });
});

//* A tab is a page of its own: its stores are declared again, over its own sessionStorage and the one localStorage.
const openTab = (mark?: string) => {
  sessionStorage.clear();
  if (mark) sessionStorage.setItem("akanjs.sessionKey", mark);
  class LayoutStore extends store("layout" as const, ({ persist, session }) => ({
    viewMode: persist(String, { default: "board", nullable: true }),
    note: session(String, { default: "" }),
  })) {}
  StoreRegistry.register(LayoutStore);
  const tab = new StoreInstance(StoreRegistry.merge("layoutRoot", LayoutStore));
  return { set: tab.set, viewMode: () => tab.get().viewMode, note: () => tab.get().note };
};
const keyOf = (mark: string) => `storepersistence.testing.${mark}.layout.viewMode`;
const sharedKey = keyOf("persist");
const keptMarks = () =>
  Array.from({ length: localStorage.length }, (_, idx) => localStorage.key(idx) ?? "")
    .filter((key) => key.startsWith("storepersistence.testing.") && key.endsWith(".layout.viewMode"))
    .map((key) => key.split(".")[2])
    .sort();
//* What a page of 4.0.0 wrote for its tab. It heard of no other tab, and read its own key alone.
const keepAsBefore = (tabs: Record<string, string | null>) => {
  for (const [mark, viewMode] of Object.entries(tabs)) localStorage.setItem(keyOf(mark), JSON.stringify(viewMode));
};
const carried = () => until(() => localStorage.getItem(sharedKey) !== null, 10_000, 5);

describe("persisted state from one tab to the next", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("a value kept in one tab is there in another and at the next visit, under one key, and a session value is not", () => {
    const first = openTab();
    first.set({ viewMode: "table", note: "mine" });
    const second = openTab();
    expect([second.viewMode(), second.note()]).toEqual(["table", ""]);
    second.set({ viewMode: "list" });
    expect(openTab().viewMode()).toBe("list");
    expect(keptMarks()).toEqual(["persist"]);
  });

  test("a tab open across the update shares its own value, and leaves every other key where it is", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "list" });
    const others = [
      "storepersistence.testing.6wf58g1e6hs.layout.other",
      keyOf("6wf58g1e6hs").replace("testing", "main"),
    ];
    for (const key of others) localStorage.setItem(key, '"kept"');
    expect(openTab("6wf58g1e6hs").viewMode()).toBe("list");
    await carried();
    expect(keptMarks()).toEqual(["cu1j8mvum2v", "persist"]);
    for (const key of others) expect(localStorage.getItem(key)).toBe('"kept"');
    expect(openTab().viewMode()).toBe("list");
  });

  test("a new tab takes the value every tab before it kept, none where they differ, and never over one set since", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "table" });
    const agreed = openTab();
    await until(() => agreed.viewMode() === "table");

    keepAsBefore({ cu1j8mvum2v: "list" });
    expect(openTab().viewMode()).toBe("table");

    localStorage.removeItem(sharedKey);
    const differing = openTab();
    await Bun.sleep(5);
    expect([differing.viewMode(), keptMarks()]).toEqual(["board", ["6wf58g1e6hs", "cu1j8mvum2v"]]);
  });

  test("a tab still open on the older page finds its value, whatever a newer tab showed or set before its reload", async () => {
    for (const closed of ["table", "list"]) {
      for (const setSince of [null, "grid"]) {
        localStorage.clear();
        keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": closed });
        const newer = openTab();
        await Bun.sleep(5);
        if (setSince) newer.set({ viewMode: setSince });
        const reloaded = openTab("cu1j8mvum2v");
        await Bun.sleep(5);
        expect([closed, setSince, reloaded.viewMode()]).toEqual([closed, setSince, "table"]);
        expect(openTab().viewMode()).toBe(setSince ?? "table");
        expect(openTab("cu1j8mvum2v").viewMode()).toBe("table");
      }
    }
  });

  test("tabs that kept different values each go on with theirs, and with one value once it is set in any of them", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": null });
    openTab("cu1j8mvum2v");
    await carried();
    const other = openTab("6wf58g1e6hs");
    await Bun.sleep(5);
    expect([other.viewMode(), localStorage.getItem(sharedKey)]).toEqual([null, '"table"']);
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await Bun.sleep(5);
    expect(other.viewMode()).toBeNull();

    await writeInAnotherTab(sharedKey, '"grid"');
    expect([other.viewMode(), openTab("6wf58g1e6hs").viewMode()]).toEqual(["grid", "grid"]);
    expect(keptMarks()).toEqual(["persist"]);
  });

  test("a tab that is loading as another shares the first value keeps its own", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "list" });
    const loading = openTab("6wf58g1e6hs");
    await writeInAnotherTab(sharedKey, '"table"');
    expect([loading.viewMode(), openTab("6wf58g1e6hs").viewMode()]).toEqual(["list", "list"]);
  });

  test("where storage takes no new key, a tab goes on under its own as before", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "table" });
    const { localStorage: storage } = window;
    const setItem = (key: string, value: string) => {
      if (storage.getItem(key) === null) throw new DOMException("full", "QuotaExceededError");
      storage.setItem(key, value);
    };
    const full = new Proxy(storage, {
      get: (target, key) => {
        if (key === "setItem") return setItem;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    Object.defineProperty(window, "localStorage", { value: full, configurable: true });
    try {
      const tab = openTab("cu1j8mvum2v");
      await Bun.sleep(5);
      expect([tab.viewMode(), keptMarks()]).toEqual(["table", ["6wf58g1e6hs", "cu1j8mvum2v"]]);
      tab.set({ viewMode: "grid" });
      expect(openTab("cu1j8mvum2v").viewMode()).toBe("grid");
    } finally {
      Object.defineProperty(window, "localStorage", { value: storage, configurable: true });
    }
  });
});
