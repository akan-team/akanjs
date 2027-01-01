import { describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import { waitFor } from "../testHelpers.fixture";
import {
  drawnOn,
  failRead,
  holdRead,
  jwtOf,
  lab,
  lineReturns,
  listOf,
  open,
  reads,
  refused,
  rowsOf,
  setUpKeptUnits,
  tooSlow,
} from "./keptUnits.fixture";

setUpKeptUnits();

describe("the rows of a page that was left, once another person is signed in", () => {
  const moves: [string, () => void, isReadInFront?: boolean][] = [
    ["they signed out", () => lab.client.resetAuth()],
    ["somebody else signed in", () => lab.client.setAuth({ jwt: jwtOf("joon") }), true],
    [
      "another tab moved to somebody else",
      () => {
        lab.session.jwt = jwtOf("joon");
        window.dispatchEvent(new CustomEvent("akan:auth", { detail: { fromTab: true } }));
      },
      true,
    ],
  ];
  const kinds = moves.flatMap(([name, move, isReadInFront = false]) =>
    (["prev", "hidden"] as const).map((under) => [name, under, move, isReadInFront] as const),
  );

  test.each(kinds)(
    "%s: a page at %s draws none of them again, and reads its own",
    async (_, under, move, isReadInFront) => {
      const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
      const { show, on } = await open([["a", "current", a]]);
      await show([
        ["a", under, a],
        ["b", "current", b],
      ]);
      lab.drawn = [];
      await act(async () => move());
      if (under === "prev") expect(on("a")).toEqual(["reading"]);
      lab.db.p1 = rowsOf("Theirs");
      const land = holdRead();
      await show([["a", "current", a]]);
      expect(on("a")).toEqual(["reading"]);
      expect(drawnOn("a")).toEqual([]);
      await land();
      expect(on("a")).toEqual(["Theirs"]);
      expect(reads()).toEqual(isReadInFront ? ["p2", "p1"] : ["p1"]);
    },
  );

  test.each(moves)("%s while its own read is on the way: they go at once, and it is read again", async (_, move) => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    const lands = [holdRead(), holdRead()];
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    await act(async () => move());
    expect(on("a")).toEqual(["reading"]);
    lab.db.p1 = rowsOf("Theirs");
    for (const land of lands) await land();
    expect(on("a")).toEqual(["Theirs"]);
  });

  test.each(moves)("%s: a page drawn anew behind another does not bring them either", async (_, move) => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["b", "current", b]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => move());
    expect(on("a")).toEqual(["reading"]);
    holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["reading"]);
    expect(lab.slice.get().keptItemList).toHaveLength(0);
  });

  test.each(moves)("%s before a page drawn out of sight was ever shown: it reads its own as it is", async (_, move) => {
    const a = listOf("a", "p1");
    const { show, on } = await open([
      ["a", "hidden", a],
      ["c", "current", null],
    ]);
    await act(async () => move());
    const land = holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["reading"]);
    expect(drawnOn("a")).toEqual([]);
    await land();
    expect(on("a")).toEqual(["One", "Shared"]);
  });

  test.each(moves)("%s on a page over it that has no list: they are gone as it is back", async (_, move) => {
    const a = listOf("a", "p1");
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "prev", a],
      ["c", "current", null],
    ]);
    lab.drawn = [];
    await act(async () => move());
    expect(on("a")).toEqual(["reading"]);
    const land = holdRead();
    await show([["a", "current", a]]);
    expect([on("a"), drawnOn("a")]).toEqual([["reading"], []]);
    await land();
    expect(on("a")).toEqual(["One", "Shared"]);
    expect(reads()).toEqual(["p1"]);
  });

  test("a read that is refused then says so and can be tried again, in place of an empty list", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on, press } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.resetAuth());
    failRead(refused());
    await show([["a", "current", a]]);
    await waitFor(() => !on("a").includes("reading"));
    expect(on("a")[0]).toContain("base.loadFailed");
    await press("a", "base.retry");
    expect(on("a")).toEqual(["One", "Shared"]);
  });

  test("a page that is asking as they sign out does not say so at once, for it is mostly on its way out", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on, press } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    const land = holdRead();
    await show([["a", "current", a]]);
    failRead(refused());
    await act(async () => lab.client.resetAuth());
    await land();
    await act(async () => await Bun.sleep(50));
    expect(on("a")).toEqual(["reading"]);
    await waitFor(() => !on("a").includes("reading"));
    expect(on("a")[0]).toContain("base.loadFailed");
    lab.db.p1 = rowsOf("Everybody's");
    await press("a", "base.retry");
    expect(on("a")).toEqual(["Everybody's"]);
  });

  test("a list refused just after they signed out is read again on the way back from a page over it", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.resetAuth());
    failRead(refused());
    await show([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["c", "current", null],
    ]);
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
  });

  test("one that is read again as the line returns opens its room with the rows, not at the end of the quiet", async () => {
    lab.makeLiveStore();
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
    failRead(tooSlow());
    await show([["a", "current", a]]);
    const land = holdRead();
    await lineReturns();
    lab.rooms = [];
    await act(async () => await Bun.sleep(1_600));
    expect([on("a"), lab.rooms.length]).toEqual([["reading"], 0]);
    await land();
    expect([on("a"), lab.rooms.length]).toEqual([["One", "Shared"], 1]);
  });

  test("nor does one that was on its way in as they signed out", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.resetAuth());
    failRead(refused());
    await show([["a", "current", a]]);
    await act(async () => await Bun.sleep(50));
    expect(on("a")).toEqual(["reading"]);
    await waitFor(() => !on("a").includes("reading"));
    expect(on("a")[0]).toContain("base.loadFailed");
  });

  test.each([
    ["a renewed token", { iat: 5, exp: 9, self: { id: "1", nickname: "Mina" } }],
    ["another nickname", { self: { id: "1", nickname: "Minah" } }],
  ])("%s of the same person changes nothing", async (_, claims) => {
    lab.session.jwt = jwtOf("mina", { self: { id: "1", nickname: "Mina" } });
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "prev", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.setAuth({ jwt: jwtOf("mina", claims) }));
    expect(on("a")).toEqual(["One", "Shared"]);
    holdRead();
    await show([["a", "current", a]]);
    expect(on("a")).toEqual(["One", "Shared"]);
    await act(async () => lab.client.setAuth({ jwt: jwtOf("mina", { ...claims, iat: 7 }) }));
    expect(on("a")).toEqual(["One", "Shared"]);
  });

  test("a read the line fails is made again as the line returns", async () => {
    const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
    const { show, on } = await open([["a", "current", a]]);
    await show([
      ["a", "hidden", a],
      ["b", "current", b],
    ]);
    await act(async () => lab.client.resetAuth());
    failRead(tooSlow());
    await show([["a", "current", a]]);
    await waitFor(() => !on("a").includes("reading"));
    await lineReturns();
    await waitFor(() => on("a").includes("One"));
    expect(on("a")).toEqual(["One", "Shared"]);
  });
});

describe("the page in front, read again just as another person is signed in", () => {
  test.each<[string, () => void, string[], number]>([
    ["somebody else signed in", () => lab.client.setAuth({ jwt: jwtOf("joon") }), ["Theirs"], 1],
    ["they signed out", () => lab.client.resetAuth(), ["Theirs"], 0],
    [
      "the same person has another nickname",
      () => lab.client.setAuth({ jwt: jwtOf("mina", { nickname: "M" }) }),
      ["One", "Shared"],
      0,
    ],
  ])("%s: it shows the rows it came with, or stays as the visitor left it", async (_, move, shown, count) => {
    const { show, on } = await open([["a", "current", listOf("a", "p1")]]);
    const land = holdRead();
    await act(async () => move());
    lab.db.p1 = rowsOf("Theirs");
    //* No two pages of a server are read within one millisecond.
    const movedAt = Date.now();
    await waitFor(() => Date.now() > movedAt);
    await show([["a", "current", listOf("a", "p1")]]);
    expect(on("a")).toEqual(shown);
    lab.db.p1 = rowsOf("Late");
    await land();
    expect([on("a"), reads().length]).toEqual([shown, count]);
  });
});

test("a list beside the stack is read again too, once another person is signed in", async () => {
  const around = (stack: ReactNode) => (
    <>
      <div id="beside">{listOf("beside", "p1")}</div>
      {stack}
    </>
  );
  const { on } = await open([["c", "current", null]], around);
  lab.db.p1 = rowsOf("Theirs");
  await act(async () => lab.client.setAuth({ jwt: jwtOf("joon") }));
  expect([on("beside"), reads()]).toEqual([["Theirs"], ["p1"]]);
});
