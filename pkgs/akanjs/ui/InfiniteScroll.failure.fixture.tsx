"use client";
import "../test/registerDom";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { InfiniteScroll } from "./InfiniteScroll";

//* A process of its own: a failed load stays an uncaught error, which the page's error reports hear, and `bun test`
//* fails a test for one whatever listens.
Object.assign(process.env, { AKAN_PUBLIC_I18N_DEFAULT_LOCALE: "en" });
const uncaught: string[] = [];
process.on("unhandledRejection", (reason) => uncaught.push(reason instanceof Error ? reason.message : String(reason)));

/** Tells of the sentinel once, as it is observed: nothing scrolls a list whose rows fit the screen. */
globalThis.IntersectionObserver = class {
  readonly #onChange: IntersectionObserverCallback;
  constructor(onChange: IntersectionObserverCallback) {
    this.#onChange = onChange;
  }
  observe(target: Element) {
    const entry = { isIntersecting: document.querySelectorAll("p").length < 8, target } as IntersectionObserverEntry;
    queueMicrotask(() => this.#onChange([entry], this as unknown as IntersectionObserver));
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver;

let failures = 2;
const List = () => {
  const [rows, setRows] = useState(4);
  return (
    <InfiniteScroll
      hasMore
      onLoadMore={async () => {
        await Promise.resolve();
        if (failures) {
          failures -= 1;
          throw new Error("the line is down");
        }
        setRows((count) => count + 4);
      }}
    >
      {Array.from({ length: rows }, (_, idx) => (
        <p key={idx}>{idx}</p>
      ))}
    </InfiniteScroll>
  );
};

const container = document.body.appendChild(document.createElement("div"));
const seen = async () => {
  await act(async () => await new Promise((resolve) => setTimeout(resolve, 60)));
  const alert = container.querySelector('[role="alert"]');
  return { rows: container.querySelectorAll("p").length - (alert?.querySelectorAll("p").length ?? 0), alert: !!alert };
};
const root = createRoot(container);
await act(async () => root.render(<List />));
const failed = await seen();
await act(async () => container.querySelector("button")?.click());
const failedAgain = await seen();
await act(async () => void window.dispatchEvent(new Event("online")));
const back = await seen();
process.stdout.write(`${JSON.stringify({ failed, failedAgain, back, uncaught })}\n`);
process.exit(0);
