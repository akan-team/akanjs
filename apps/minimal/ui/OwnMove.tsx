"use client";
import { router } from "akanjs/client";
import { usePageActivity, usePageLocation } from "akanjs/webkit";
import { useEffect } from "react";

interface OwnMoveProps {
  /** `cleans` drops the query the page was opened with; `leaves` sends the visitor on, after the time a test sets. */
  kind: "cleans" | "leaves";
}
export const OwnMove = ({ kind }: OwnMoveProps) => {
  const activity = usePageActivity();
  const { pathname, searchParams } = usePageLocation();
  const isOpenedByPush = !!searchParams.from;
  useEffect(() => {
    Object.assign(globalThis, { __e2eDrawnFrom: searchParams.from ?? null });
  }, [searchParams.from]);
  useEffect(() => {
    if (activity !== "current") return;
    if (kind === "cleans") {
      if (isOpenedByPush) router.replace(pathname, { shallow: true, scrollToTop: false });
      return;
    }
    const { __e2eLeavesAfter: after } = globalThis as { __e2eLeavesAfter?: number };
    if (after === undefined) return;
    const timer = setTimeout(() => {
      router.replace("/e2e/stack/tab-b");
    }, after);
    return () => {
      clearTimeout(timer);
    };
  }, [kind, activity, isOpenedByPush]);
  return null;
};
