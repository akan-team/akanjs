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
  if (key === null) localStorage.clear();
  else if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
  window.dispatchEvent(Object.assign(new Event("storage"), { key, newValue: value, storageArea: localStorage }));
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
    viewMode: persist(String, { default: "board" }),
    note: session(String, { default: "" }),
  })) {}
  StoreRegistry.register(LayoutStore);
  const tab = new StoreInstance(StoreRegistry.merge("layoutRoot", LayoutStore));
  return { set: tab.set, viewMode: () => tab.get().viewMode, note: () => tab.get().note };
};
const keptKeys = () =>
  Array.from({ length: localStorage.length }, (_, idx) => localStorage.key(idx) ?? "").filter((key) =>
    key.endsWith(".layout.viewMode"),
  );
const keepAsBefore = (tabs: Record<string, string>) => {
  for (const [mark, viewMode] of Object.entries(tabs))
    localStorage.setItem(`storepersistence.testing.${mark}.layout.viewMode`, JSON.stringify(viewMode));
};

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
    expect(keptKeys()).toHaveLength(1);
  });

  test("a tab open across the update keeps its own value, and the keys of the tabs before it go", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "list", k3u9x0q2ab1: "table" });
    localStorage.setItem("storepersistence.testing.cu1j8mvum2v.layout.other", '"kept"');
    localStorage.setItem("storepersistence.main.cu1j8mvum2v.layout.viewMode", '"kept"');
    const tab = openTab("6wf58g1e6hs");
    await until(() => tab.viewMode() === "list");
    expect(keptKeys().sort()).toEqual([
      "storepersistence.main.cu1j8mvum2v.layout.viewMode",
      "storepersistence.testing.persist.layout.viewMode",
    ]);
    expect(localStorage.getItem("storepersistence.testing.cu1j8mvum2v.layout.other")).toBe('"kept"');
    expect(openTab().viewMode()).toBe("list");
  });

  test("a new tab takes the value every tab before it kept, none where they differ, and never over one set since", async () => {
    keepAsBefore({ cu1j8mvum2v: "table", "6wf58g1e6hs": "table" });
    const agreed = openTab();
    await until(() => agreed.viewMode() === "table");

    keepAsBefore({ cu1j8mvum2v: "list" });
    const since = openTab();
    await until(() => keptKeys().length === 1);
    expect(since.viewMode()).toBe("table");

    localStorage.clear();
    keepAsBefore({ cu1j8mvum2v: "list", "6wf58g1e6hs": "table" });
    const differing = openTab();
    await until(() => keptKeys().length === 0);
    expect(differing.viewMode()).toBe("board");
  });
});
