"use client";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { hasPassedOn } from "../../client/pagePeople";
import { askingPeople } from "../../client/sessionIdentity";
import { LoadingMark } from "./LoadingMark";
import type { PageProps } from "./Page";

interface Loaded<Return = unknown> {
  data: Return;
  /** `signedInPeople` of whom it was loaded for. */
  people: string | null;
}
const CacheMap = new WeakMap<object, Record<string, Loaded>>();

const setFetchedData = (target: (props: unknown) => ReactNode | null, loaded: Loaded, pathname: string) => {
  const fetchedData = CacheMap.get(target) ?? {};
  CacheMap.set(target, { ...fetchedData, [pathname]: loaded });
};
const getFetchedData = (target: (props: unknown) => ReactNode | null, pathname: string): unknown => {
  const loaded = CacheMap.get(target)?.[pathname];
  return loaded && !hasPassedOn(loaded.people, askingPeople()) ? loaded.data : null;
};

const loadedOf = async <Return,>(loading: Promise<Return>, loader: () => Promise<Return>): Promise<Loaded<Return>> => {
  const people = askingPeople();
  const [answer] = await Promise.allSettled([loading]);
  if (hasPassedOn(people, askingPeople())) return await loadedOf(loader(), loader);
  if (answer.status === "rejected") throw answer.reason;
  return { data: answer.value, people };
};

export const PageCSR = <Return,>({ of, loader, render, loading, noCache = false }: PageProps<Return>) => {
  const fetchData = useMemo(() => {
    const cachedData = getFetchedData(of, location.pathname) as Return;
    if (!noCache && cachedData) return cachedData;
    else return loader();
  }, [location.pathname]);
  const [fetchState, setFetchState] = useState<{ fulfilled: boolean; value: Return | null }>(
    fetchData instanceof Promise ? { fulfilled: false, value: null } : { fulfilled: true, value: fetchData },
  );
  useEffect(() => {
    if (fetchState.fulfilled || !(fetchData instanceof Promise)) return;
    void (async () => {
      try {
        const loaded = await loadedOf(fetchData, loader);
        setFetchState({ fulfilled: true, value: loaded.data });
        setFetchedData(of, loaded, location.pathname);
      } catch {
        // A failed load keeps the loading state; this wrapper has no error surface.
      }
    })();
  }, []);
  if (!fetchState.fulfilled) return <LoadingMark>{loading?.()}</LoadingMark>;
  if (!fetchState.value) return loading ? loading() : null;
  else return <>{render(fetchState.value)}</>;
};
