import { listenItem } from "./acl.ts";
import type { Emit, ListenOptions, Unsubscribe, WebPlugin } from "./plugin.ts";
import type { CallNative } from "./pluginCalls.ts";
import type { PluginRoute } from "./pluginRoute.ts";
import { LISTEN, UNLISTEN } from "./protocol.ts";
import { dispatchEvent, eventKey, runtime } from "./runtime.ts";

export function createPluginListen<Api, Events>(
  id: string,
  route: PluginRoute,
  callNative: CallNative,
  web?: WebPlugin<Api, Events>,
) {
  // Event sources, reference counted per event. The stop is deferred by one
  // microtask so that StrictMode's unmount/remount does not churn the host.
  const sources = new Map<string, { stop: Unsubscribe | null; stopScheduled: boolean }>();

  /**
   * Hosts count the listens of an event, and start its source at the first and stop it at the last. So a $listen goes at
   * once, before a call the page makes next, which may be what causes the event. A stop follows its own $listen only:
   * after its answer, since a desktop host may take two requests in either order, and not at all for one refused, which
   * the host did not count.
   */
  const listenNative = (event: string): Unsubscribe => {
    const failed = (method: string) => (error: unknown) =>
      console.warn(`[akan-native] ${id}.${method}(${event}) failed`, error);
    const unlisten = () => void callNative(UNLISTEN, { event }).catch(failed(UNLISTEN));
    let counted = false;
    let stopped = false;
    callNative(LISTEN, { event }).then(() => {
      counted = true;
      if (stopped) unlisten();
    }, failed(LISTEN));
    return () => {
      stopped = true;
      if (counted) unlisten();
    };
  };

  const startSource = (event: string): Unsubscribe | null => {
    switch (route.eventImplementation(event)) {
      case "native":
        return listenNative(event);
      case "web": {
        if (!route.access(listenItem(event)).allowed) {
          console.warn(`[akan-native] ${route.notAllowed(`${event} events`).message}`);
          return null;
        }
        const start = (web!.events as Record<string, (emit: Emit<unknown>) => Unsubscribe>)[event]!;
        try {
          return start((data) => dispatchEvent(runtime(), id, event, data));
        } catch (error) {
          console.error(`[akan-native] starting web event ${id}.${event} failed`, error);
          return null;
        }
      }
      case "none":
        return null;
    }
  };

  return (event: string, listener: (data: never) => void, options?: ListenOptions): Unsubscribe => {
    const signal = options?.signal;
    if (signal?.aborted) return () => {};
    const rt = runtime();
    const key = eventKey(id, event);
    let set = rt.listeners.get(key);
    if (!set) {
      set = new Set();
      rt.listeners.set(key, set);
    }
    const entry = (data: unknown) => {
      if (options?.once) unsubscribe();
      (listener as (d: unknown) => void)(data);
    };
    set.add(entry);

    const source = sources.get(event);
    if (source) {
      source.stopScheduled = false; // resubscribed before the deferred stop ran
    } else {
      sources.set(event, { stop: startSource(event), stopScheduled: false });
    }

    let active = true;
    const unsubscribe = () => {
      if (!active) return;
      active = false;
      signal?.removeEventListener("abort", unsubscribe);
      set.delete(entry);
      if (set.size > 0) return;
      const current = sources.get(event);
      if (!current) return;
      current.stopScheduled = true;
      queueMicrotask(() => {
        if (!current.stopScheduled || sources.get(event) !== current) return;
        sources.delete(event);
        current.stop?.();
      });
    };
    signal?.addEventListener("abort", unsubscribe, { once: true });
    return unsubscribe;
  };
}
