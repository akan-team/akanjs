import "../test/registerDom";
import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { PageConfig } from "akanjs/client";
import { act, useState } from "react";
import { PendingNavigation } from "../client/pendingNavigation";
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

describe("how long the page before it stays", () => {
  const lateAfter = async (drawsAfterMs: number, previousPageStays?: PageConfig["previousPageStays"]) => {
    const frame = mountFrame("/en/desk", [
      { segment: "desk", draw: () => <Desk /> },
      {
        segment: "late",
        drawsAfterMs,
        config: { transition: "none", previousPageStays },
        loading: () => <p>loading</p>,
      },
      { segment: "other" },
    ]);
    await drawnWithin(100);
    await press(() => client.router.push("/late"));
    return frame;
  };

  test("is two seconds, after which the page shows with its loading view", async () => {
    const frame = await lateAfter(3000);
    await drawnWithin(1900);
    expect(frame.text()).toBe("desk 0");
    await drawnWithin(300);
    expect(frame.text()).toBe("loading");
    await drawnWithin(1200);
    expect(frame.text()).toBe("late");
  });

  test("is the time the page gives", async () => {
    const frame = await lateAfter(3000, 500);
    await drawnWithin(400);
    expect(frame.text()).toBe("desk 0");
    await drawnWithin(200);
    expect(frame.text()).toBe("loading");
    await drawnWithin(3000);
  });

  test("is none at all with 0: the page shows at once, with its loading view", async () => {
    const frame = await lateAfter(1500, 0);
    await drawnWithin(200);
    expect(frame.text()).toBe("loading");
    await drawnWithin(1500);
    expect(frame.text()).toBe("late");
  });

  test("has no end with `untilDrawn`, and the move shows as one on its way all along", async () => {
    const frame = await lateAfter(6000, "untilDrawn");
    await drawnWithin(5500);
    expect([frame.text(), PendingNavigation.get()]).toEqual(["desk 0", "http://localhost/en/late"]);
    await drawnWithin(1000);
    expect([frame.text(), PendingNavigation.get()]).toEqual(["late", null]);
  });

  test("ends with `untilDrawn` at a second press, whose page takes the first one's place", async () => {
    const frame = await lateAfter(6000, "untilDrawn");
    await drawnWithin(3000);
    await press(() => client.router.push("/other"));
    await drawnWithin(4000);
    expect([frame.text(), frame.stack()]).toEqual(["other", ["/en/desk", "/en/other"]]);
  });

  test("ends with `untilDrawn` as the page fails: its error is shown", async () => {
    const frame = mountFrame("/en/desk", [
      { segment: "desk", draw: () => <Desk /> },
      {
        segment: "late",
        config: { transition: "none", previousPageStays: "untilDrawn" },
        draw: async () => {
          await new Promise((resolve) => setTimeout(resolve, 2500));
          throw new Error("the page broke");
        },
      },
    ]);
    await drawnWithin(100);
    await press(() => client.router.push("/late"));
    await drawnWithin(2400);
    expect(frame.text()).toBe("desk 0");
    await drawnWithin(500);
    expect(frame.isErrorShown()).toBe(true);
  });
});
