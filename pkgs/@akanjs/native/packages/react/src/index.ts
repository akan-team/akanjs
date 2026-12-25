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

const unnamed = new Map<string, number>();

/**
 * For the hooks of plugins whose dialog can outlive the app on Android. Asks `take` once on mount for the result of a
 * call the app did not live to see, and returns the `restoreKey` for the next calls.
 *
 * Without a key of the app's own, a call is named by its address, and only while no other hook without one is mounted.
 * What it left goes to the hook that is there when the app opens at that address: once the person has touched the
 * page, a hook that mounts may be another form, and gets nothing.
 */
export function useRestoreKey(
  plugin: string,
  restoreKey: string | undefined,
  take: (restoreKey: string) => void,
): () => string | undefined {
  const keyRef = React.useRef(restoreKey);
  keyRef.current = restoreKey;
  React.useEffect(() => {
    if (restoreKey !== undefined) return void take(restoreKey);
    unnamed.set(plugin, (unnamed.get(plugin) ?? 0) + 1);
    if (!navigator.userActivation?.hasBeenActive) take(location.href);
    return () => {
      unnamed.set(plugin, (unnamed.get(plugin) ?? 1) - 1);
    };
  }, [plugin, restoreKey]);
  return React.useCallback(() => keyRef.current ?? (unnamed.get(plugin) === 1 ? location.href : undefined), [plugin]);
}
