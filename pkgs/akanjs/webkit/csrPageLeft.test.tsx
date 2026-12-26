import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import { VisitorMove } from "../client/visitorMove";
import { type CsrFrame, csrFrameOf } from "./csrFrame.fixture";

let { client, drawnWithin, mountFrame } = {} as CsrFrame;
beforeAll(
  csrFrameOf((frame) => {
    ({ client, drawnWithin, mountFrame } = frame);
  }),
);
beforeEach(() => void window.dispatchEvent(new Event("pointerdown")));

const go = (move: () => unknown) => act(async () => void move());
const press = (move: () => unknown) => go(() => VisitorMove.make(() => void move()));

const Desk = () => {
  const [presses, setPresses] = useState(0);
  return (
    <main>
      <button onClick={() => setPresses((count) => count + 1)} type="button">{`desk ${presses}`}</button>
      <input />
    </main>
  );
};

describe("the page being left while the next one is read", () => {
  const opened = async () => {
    const frame = mountFrame("/en/desk", [
      { segment: "desk", draw: () => <Desk /> },
      { segment: "late", drawsAfterMs: 1000 },
      { segment: "other" },
    ]);
    await drawnWithin(100);
    const scroller = { scrollTop: 0 } as HTMLDivElement;
    if (frame.seen.latest) frame.seen.latest.pageContentRef.current = scroller;
    return { frame, scroller };
  };

  test("takes a press and a word typed", async () => {
    const { frame } = await opened();
    await press(() => client.router.push("/late"));
    await drawnWithin(300);
    const page = frame.container.querySelector<HTMLElement>('[data-page-type="current"]');
    expect(page?.inert).toBe(false);
    await act(async () => page?.querySelector("button")?.click());
    expect(frame.text()).toBe("desk 1");
    await drawnWithin(1000);
    expect(frame.text()).toBe("late");
  });

  test("is found again where the visitor scrolled it to meanwhile", async () => {
    const { frame, scroller } = await opened();
    scroller.scrollTop = 40;
    await press(() => client.router.push("/late"));
    await drawnWithin(300);
    scroller.scrollTop = 700;
    await drawnWithin(1000);
    expect(frame.text()).toBe("late");
    scroller.scrollTop = 5;
    await press(() => client.router.back());
    await drawnWithin(1000);
    expect([frame.text(), scroller.scrollTop]).toEqual(["desk 0", 700]);
  });

  test("gives its place to the page pressed second", async () => {
    const { frame } = await opened();
    await press(() => client.router.push("/late"));
    await drawnWithin(300);
    await press(() => client.router.push("/other"));
    await drawnWithin(1500);
    expect([frame.text(), frame.stack()]).toEqual(["other", ["/en/desk", "/en/other"]]);
  });

  test("stays when the visitor goes back on the move", async () => {
    const { frame } = await opened();
    await press(() => client.router.push("/late"));
    await drawnWithin(300);
    await press(() => client.router.back());
    await drawnWithin(1500);
    expect([frame.text(), frame.stack()]).toEqual(["desk 0", ["/en/desk"]]);
  });
});
