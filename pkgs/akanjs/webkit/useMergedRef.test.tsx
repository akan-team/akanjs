import "../test/registerDom";
import { describe, expect, test } from "bun:test";
import { act, createRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { useMergedRef } from "./useMergedRef";

describe("useMergedRef", () => {
  test("hands one element to an object ref, a callback ref and a callback ref with a cleanup, and detaches each", () => {
    const objectRef = createRef<HTMLDivElement>();
    const seen: (string | null)[] = [];
    const cleaned: string[] = [];
    const plain = (node: HTMLDivElement | null) => {
      seen.push(node ? node.id : null);
    };
    const withCleanup = (node: HTMLDivElement | null) => {
      if (!node) throw new Error("a ref returning a cleanup is never called with null");
      return () => {
        cleaned.push(node.id);
      };
    };
    let setShown: (shown: boolean) => void = () => undefined;
    const Probe = () => {
      const [shown, set] = useState(true);
      setShown = set;
      const ref = useMergedRef<HTMLDivElement>(objectRef, plain, withCleanup, undefined);
      return shown ? <div id="box" ref={ref} /> : null;
    };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    expect(objectRef.current?.id).toBe("box");
    expect(seen).toEqual(["box"]);

    act(() => setShown(false));
    expect(objectRef.current).toBeNull();
    expect(seen).toEqual(["box", null]);
    expect(cleaned).toEqual(["box"]);
    act(() => root.unmount());
  });

  test("keeps its identity while the refs keep theirs, so the element is not handed over again on a re-render", () => {
    const seen: (string | null)[] = [];
    const plain = (node: HTMLDivElement | null) => {
      seen.push(node ? node.id : null);
    };
    let rerender: () => void = () => undefined;
    const Probe = () => {
      const [count, setCount] = useState(0);
      rerender = () => setCount(count + 1);
      const ref = useMergedRef<HTMLDivElement>(plain);
      return <div id="box" ref={ref} data-count={count} />;
    };
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    act(() => rerender());
    act(() => rerender());
    expect(seen).toEqual(["box"]);
    act(() => root.unmount());
  });
});
