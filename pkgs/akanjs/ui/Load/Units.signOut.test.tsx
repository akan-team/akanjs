import { expect, test } from "bun:test";
import { act } from "react";
import { failRead, lab, listOf, open, refused, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();

test("a move that never ends keeps the words of a refused list back for five seconds at most", async () => {
  const [a, b] = [listOf("a", "p1"), listOf("b", "p2")];
  const { show, on } = await open([["a", "current", a]]);
  await show([
    ["a", "hidden", a],
    ["b", "current", b],
  ]);
  //? No root layout is there to start the router, which holds this move for good, and so any test after it.
  lab.client.router.push("/elsewhere");
  await act(async () => lab.client.resetAuth());
  failRead(refused());
  await show([["a", "current", a]]);
  await act(async () => await Bun.sleep(1_500));
  expect(on("a")).toEqual(["reading"]);
  await act(async () => await Bun.sleep(4_000));
  expect(on("a")[0]).toContain("base.loadFailed");
}, 15_000);
