import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { listOf, setUpKeptUnits } from "./keptUnits.fixture";

setUpKeptUnits();

test("on the web, a list in a layout holds on to nothing of the pages that went by", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const side = listOf("side", "p1");
  const show = (turn: number) =>
    act(async () => {
      const page = turn ? <div key={turn}>{listOf("page", turn % 2 ? "p2" : "p3")}</div> : null;
      root.render(
        <>
          {side}
          {page}
        </>,
      );
    });
  await show(0);
  const ofTheLayout = globalThis.__AKAN_SLICE_CLAIMS__?.holders.get("keptItem");
  for (let turn = 1; turn <= 50; turn += 1) await show(turn);
  let held = 0;
  for (let at = ofTheLayout?.next; at; at = at.next) held += 1;
  await act(async () => root.unmount());
  expect(held).toBeLessThan(3);
});
