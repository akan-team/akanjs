import "../test/registerDom";
import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { act, useState, useSyncExternalStore } from "react";
import { InfiniteScroll } from "./InfiniteScroll";
import { mountAsync, waitFor } from "./testHelpers.fixture";

const originalObserver = globalThis.IntersectionObserver;
let fits = 0;

/** Tells of a sentinel once as it is observed, then only when it moves in or out, which nothing here does. */
class InitialOnlyObserver {
  readonly #onChange: IntersectionObserverCallback;
  constructor(onChange: IntersectionObserverCallback) {
    this.#onChange = onChange;
  }
  observe(target: Element) {
    const isIntersecting = document.querySelectorAll("p").length < fits;
    queueMicrotask(() =>
      this.#onChange(
        [{ isIntersecting, target } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      ),
    );
  }
  unobserve() {}
  disconnect() {}
}

const List = ({ load }: { load: (rows: number) => number }) => {
  const [rows, setRows] = useState(4);
  return (
    <InfiniteScroll hasMore={rows < 100} onLoadMore={async () => setRows(load(rows))}>
      {Array.from({ length: rows }, (_, idx) => (
        <p key={idx}>{idx}</p>
      ))}
    </InfiniteScroll>
  );
};
const rowsStore = {
  rows: 4,
  listeners: new Set<() => void>(),
  set(rows: number) {
    rowsStore.rows = rows;
    for (const listener of rowsStore.listeners) listener();
  },
};
/** Reads its rows by itself, as `Load.Units` does: the list around it is not drawn again when they grow. */
const StoredRows = () => {
  const rows = useSyncExternalStore(
    (listener) => {
      rowsStore.listeners.add(listener);
      return () => rowsStore.listeners.delete(listener);
    },
    () => rowsStore.rows,
  );
  return Array.from({ length: rows }, (_, idx) => <p key={idx}>{idx}</p>);
};
const StoredList = ({ load }: { load: (rows: number) => number }) => (
  <InfiniteScroll hasMore onLoadMore={async () => rowsStore.set(load(rowsStore.rows))}>
    <StoredRows />
  </InfiniteScroll>
);
const rowsOf = (container: HTMLElement) => container.querySelectorAll("p").length;
const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 60)));

afterEach(() => {
  globalThis.IntersectionObserver = originalObserver;
});

describe("InfiniteScroll with its sentinel still on screen after a load", () => {
  test("loads until the rows push it off, as nobody can scroll a list that fits", async () => {
    globalThis.IntersectionObserver = InitialOnlyObserver as unknown as typeof IntersectionObserver;
    fits = 20;
    const { container, unmount } = await mountAsync(<List load={(rows) => rows + 4} />);
    await waitFor(() => rowsOf(container) >= 20);
    await settle();
    expect(rowsOf(container)).toBe(20);
    unmount();
  });

  test("loads on where the rows are drawn by a component inside it, as by `Load.Units`", async () => {
    globalThis.IntersectionObserver = InitialOnlyObserver as unknown as typeof IntersectionObserver;
    fits = 20;
    rowsStore.rows = 4;
    const { container, unmount } = await mountAsync(<StoredList load={(rows) => rows + 4} />);
    await waitFor(() => rowsOf(container) >= 20);
    await settle();
    expect(rowsOf(container)).toBe(20);
    unmount();
  });

  test.each([
    ["its own", List],
    ["a component's", StoredList],
  ])("asks once, not over and over, when a load brings no rows of %s", async (_, Rows) => {
    globalThis.IntersectionObserver = InitialOnlyObserver as unknown as typeof IntersectionObserver;
    fits = 20;
    rowsStore.rows = 4;
    let asked = 0;
    const { unmount } = await mountAsync(
      <Rows
        load={(rows) => {
          asked += 1;
          return rows;
        }}
      />,
    );
    await settle();
    expect(asked).toBe(1);
    unmount();
  });

  test("offers a retry after a load that failed, and asks again by itself once the line is back", async () => {
    const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "InfiniteScroll.failure.fixture.tsx")], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const stdout = await new Response(proc.stdout).text();
    expect(JSON.parse(stdout.trim().split("\n").at(-1) || "{}")).toEqual({
      failed: { rows: 4, alert: true },
      failedAgain: { rows: 4, alert: true },
      back: { rows: 8, alert: false },
      uncaught: ["the line is down", "the line is down"],
    });
  }, 30_000);
});
