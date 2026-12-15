/** The query a shallow push, replace or back wrote over the SSR page on screen, until the next page commits. */
export interface RscShallowQuery {
  [key: string]: string | string[];
}

interface RscShallowQueryStore {
  current: RscShallowQuery | null;
  listeners: Set<() => void>;
}

declare global {
  var __AKAN_RSC_SHALLOW_QUERY__: RscShallowQueryStore | undefined;
}

const shallowQueryStore = () => {
  globalThis.__AKAN_RSC_SHALLOW_QUERY__ ??= { current: null, listeners: new Set() };
  return globalThis.__AKAN_RSC_SHALLOW_QUERY__;
};

export const readRscShallowQuery = () => shallowQueryStore().current;

//? A commit clears it inside its transition, so the page leaving keeps the query it shows until the next one draws.
export const writeRscShallowQuery = (query: RscShallowQuery | null) => {
  const store = shallowQueryStore();
  if (store.current === query) return;
  store.current = query;
  for (const listener of [...store.listeners]) listener();
};

export const subscribeRscShallowQuery = (listener: () => void) => {
  const { listeners } = shallowQueryStore();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
