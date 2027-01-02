"use client";
import { cn } from "akanjs/client";
import { LineReturn } from "akanjs/common";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BiLoaderAlt } from "react-icons/bi";
import { drawnAround, isAtEnd, listScrollContext, scrollerOf } from "./listScroll";
import { LoadFailed } from "./Load/LoadFailed";
import { ReadingPlace } from "./readingPlace";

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

const useReadsBack = (reverse: boolean, sentinel: RefObject<Element | null>) => {
  const [readsBack, setReadsBack] = useState(false);
  useEffect(() => {
    if (!reverse) return;
    const tops = new WeakMap<Element, number>();
    const onScroll = ({ target }: Event) => {
      const scroller = target === document ? document.scrollingElement : (target as Element);
      if (!scroller) return;
      const { scrollTop } = scroller;
      const isUpward = scrollTop < (tops.get(scroller) ?? 0);
      tops.set(scroller, scrollTop);
      if (!sentinel.current || !scroller.contains(sentinel.current)) return;
      if (isAtEnd(scroller)) setReadsBack(false);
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
  const drawnBefore = useRef<number | null>(null);
  const latestLoadMore = useRef(onLoadMore);
  const around = useRef<Element | null>(null);
  const place = useRef<ReadingPlace | null>(null);
  const readsBack = useReadsBack(!!reverse, target);
  const scroll = useMemo(
    () => ({ readsBack, reverse: !!reverse, isFetching: isFetchingRef, around }),
    [readsBack, reverse],
  );

  useEffect(() => {
    latestLoadMore.current = onLoadMore;
  }, [onLoadMore]);

  useLayoutEffect(() => {
    place.current?.resume();
    return () => place.current?.pause();
  }, []);

  useEffect(() => {
    const sentinel = hasMore ? target.current : null;
    around.current = sentinel?.parentElement ?? around.current;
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
    if (isFetching) return;
    const before = drawnBefore.current;
    drawnBefore.current = null;
    //? `Load.Units` draws new rows by itself, and the children handed in here stay the same.
    const hasGrown = () => before !== null && drawnAround(target.current) > before;
    if (watchedChildren.current === children && !hasGrown()) return;
    watchedChildren.current = children;
    if (!target.current || !hasMore) return;
    observerRef.current?.unobserve(target.current);
    observerRef.current?.observe(target.current);
  }, [children, isFetching]);

  const fetchMoreItems = async () => {
    if (isFetchingRef.current) return;

    isFetchingRef.current = true;
    drawnBefore.current = drawnAround(target.current);
    place.current = reverse && target.current ? new ReadingPlace(target.current) : null;
    setIsFetching(true);
    setFailure(null);
    const end = async (failed: { error: unknown } | null) => {
      const show = () => {
        setIsFetching(false);
        setFailure(failed);
      };
      if (place.current) await place.current.end(show);
      else show();
      place.current = null;
      isFetchingRef.current = false;
    };
    try {
      await latestLoadMore.current();
      if (place.current || typeof requestAnimationFrame !== "function") void end(null);
      else requestAnimationFrame(() => void end(null));
    } catch (error) {
      void end({ error });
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
      <listScrollContext.Provider value={scroll}>{children}</listScrollContext.Provider>
      {!reverse && hasMore ? (
        <div ref={target} className="flex min-h-32 w-full justify-center pt-4">
          {mark}
        </div>
      ) : null}
    </>
  );
};
