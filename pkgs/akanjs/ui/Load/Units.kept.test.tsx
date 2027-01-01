import { describe, expect, test } from "bun:test";
import { act, type ReactNode, startTransition, StrictMode, Suspense, use, useState } from "react";
import { waitFor } from "../testHelpers.fixture";
import {
  counts,
  drawnOn,
  failRead,
  forgetCalls,
  holdRead,
  idOf,
  jwtOf,
  lab,
  listOf,
  open,
  PageOf,
  reads,
  refused,
  rowsOf,
  setUpKeptUnits,
  tooSlow,
} from "./keptUnits.fixture";

setUpKeptUnits();

describe("a page left behind, while another list of the slice is in front", () => {
  test.each(["prev", "hidden"] as const)("one drawn anew at %s leaves the list in front as it is", async (under) => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    await show([
      ["a", under, a],
      ["b", "current", b],
    ]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect(on("b")).toEqual(["Two", "Shared"]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(lab.slice.get().queryArgsOfKeptItem).toEqual(["p2"]);
    expect(reads()).toEqual([]);
  });

  test("the page in front never draws its empty state or the other's rows for it", async () => {
    lab.db.p1 = [];
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    for (const under of ["prev", "hidden", "prev"] as const) {
      await show([
        ["a", under, a],
        ["b", "current", b],
      ]);
      expect(on("b")).toEqual(["Two", "Shared"]);
    }
    expect(on("a")).toEqual(["nothing yet"]);
  });

  test("a page drawn anew behind another shows its own rows once it is back, and reads them once", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(drawnOn("a")).toEqual([]);
    await land();
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(counts()).toEqual({ lists: ["p1"], insights: 1 });
  });

  test("one whose rows the page in front chose for itself meanwhile has a list like any other after it", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => await lab.slice.do.setQueryArgsOfKeptItem("p1"));
    await act(async () => await lab.slice.do.setQueryArgsOfKeptItem("p3"));
    expect([on("a"), on("b")]).toEqual([["One", "Shared"], ["Three"]]);
    await show([["a", "current", a]]);
    await waitFor(() => on("a").includes("One"));
    await act(async () => await lab.slice.do.setQueryArgsOfKeptItem("p2"));
    expect(on("a")).toEqual(["Two", "Shared"]);
  });
});

describe("the way back to a page that was kept", () => {
  const pushed = async (a: ReactNode, b: ReactNode, under: "prev" | "hidden" = "hidden") => {
    const stack = await open([["a", "current", a]]);
    await stack.show([
      ["a", "current", a],
      ["b", "pending", b],
    ]);
    const atPending = stack.on("a");
    await stack.show([
      ["a", under, a],
      ["b", "current", b],
    ]);
    return { ...stack, atPending };
  };

  test.each(["prev", "hidden"] as const)("from %s it draws no row of the other page in any frame", async (under) => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on, atPending } = await pushed(a, b, under);
    expect(atPending).toEqual(["One", "Shared"]);
    lab.db.p1 = rowsOf("One", "Shared", "Late");
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(drawnOn("a")).not.toContain("a:Two");
    await land();
    expect(on("a")).toEqual(["One", "Shared", "Late"]);
  });

  test("its page numbers, its count and its empty state are its own, before and after its read", async () => {
    lab.db.p1 = rowsOf("A1", "A2", "A3", "A4", "A5");
    lab.db.p2 = [];
    const [a, b] = [listOf("a", "p1", { limit: 2, page: 2 }), listOf("b", "p2")];
    const { show, on, pagesOn } = await pushed(a, b, "prev");
    expect([on("a"), pagesOn("a")]).toEqual([
      ["A3", "A4"],
      ["1", "[2]", "3"],
    ]);
    const land = holdRead();
    await show([["a", "current", a]]);
    expect([on("a"), pagesOn("a")]).toEqual([
      ["A3", "A4"],
      ["1", "[2]", "3"],
    ]);
    await land();
    expect([on("a"), pagesOn("a")]).toEqual([
      ["A3", "A4"],
      ["1", "[2]", "3"],
    ]);
  });

  test("a page number pressed while it is behind moves nobody's list, and one pressed as it is back moves its own", async () => {
    lab.db.p1 = rowsOf("A1", "A2", "A3", "A4", "A5");
    lab.db.p2 = rowsOf("B1", "B2", "B3", "B4", "B5");
    const [a, b] = [listOf("a", "p1", { limit: 2 }), listOf("b", "p2", { limit: 2 })];
    const { show, on, press, pagesOn } = await pushed(a, b, "prev");
    await press("a", "3");
    expect(reads()).toEqual([]);
    expect(on("b")).toEqual(["B1", "B2"]);

    const land = holdRead();
    await show([["a", "current", a]]);
    await press("a", "3");
    await land();
    expect([on("a"), pagesOn("a")]).toEqual([["A5"], ["1", "2", "[3]"]]);
    expect(new Set(reads())).toEqual(new Set(["p1"]));
  });

  test("a list that loaded more comes back with all of it, and asks nothing for the other page's", async () => {
    lab.db.p1 = rowsOf("A1", "A2", "A3", "A4", "A5");
    lab.db.p2 = rowsOf("B1", "B2", "B3", "B4", "B5");
    const [a, b] = [listOf("a", "p1", { limit: 2 }), listOf("b", "p2", { limit: 2 })];
    const stack = await open([["a", "current", a]]);
    await act(async () => await lab.slice.do.loadMoreOfKeptItem());
    await stack.show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    forgetCalls();
    const land = holdRead();
    await stack.show([["a", "current", a]]);
    await act(async () => await lab.slice.do.loadMoreOfKeptItem());
    expect(stack.on("a")).toEqual(["A1", "A2", "A3", "A4"]);
    await land();
    expect(stack.on("a")).toEqual(["A1", "A2", "A3", "A4"]);
    expect(counts()).toEqual({ lists: ["p1"], insights: 1 });
    await act(async () => await lab.slice.do.loadMoreOfKeptItem());
    expect(stack.on("a")).toEqual(["A1", "A2", "A3", "A4", "A5"]);
  });

  test("on a phone the end of a list behind loads nothing, and that of the one in front loads its own", async () => {
    const [userAgent, Observer] = [navigator.userAgent, globalThis.IntersectionObserver];
    const watched = new Map<Element, () => void>();
    class Watch {
      readonly #tell: IntersectionObserverCallback;
      constructor(tell: IntersectionObserverCallback) {
        this.#tell = tell;
      }
      observe(end: Element) {
        const entry = { isIntersecting: true, target: end } as unknown as IntersectionObserverEntry;
        watched.set(end, () => this.#tell([entry], this as unknown as IntersectionObserver));
      }
      unobserve() {}
      disconnect() {}
    }
    Object.defineProperty(navigator, "userAgent", { value: "iPhone", configurable: true });
    globalThis.IntersectionObserver = Watch as unknown as typeof IntersectionObserver;
    try {
      lab.db.p1 = rowsOf("A1", "A2", "A3", "A4", "A5");
      lab.db.p2 = rowsOf("B1", "B2", "B3", "B4", "B5");
      const [a, b] = [listOf("a", "p1", { limit: 2 }), listOf("b", "p2", { limit: 2 })];
      const { show, on, at } = await pushed(a, b, "prev");
      const reachEnd = (page: string) =>
        act(async () => {
          for (const [end, tell] of watched) if (at(page)?.contains(end)) tell();
        });
      await reachEnd("a");
      expect([on("b"), reads()]).toEqual([["B1", "B2"], []]);

      const land = holdRead();
      await show([["a", "current", a]]);
      await reachEnd("a");
      expect(reads()).toEqual(["p1"]);
      await land();
      await reachEnd("a");
      expect(on("a").slice(0, 4)).toEqual(["A1", "A2", "A3", "A4"]);
      expect(new Set(reads())).toEqual(new Set(["p1"]));
    } finally {
      Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
      globalThis.IntersectionObserver = Observer;
    }
  });

  test("a row the page in front removed or saved is right in the first frame, the count with it", async () => {
    lab.db.p1 = rowsOf("One", "Shared", "More");
    const [a, b] = [listOf("a", "p1", { limit: 2 }), listOf("b", "p2")];
    const { show, on, pagesOn } = await pushed(a, b);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("One")));
    await act(async () => await lab.slice.do.updateKeptItem(idOf("Shared"), { title: "Saved" }));
    holdRead();
    await show([["a", "current", a]]);
    expect([on("a"), pagesOn("a")]).toEqual([["Saved"], []]);
    expect(drawnOn("a")).toEqual(["a:Saved"]);
  });

  test("a last page whose only row the page in front removed gives way to the page before it", async () => {
    lab.db.p1 = rowsOf("One", "Shared", "More");
    const [a, b] = [listOf("a", "p1", { limit: 2 }), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await act(async () => await lab.slice.do.setPageOfKeptItem(2));
    expect(on("a")).toEqual(["More"]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("More")));
    forgetCalls();
    await show([["a", "current", a]]);
    await waitFor(() => on("a").length === 2);
    expect([on("a"), lab.slice.get().pageOfKeptItem]).toEqual([["One", "Shared"], 1]);
    expect(reads()).toEqual(["p1"]);
  });

  test.each(["prev", "hidden"] as const)(
    "a last page whose only row was removed on a page without a list of its own, over it at %s, does so too",
    async (under) => {
      lab.db.p1 = rowsOf("One", "Shared", "More");
      const a = listOf("a", "p1", { limit: 2 });
      const { show, on } = await open([["a", "current", a]]);
      await act(async () => await lab.slice.do.setPageOfKeptItem(2));
      await show([
        ["a", under, a],
        ["detail", "current", <p key="detail">More</p>],
      ]);
      forgetCalls();
      await act(async () => await lab.slice.do.removeKeptItem(idOf("More")));
      await waitFor(() => lab.slice.get().pageOfKeptItem === 1);
      await show([["a", "current", a]]);
      expect([on("a"), lab.slice.get().pageOfKeptItem]).toEqual([["One", "Shared"], 1]);
      expect(reads()).toEqual(["p1"]);
    },
  );

  test("a row removed while a page drawn anew waited behind is not drawn as it comes to the front", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("Shared")));
    holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One"]);
    expect(drawnOn("a")).not.toContain("a:Shared");
  });

  test("the same list in front leaves its rows, which are the newer ones, and nothing is read", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p1")];
    const { show, on } = await pushed(a, b);
    lab.db.p1 = rowsOf("One", "New");
    await act(async () => await lab.slice.do.refreshKeptItem());
    forgetCalls();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "New"]);
    expect(reads()).toEqual([]);
  });

  test("a filter set in the browser on the page in front is gone with that page", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await pushed(a, b);
    await act(async () => await lab.slice.do.setQueryArgsOfKeptItem("p3"));
    expect(on("b")).toEqual(["Three"]);
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    await land();
    expect([on("a"), lab.slice.get().queryArgsOfKeptItem]).toEqual([["One", "Shared"], ["p1"]]);
  });

  test("a page whose own read fails keeps its rows, and a filter chosen then builds on its own", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await pushed(a, b);
    failRead(tooSlow());
    await show([["a", "current", a]]);
    await waitFor(() => lab.slice.get().keptItemListLoading === false);
    expect(on("a")).toEqual(["One", "Shared"]);
    const before: unknown[] = [];
    await act(
      async () =>
        await lab.slice.do.setQueryArgsOfKeptItem((...args: unknown[]) => {
          before.push(...args);
          return ["p3"];
        }),
    );
    expect([before, on("a")]).toEqual([["p1"], ["Three"]]);
  });

  test("three pages deep, each has its own rows on the way back", async () => {
    const [a, b, c] = [listOf("a", "p1"), listOf("b", "p2"), listOf("c", "p3")];
    const { show, on } = await pushed(a, b);
    await show([
      ["a", "hidden", a],
      ["b", "hidden", b],
      ["c", "current", c],
    ]);
    const [landB, landA] = [holdRead(), holdRead()];
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect([on("a"), on("b")]).toEqual([
      ["One", "Shared"],
      ["Two", "Shared"],
    ]);
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    await landB();
    expect(on("a")).toEqual(["One", "Shared"]);
    await landA();
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(drawnOn("a").filter((row) => !["a:One", "a:Shared"].includes(row))).toEqual([]);
    expect(reads()).toEqual(["p2", "p1"]);
  });

  test("back and forward and back before any read lands ends on the right list", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await pushed(a, b);
    const lands = [holdRead(), holdRead()];
    await show([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    expect(on("b")).toEqual(["Two", "Shared"]);
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    for (const land of lands) await land();
    await waitFor(() => lab.slice.get().keptItemListLoading === false);
    expect([on("a"), lab.slice.get().queryArgsOfKeptItem]).toEqual([["One", "Shared"], ["p1"]]);
  });

  test("two lists of the slice on the page draw no row of the other page, whichever of them reads", async () => {
    const page = (
      <>
        <div>{listOf("a", "p1")}</div>
        <div>{listOf("a", "p1")}</div>
      </>
    );
    const b = listOf("b", "p2");
    const { show, on } = await pushed(page, b);
    const land = holdRead();
    await show([["a", "current", page]]);
    expect(on("a")).toEqual(["One", "Shared", "One", "Shared"]);
    expect(drawnOn("a")).not.toContain("a:Two");
    await land();
    expect(on("a")).toEqual(["One", "Shared", "One", "Shared"]);
    expect(reads()).toEqual(["p1"]);
  });

  test("two lists of other arguments on the page draw no row of the other page either", async () => {
    const page = (
      <>
        <div>{listOf("a", "p1")}</div>
        <div>{listOf("a", "p3")}</div>
      </>
    );
    const b = listOf("b", "p2");
    const { show, on } = await pushed(page, b, "prev");
    expect(on("a")).toEqual(["Three", "Three"]);
    const land = holdRead();
    await show([["a", "current", page]]);
    expect(drawnOn("a")).not.toContain("a:Two");
    await land();
    expect(on("a")).toEqual(["Three", "Three"]);
  });

  test("a page on its way in with two lists of the slice leaves the page in front its own", async () => {
    const a = listOf("a", "p1");
    const b = (
      <>
        <div>{listOf("b", "p2")}</div>
        <div>{listOf("b", "p3")}</div>
      </>
    );
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "current", a],
      ["b", "pending", b],
    ]);
    expect(on("a")).toEqual(["One", "Shared"]);
  });

  test("a push that is given up leaves the page in front its list, read once more", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "current", a],
      ["b", "pending", b],
    ]);
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(drawnOn("a")).not.toContain("a:Two");
    await land();
    expect([on("a"), lab.slice.get().queryArgsOfKeptItem]).toEqual([["One", "Shared"], ["p1"]]);
    expect(reads()).toEqual(["p1"]);
  });

  test("a page left again before its rows could be read asks for them on the next way back", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await pushed(a, b);
    failRead(refused());
    await show([["a", "current", a]]);
    await waitFor(() => lab.slice.get().keptItemListLoading === false);
    await show([
      ["a", "hidden", a],
      ["c", "current", null],
    ]);
    lab.db.p1 = rowsOf("New");
    forgetCalls();
    await show([["a", "current", a]]);
    await waitFor(() => on("a").includes("New"));
    expect(reads()).toEqual(["p1"]);
  });

  test("a draw that React repeats or throws away leaves no row of the other page behind", async () => {
    const never = new Promise<void>(() => undefined);
    let suspend: (isSuspended: boolean) => void = () => undefined;
    const Gate = () => {
      const [isSuspended, setIsSuspended] = useState(false);
      suspend = setIsSuspended;
      if (isSuspended) use(never);
      return null;
    };
    const a = (
      <Suspense>
        {listOf("a", "p1")}
        <Gate />
      </Suspense>
    );
    const b = listOf("b", "p2");
    const { show, on } = await open([["a", "current", a]], (stack) => <StrictMode>{stack}</StrictMode>);
    await act(async () => startTransition(() => suspend(true)));
    await show([
      ["a", "current", a],
      ["b", "pending", b],
    ]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => suspend(false));
    expect([on("a"), on("b")]).toEqual([
      ["One", "Shared"],
      ["Two", "Shared"],
    ]);
    holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(drawnOn("a")).not.toContain("a:Two");
  });

  test("a list beside the pages, in a layout that stays, follows the slice as before", async () => {
    const [side, a] = [listOf("side", "p1"), listOf("a", "p1")];
    const layoutOf = (stack: ReactNode) => (
      <>
        <PageOf pageKey="side" activity="current">
          {side}
        </PageOf>
        {stack}
      </>
    );
    const { show, on } = await open([], layoutOf);
    await show([["a", "current", a]]);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("One")));
    expect([on("side"), on("a")]).toEqual([["Shared"], ["Shared"]]);
    await act(async () => await lab.slice.do.setQueryArgsOfKeptItem("p3"));
    expect([on("side"), on("a")]).toEqual([["Three"], ["Three"]]);
  });
});

describe("the rows ticked on a page that is left", () => {
  const ticked = () => [...(lab.slice.get().keptItemSelection as { title: string }[])].map(({ title }) => title);
  const tick = (titles: string[]) =>
    act(async () => {
      const rows = [...(lab.slice.get().keptItemList as { title: string }[])];
      await lab.slice.do.selectKeptItem(rows.filter(({ title }) => titles.includes(title)));
    });

  test("are none of the page in front, and are ticked again on the way back, but for one removed there", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show } = await open([["a", "current", a]]);
    await tick(["One", "Shared"]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect(ticked()).toEqual([]);
    await tick(["Two"]);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("Shared")));
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(ticked()).toEqual(["One"]);
    await land();
    expect(ticked()).toEqual(["One"]);
  });

  test("stay as they are where the page in front shows the same list", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p1")];
    const { show } = await open([["a", "current", a]]);
    await tick(["One", "Shared"]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect(ticked()).toEqual(["One", "Shared"]);
    await tick(["One"]);
    const chosen = ticked();
    await show([["a", "current", a]]);
    expect(ticked()).toEqual(chosen);
  });

  test("are gone with the rows put back for somebody who signs out before they are read", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show } = await open([["a", "current", a]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    holdRead();
    await show([["a", "current", a]]);
    await tick(["One"]);
    expect(ticked()).toEqual(["One"]);
    await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
    expect(ticked()).toEqual([]);
  });

  test("are gone on the way back once somebody else is signed in", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show } = await open([["a", "current", a]]);
    await tick(["One"]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
    await show([["a", "current", a]]);
    expect(ticked()).toEqual([]);
  });
});

describe("what a page that was left asks the server", () => {
  test("a push and the way back read the list and its count once, and a page that stays reads nothing", async () => {
    const [a, b] = [listOf("a", "p1", { staleTime: 60_000 }), listOf("b", "p2", { staleTime: 60_000 })];
    const { show } = await open([["a", "current", a]]);
    await show([["a", "current", a]]);
    expect(counts()).toEqual({ lists: [], insights: 0 });
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect(counts()).toEqual({ lists: [], insights: 0 });
    await show([["a", "current", a]]);
    await waitFor(() => lab.slice.get().keptItemListLoading === false);
    expect(counts()).toEqual({ lists: ["p1"], insights: 1 });
  });

  test("a list that is always read again is read once on the way back, not twice", async () => {
    const [a, b] = [listOf("a", "p1", { staleTime: 0 }), listOf("b", "p2")];
    const { show } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => await lab.slice.do.removeKeptItem(idOf("Shared")));
    forgetCalls();
    await show([["a", "current", a]]);
    await waitFor(() => lab.slice.get().keptItemListLoading === false);
    expect(counts()).toEqual({ lists: ["p1"], insights: 1 });
  });

  test("a page over one with no list of the slice, and back, reads nothing", async () => {
    const a = listOf("a", "p1");
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["c", "current", null],
    ]);
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(counts()).toEqual({ lists: [], insights: 0 });
  });

  test("a page behind does not read the list in front for its own `staleTime`", async () => {
    const [a, b] = [listOf("a", "p1", { staleTime: 0 }), listOf("b", "p2")];
    const { show } = await open([["b", "current", b]]);
    await act(async () => await Bun.sleep(2));
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    expect(reads()).toEqual([]);
  });
});

describe("a live list, with a page behind it", () => {
  const openRooms = () => lab.rooms.filter((room) => room.isOpen).map(({ project }) => project);
  const tell = (id: string, title: string) =>
    act(async () => lab.rooms[0]?.tell({ op: "update", id, light: { id, title } }));

  test("goes on being told while the page behind is drawn, hidden and shown again", async () => {
    lab.makeLiveStore();
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    for (const under of ["prev", "hidden", "prev"] as const) {
      await show([
        ["a", under, a],
        ["b", "current", b],
      ]);
      expect(openRooms()).toEqual(["p2"]);
    }
    expect(lab.rooms).toHaveLength(1);
    await tell(idOf("Two"), "Told");
    expect([on("a"), on("b")]).toEqual([
      ["One", "Shared"],
      ["Told", "Shared"],
    ]);
  });

  test("moves its room to the page that is back once, as its rows land", async () => {
    lab.makeLiveStore();
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    lab.rooms = [];
    const land = holdRead();
    await show([["a", "current", a]]);
    await land();
    expect([openRooms(), lab.rooms.length]).toEqual([["p1"], 1]);
    expect(counts()).toEqual({ lists: ["p1"], insights: 1 });
    await tell(idOf("One"), "Told");
    expect(on("a")).toEqual(["Told", "Shared"]);
  });
});
