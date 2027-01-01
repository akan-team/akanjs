import { describe, expect, test } from "bun:test";
import {
  broughtIn,
  endAheadIn,
  forgetLeftIn,
  isAheadIn,
  isBroughtAs,
  isBroughtElsewhere,
  markBroughtIn,
  markEmptiedIn,
  markOpenedIn,
  openSeqIn,
  seedOpen,
} from "./openSeq";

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
    markBroughtIn(store, "item", { from: store, by: store, modal: "edit" });
    markEmptiedIn(store, "item", {});
    expect(broughtIn(store, "item")).toMatchObject({ from: store, by: store, modal: "edit" });
    markOpenedIn(store, "item", { form: true });
    expect(broughtIn(store, "item")).toBeUndefined();
  });

  test("a form left by its page is no longer the page's once it is saved or reset", () => {
    const store = { get: () => ({}) };
    markBroughtIn(store, "item", { from: store, by: store, modal: "edit", page: "form" });
    expect(isBroughtAs(broughtIn(store, "item"), "edit")).toBe(true);
    expect(isBroughtAs(broughtIn(store, "item"), "more")).toBe(false);
    expect([
      isBroughtElsewhere(broughtIn(store, "item"), "list"),
      isBroughtElsewhere(broughtIn(store, "item"), "form"),
    ]).toEqual([true, false]);
    forgetLeftIn(store, "item");
    expect(broughtIn(store, "item")).toBeDefined();
    markBroughtIn(store, "item", { from: store, by: store, modal: "edit", page: "form", isLeft: true });
    expect(isBroughtAs(broughtIn(store, "item"), "edit")).toBe(false);
    forgetLeftIn(store, "item");
    expect(broughtIn(store, "item")).toBeUndefined();
  });

  test("what a page opens on its way in is told from what the one in front does", () => {
    const store = { get: () => ({}), set: () => undefined };
    const bring = (isAhead: boolean) => {
      markOpenedIn(store, "item", { form: true });
      markBroughtIn(store, "item", { from: store, by: store, modal: "edit", isAhead });
    };
    seedOpen(store, "item", "view", {}, { isAhead: true });
    expect(isAheadIn(store, "item")).toBe(true);
    markOpenedIn(store, "item", { form: false });
    expect(isAheadIn(store, "item")).toBe(false);
    bring(true);
    expect(isAheadIn(store, "item")).toBe(true);
    endAheadIn(store, "item");
    expect(isAheadIn(store, "item")).toBe(false);
    bring(true);
    markOpenedIn(store, "item", { form: false });
    expect(isAheadIn(store, "item")).toBe(false);
  });
});
