// A namespace import: under React Server Components (react-server) react has no hooks, and named
// imports of them would fail when this module is linked (docs/api.md, O2-3).
import * as React from "react";
import type { LiveValue, PluginHandle } from "../../core/src/index.ts";

/** Reads a LiveValue and re-renders when it changes. */
export function useLiveValue<T>(value: LiveValue<T>): T {
  return React.useSyncExternalStore(value.subscribe, value.get, value.get);
}

/**
 * Subscribes to a plugin event while the component is mounted (PL-6).
 * The handler may change between renders without resubscribing.
 */
export function usePluginEvent<Events, E extends keyof Events & string>(
  plugin: PluginHandle<any, Events>,
  event: E,
  handler: (data: Events[E]) => void,
): void {
  const ref = React.useRef(handler);
  ref.current = handler;
  React.useEffect(() => plugin.listen(event, (data) => ref.current(data)), [plugin, event]);
}

const mounted = new Map<object, string>();

/**
 * For the hooks of plugins whose dialog can outlive the app on Android. Asks `take` once on mount for the result of a
 * call with this name that the app did not live to see, and returns the `restoreKey` for the next calls.
 *
 * Nothing is kept without a name: the app may open at another step or tab than the one that asked, and the hook that is
 * there then cannot know. A name that two mounted hooks carry counts for neither, for the same reason.
 */
export function useRestoreKey(
  plugin: string,
  restoreKey: string | undefined,
  take: (restoreKey: string) => void,
): () => string | undefined {
  const self = React.useRef({}).current;
  const isOnlyOne = () => {
    const own = mounted.get(self);
    return own !== undefined && [...mounted.values()].filter((name) => name === own).length === 1;
  };
  const keyRef = React.useRef(restoreKey);
  keyRef.current = restoreKey;
  React.useEffect(() => {
    if (restoreKey === undefined) return;
    mounted.set(self, `${plugin} ${restoreKey}`);
    // The other hooks of the same render are counted by then.
    queueMicrotask(() => isOnlyOne() && take(restoreKey));
    return () => {
      mounted.delete(self);
    };
  }, [plugin, restoreKey]);
  return React.useCallback(() => (isOnlyOne() ? keyRef.current : undefined), []);
}
