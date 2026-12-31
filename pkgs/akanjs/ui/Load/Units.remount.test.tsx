import { describe, expect, test } from "bun:test";
import { act } from "react";
import { counts, holdRead, idOf, lab, listOf, open, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();

const openRooms = () => lab.rooms.filter((room) => room.isOpen).map(({ project }) => project);

describe("a list on a page that stays mounted from one address to the next (`remount: false`)", () => {
  test("shows the rows of the next address at once, and no row of the one before with them", async () => {
    const { show, on } = await open([["room", "current", listOf("a", "p1")]]);
    expect(on("room")).toEqual(["One", "Shared"]);
    await show([["room", "current", listOf("b", "p2")]]);
    expect(on("room")).toEqual(["Two", "Shared"]);
    expect(lab.drawn).not.toContain("b:One");
    expect(lab.slice.get().queryArgsOfKeptItem).toEqual(["p2"]);
    expect(counts()).toEqual({ lists: [], insights: 0 });
  });

  test("starts on the first page of the next address, and on that of the one gone back to", async () => {
    const { show, on, pagesOn, press } = await open([["room", "current", listOf("a", "p1", { limit: 1 })]]);
    await press("room", "2");
    expect([on("room"), pagesOn("room")]).toEqual([["Shared"], ["1", "[2]"]]);
    await show([["room", "current", listOf("b", "p2", { limit: 1 })]]);
    expect([on("room"), pagesOn("room")]).toEqual([["Two"], ["[1]", "2"]]);
    await show([["room", "current", listOf("a", "p1", { limit: 1 })]]);
    expect([on("room"), pagesOn("room")]).toEqual([["One"], ["[1]", "2"]]);
  });

  test("a page asked for at the address before lands nowhere", async () => {
    const { show, on, press } = await open([["room", "current", listOf("a", "p1", { limit: 1 })]]);
    const land = holdRead();
    await press("room", "2");
    await show([["room", "current", listOf("b", "p2", { limit: 1 })]]);
    await land();
    expect(on("room")).toEqual(["Two"]);
  });

  test("moves its live room along", async () => {
    lab.makeLiveStore();
    const { show, on } = await open([["room", "current", listOf("a", "p1")]]);
    expect(openRooms()).toEqual(["p1"]);
    await show([["room", "current", listOf("b", "p2")]]);
    expect(openRooms()).toEqual(["p2"]);
    const row = { id: idOf("Two"), title: "Told" };
    await act(async () => lab.rooms.at(-1)?.tell({ op: "update", id: row.id, light: row }));
    expect(on("room")).toEqual(["Told", "Shared"]);
  });

  test("keeps the rows of the address it was left at, with another list of the slice in front meanwhile", async () => {
    const { show, on } = await open([["room", "current", listOf("a", "p1")]]);
    const room = listOf("b", "p2");
    await show([["room", "current", room]]);
    await show([
      ["room", "prev", room],
      ["other", "current", listOf("c", "p3")],
    ]);
    expect([on("room"), on("other")]).toEqual([["Two", "Shared"], ["Three"]]);
    await show([["room", "current", room]]);
    expect(on("room")).toEqual(["Two", "Shared"]);
    expect(lab.slice.get().queryArgsOfKeptItem).toEqual(["p2"]);
  });
});
