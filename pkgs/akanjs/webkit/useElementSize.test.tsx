import "../test/registerDom";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useElementSize } from "./useElementSize";

type Callback = (entries: { contentRect: { width: number; height: number } }[]) => void;

class FakeResizeObserver {
  static live = new Set<FakeResizeObserver>();
  observed: Element[] = [];
  constructor(private readonly callback: Callback) {}
  observe(element: Element) {
    this.observed.push(element);
    FakeResizeObserver.live.add(this);
  }
  disconnect() {
    FakeResizeObserver.live.delete(this);
  }
  report(width: number, height: number) {
    this.callback([{ contentRect: { width, height } }]);
  }
}

let original: unknown;
beforeEach(() => {
  original = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  FakeResizeObserver.live.clear();
});
afterEach(() => {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = original;
});

describe("useElementSize", () => {
  test("reports 0 until measured, follows the element, and observes one element at a time", () => {
    const seen: { width: number; height: number }[] = [];
    let renders = 0;
    const Probe = ({ wide }: { wide: boolean }) => {
      const { ref, width, height } = useElementSize<HTMLDivElement>();
      renders++;
      seen.push({ width, height });
      return wide ? <section ref={ref} /> : <div ref={ref} />;
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<Probe wide={false} />));
    try {
      expect(seen.at(-1)).toEqual({ width: 0, height: 0 });
      expect(FakeResizeObserver.live.size).toBe(1);
      const first = [...FakeResizeObserver.live][0] as FakeResizeObserver;

      act(() => first.report(120, 40));
      expect(seen.at(-1)).toEqual({ width: 120, height: 40 });

      const before = renders;
      act(() => first.report(120, 40));
      expect(renders).toBe(before);

      act(() => root.render(<Probe wide />));
      expect(FakeResizeObserver.live.size).toBe(1);
      expect(FakeResizeObserver.live.has(first)).toBe(false);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
    expect(FakeResizeObserver.live.size).toBe(0);
  });

  test("renders on the server without a ResizeObserver", async () => {
    const { renderToString } = await import("react-dom/server");
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = undefined;
    const Probe = () => {
      const { ref, width, height } = useElementSize<HTMLDivElement>();
      return <div ref={ref}>{`${width}x${height}`}</div>;
    };
    expect(renderToString(<Probe />)).toContain("0x0");
  });
});
