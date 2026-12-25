"use client";
import { useEffect, useRef, useState } from "react";

type Watch = (el: HTMLElement | null) => (() => void) | undefined;

export const useNearPages = (reach = 1) => {
  const [near, setNear] = useState({ from: 0, to: reach, first: 0 });
  const [observer, setObserver] = useState<IntersectionObserver | null>(null);
  const shownRef = useRef(new Set<number>());
  const idxOfRef = useRef(new WeakMap<Element, number>());
  const watchesRef = useRef(new Map<number, Watch>());
  useEffect(() => {
    const shown = shownRef.current;
    const next = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const idx = idxOfRef.current.get(entry.target);
        if (idx === undefined) continue;
        if (entry.isIntersecting) shown.add(idx);
        else shown.delete(idx);
      }
      if (!shown.size) return;
      const first = Math.min(...shown);
      const from = first - reach;
      const to = Math.max(...shown) + reach;
      setNear((prev) => (prev.from === from && prev.to === to ? prev : { from, to, first }));
    });
    watchesRef.current.clear();
    setObserver(next);
    return () => {
      next.disconnect();
      shown.clear();
    };
  }, [reach]);
  const watchOf = (idx: number) => {
    const cached = watchesRef.current.get(idx);
    if (cached) return cached;
    const watch: Watch = (el) => {
      if (!el || !observer) return;
      idxOfRef.current.set(el, idx);
      observer.observe(el);
      return () => {
        observer.unobserve(el);
        shownRef.current.delete(idx);
      };
    };
    watchesRef.current.set(idx, watch);
    return watch;
  };
  return { isNear: (idx: number) => idx >= near.from && idx <= near.to, first: near.first, watchOf };
};
