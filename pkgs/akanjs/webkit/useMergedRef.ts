"use client";
import { type Ref, type RefCallback, useCallback } from "react";

type Detach = () => void;

const attach = <T>(ref: Ref<T> | undefined, node: T): Detach | null => {
  if (!ref) return null;
  if (typeof ref !== "function") {
    ref.current = node;
    return () => {
      ref.current = null;
    };
  }
  const cleanup = ref(node);
  return typeof cleanup === "function" ? cleanup : () => ref(null);
};

export const mergeRefs =
  <T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> =>
  (node) => {
    const detaches = refs.map((ref) => attach(ref, node));
    return () => {
      for (const detach of detaches) detach?.();
    };
  };

export const useMergedRef = <T>(...refs: (Ref<T> | undefined)[]): RefCallback<T> =>
  useCallback(mergeRefs(...refs), refs);
