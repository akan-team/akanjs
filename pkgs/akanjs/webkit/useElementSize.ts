"use client";
import { useCallback, useEffect, useRef, useState } from "react";

interface ElementSize {
  width: number;
  height: number;
}

const unmeasured: ElementSize = { width: 0, height: 0 };

export const useElementSize = <T extends Element = HTMLElement>() => {
  const [element, setElement] = useState<T | null>(null);
  const [size, setSize] = useState<ElementSize>(unmeasured);
  const latest = useRef(unmeasured);
  const ref = useCallback((node: T | null) => setElement(node), []);

  useEffect(() => {
    const update = (next: ElementSize) => {
      if (latest.current.width === next.width && latest.current.height === next.height) return;
      latest.current = next;
      setSize(next);
    };
    if (!element) {
      update(unmeasured);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      const { width, height } = entry.contentRect;
      update({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return { ref, width: size.width, height: size.height };
};
