"use client";
import "../test/registerDom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { DrawnBoxes } from "./drawnBoxes.fixture";
import { InfiniteScroll } from "./InfiniteScroll";

//* A process of its own, as `InfiniteScroll.failure.fixture.tsx` is: a failed load stays an uncaught error.
Object.assign(process.env, { AKAN_PUBLIC_I18N_DEFAULT_LOCALE: "en" });
process.on("unhandledRejection", () => undefined);
document.head.innerHTML = "<style>.hidden { display: none }</style>";
DrawnBoxes.install();

let reachTop: () => void = () => undefined;
globalThis.IntersectionObserver = class {
  constructor(seen: IntersectionObserverCallback) {
    const entry = { isIntersecting: true } as IntersectionObserverEntry;
    reachTop = () => seen([entry], this as unknown as IntersectionObserver);
  }
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver;

let fail: () => void = () => undefined;
const load = () => new Promise<void>((_, reject) => (fail = () => reject(new Error("the line is down"))));
const container = document.body.appendChild(document.createElement("div"));
await act(async () =>
  createRoot(container).render(
    <div id="box" data-high={400} style={{ overflowY: "auto" }}>
      <InfiniteScroll reverse hasMore loading={<i data-high={40}>loading</i>} onLoadMore={load}>
        {Array.from({ length: 30 }, (_, idx) => (
          <p key={idx} data-high={50}>
            m{idx}
          </p>
        ))}
      </InfiniteScroll>
    </div>,
  ),
);
const box = document.getElementById("box") as HTMLElement;
const frame = () => act(async () => DrawnBoxes.runFrame());
const placeOf = (idx: number) => DrawnBoxes.topOn(container.querySelectorAll("#box > p")[idx]);

/** Where the sixth row is before the load fails and after it, for somebody who stands at `top` by then. */
const failAt = async (top: number) => {
  await act(async () => reachTop());
  await frame();
  box.scrollTop = top;
  await frame();
  const before = placeOf(5);
  await act(async () => fail());
  await frame();
  const alert = container.querySelector<HTMLElement>('[role="alert"]');
  return { before, after: placeOf(5), isTold: !!alert, waiting: DrawnBoxes.waiting, scrollTop: box.scrollTop };
};
process.stdout.write(`${JSON.stringify({ down: await failAt(200), atTop: await failAt(0) })}\n`);
process.exit(0);
