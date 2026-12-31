"use client";
import { cn } from "akanjs/client";
import { LineReturn } from "akanjs/common";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { BiLoaderAlt } from "react-icons/bi";
import { LoadFailed } from "./Load/LoadFailed";
import { readsBackContext } from "./readsBackContext";

export interface InfiniteScrollProps {
  hasMore: boolean;
  onLoadMore: () => Promise<void>;
  children: React.ReactNode;
  /** Loads earlier rows above, keeping the reading position. It never scrolls at mount, so until the list scrolls
   *  itself to its newest row the sentinel is on screen and loads one window unasked. */
  reverse?: boolean;
  loading?: ReactNode;
}

let warnedColumnReverse = false;

const warnColumnReverse = (sentinel: Element | null) => {
  if (warnedColumnReverse || process.env.AKAN_PUBLIC_ENV !== "local") return;
  const parent = sentinel?.parentElement;
  if (!parent || getComputedStyle(parent).flexDirection !== "column-reverse") return;
  warnedColumnReverse = true;
  console.warn(
    "<InfiniteScroll> sits in a `flex-col-reverse` parent, which paints its load sentinel at the end opposite the rows it loads, and fires it at mount. Drop `flex-col-reverse` and let `reverse` hold the reading position instead.",
  );
};

const scrollableOverflows = new Set(["auto", "scroll", "overlay"]);

// Resolved per call, not once: which box scrolls is a layout outcome the caller cannot name.
const scrollerOf = (sentinel: Element | null) => {
  if (typeof document === "undefined") return null;
  let el = sentinel?.parentElement ?? null;
  while (el && el !== document.body && el !== document.documentElement) {
    // Overflow alone is not enough: an `auto` box that fits its content scrolls nothing.
    if (el.scrollHeight > el.clientHeight && scrollableOverflows.has(getComputedStyle(el).overflowY)) return el;
    el = el.parentElement;
  }
  return document.scrollingElement;
};

const useReadsBack = (reverse: boolean, sentinel: RefObject<Element | null>) => {
  const [readsBack, setReadsBack] = useState(false);
  useEffect(() => {
    if (!reverse) return;
    const tops = new WeakMap<Element, number>();
    const onScroll = ({ target }: Event) => {
      const scroller = target === document ? document.scrollingElement : (target as Element);
      if (!scroller) return;
      const { scrollTop, scrollHeight, clientHeight } = scroller;
      const isUpward = scrollTop < (tops.get(scroller) ?? 0);
      tops.set(scroller, scrollTop);
      if (!sentinel.current || !scroller.contains(sentinel.current)) return;
      const padding = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      if (scrollHeight - clientHeight - scrollTop <= padding + 1) setReadsBack(false);
      else if (isUpward) setReadsBack(true);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [reverse]);
  return readsBack;
};

export const InfiniteScroll = ({ hasMore, onLoadMore, children, reverse, loading }: InfiniteScrollProps) => {
  const [isFetching, setIsFetching] = useState(false);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const isFetchingRef = useRef(false);
  const target = useRef<HTMLDivElement>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const watchedChildren = useRef(children);
  const latestLoadMore = useRef(onLoadMore);
  const readsBack = useReadsBack(!!reverse, target);

  useEffect(() => {
    latestLoadMore.current = onLoadMore;
  }, [onLoadMore]);

  useEffect(() => {
    const sentinel = hasMore ? target.current : null;
    // Rooted at the box that scrolls, or a sentinel atop its own scroll box may sit off the page and never fire.
    // Resolved at install: the sentinel is laid out only while `hasMore`, when the container already overflows.
    warnColumnReverse(sentinel);
    const scroller = scrollerOf(sentinel);
    const root = scroller && scroller !== document.scrollingElement ? scroller : null;
    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (entry.isIntersecting) void fetchMoreItems();
      },
      { root },
    );
    if (sentinel) observer.observe(sentinel);
    observerRef.current = observer;
    return () => {
      observer.disconnect();
    };
  }, [hasMore]);

  useEffect(() => {
    // An observer tells of a change only, so a sentinel the new rows did not push off screen has to be observed afresh.
    // Not after a load that brought no rows, which would ask again and again.
    if (isFetching || watchedChildren.current === children) return;
    watchedChildren.current = children;
    if (!target.current || !hasMore) return;
    observerRef.current?.unobserve(target.current);
    observerRef.current?.observe(target.current);
  }, [children, isFetching]);

  const fetchMoreItems = async () => {
    if (isFetchingRef.current) return;

    // A prepend pushes everything down, so the offset from the bottom is what has to survive the load.
    const scroller = reverse ? scrollerOf(target.current) : null;
    const prevScrollHeight = scroller?.scrollHeight ?? 0;
    const prevScrollTop = scroller?.scrollTop ?? 0;

    isFetchingRef.current = true;
    setIsFetching(true);
    setFailure(null);
    try {
      await latestLoadMore.current();

      const restoreScroll = () => {
        if (scroller) {
          scroller.scrollTop = prevScrollTop + (scroller.scrollHeight - prevScrollHeight);
        }
        isFetchingRef.current = false;
        setIsFetching(false);
      };

      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(restoreScroll);
      } else {
        restoreScroll();
      }
    } catch (error) {
      isFetchingRef.current = false;
      setIsFetching(false);
      setFailure({ error });
      throw error;
    }
  };

  // Nothing scrolls away a sentinel that stays on screen: the person asks again, or the line does as it comes back.
  useEffect(() => (failure ? LineReturn.after(null, () => void fetchMoreItems()) : undefined), [failure]);

  const mark = isFetching ? (
    (loading ?? <BiLoaderAlt className={cn("animate-spin text-2xl", reverse && "h-10 pb-4")} />)
  ) : failure ? (
    <LoadFailed error={failure.error} onRetry={() => void fetchMoreItems()} />
  ) : null;

  return (
    <>
      {reverse ? (
        <div ref={target} className={hasMore ? "flex w-full items-end justify-center" : "hidden"}>
          {mark}
        </div>
      ) : null}
      <readsBackContext.Provider value={readsBack}>{children}</readsBackContext.Provider>
      {!reverse && hasMore ? (
        <div ref={target} className="flex min-h-32 w-full justify-center pt-4">
          {mark}
        </div>
      ) : null}
    </>
  );
};
