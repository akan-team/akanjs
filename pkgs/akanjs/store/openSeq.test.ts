import { describe, expect, test } from "bun:test";
import { broughtIn, markBroughtIn, markEmptiedIn, markOpenedIn, openSeqIn, seedOpen } from "./openSeq";

type OpenSeqModule = typeof import("./openSeq");

describe("open counters", () => {
  test("a seed through a second copy of the module, as a route bundle inlines it, is seen by the store's copy", async () => {
    const routeCopy = (await import(`${import.meta.dir}/openSeq.ts?routeCopy`)) as OpenSeqModule;
    expect(routeCopy.seedOpen).not.toBe(seedOpen);
    let state = {};
    const store = {
      get: () => state,
      set: (seed: object) => {
        state = { ...state, ...seed };
      },
    };

    routeCopy.seedOpen(store, "item", "form", { itemModal: "edit" });
    expect(openSeqIn(store, "item")).toMatchObject({ open: 1, form: 1 });
    expect(state).toEqual({ itemModal: "edit" });

    markOpenedIn(store, "item", { form: false });
    expect(routeCopy.openSeqIn(store, "item")).toMatchObject({ open: 2, form: 1 });
    expect(openSeqIn(store, "other")).toEqual({ open: 0, form: 0 });
  });

  test("a form that its page brought stays the page's as it is emptied, until somebody opens another", () => {
    const store = { get: () => ({}) };
    markOpenedIn(store, "item", { form: true });
    expect(broughtIn(store, "item")).toBeUndefined();
    markBroughtIn(store, "item");
    markEmptiedIn(store, "item", {});
    expect(broughtIn(store, "item")).toMatchObject({ isLeft: false });
    markOpenedIn(store, "item", { form: true });
    expect(broughtIn(store, "item")).toBeUndefined();
  });
});
