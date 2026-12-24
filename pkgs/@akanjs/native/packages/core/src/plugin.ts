// definePlugin: the JS side of a plugin (docs/architecture.md §6).
//
// Each method call is routed to one of three places:
//   native: the host listed the method in __AKAN_NATIVE__.plugins[id].methods
//   web:    the page runs the plugin's web implementation (web platform, or the host declared "web")
//   none:   rejected with UNSUPPORTED (PL-4)
//
// The app's capabilities (PL-11) are enforced by the host for native calls. Web implementations
// run in the page, so the page applies the same ACL to them for consistent errors; that is not a
// security boundary (page code could call the browser APIs directly).

import type { CallScope } from "./acl.ts";
import { createPluginCalls } from "./pluginCalls.ts";
import { createPluginListen } from "./pluginListen.ts";
import { createPluginRoute } from "./pluginRoute.ts";
import { MEMBER_NAME, RESERVED_MEMBERS } from "./protocol.ts";

export type Implementation = "native" | "web" | "none";

export type Unsubscribe = () => void;
export type Emit<T> = (data: T) => void;

/** Second argument of a web implementation method: what the app's capabilities allow this call (PL-11). */
export interface WebCallContext {
  scope?: CallScope;
  /** The caller's AbortSignal: stop the work when it fires (the call has already been rejected). */
  signal?: AbortSignal;
}

/**
 * The last argument of every plugin method (bridge v1.1 `cancel`). There is no timeout option:
 * `AbortSignal.timeout(ms)` rejects with TIMEOUT, any other abort with CANCELLED, and
 * `AbortSignal.any([...])` combines them.
 */
export interface CallOptions {
  signal?: AbortSignal;
}

export interface ListenOptions {
  /** Unsubscribes when it fires. */
  signal?: AbortSignal;
  /** Unsubscribes after the first event. */
  once?: boolean;
}

export interface WebPlugin<Api, Events> {
  methods: { [K in keyof Api]?: Api[K] };
  /** Event sources. Started for the first listener, stopped after the last one leaves. */
  events?: { [E in keyof Events]?: (emit: Emit<Events[E]>) => Unsubscribe };
}

export interface PluginOptions<Api, Events> {
  methods: readonly (keyof Api & string)[];
  events?: readonly (keyof Events & string)[];
  web?: WebPlugin<Api, Events>;
}

export interface PluginHandle<Api, Events> {
  readonly id: string;
  readonly methods: readonly (keyof Api & string)[];
  readonly events: readonly (keyof Events & string)[];
  /** Where a call to this method would go on the current host. */
  implementation(method: keyof Api & string): Implementation;
  isSupported(method: keyof Api & string): boolean;
  /** Whether the app's capabilities let this window call the method (PL-11). Independent of isSupported. */
  isAllowed(method: keyof Api & string): boolean;
  eventImplementation(event: keyof Events & string): Implementation;
  /** Subscribes to an event. Safe to call and undo repeatedly (React StrictMode). */
  listen<E extends keyof Events & string>(
    event: E,
    listener: (data: Events[E]) => void,
    options?: ListenOptions,
  ): Unsubscribe;
}

/** A method with the CallOptions argument after its own (a method without arguments takes `undefined` first). */
type WithOptions<F> = F extends (...args: infer P) => infer R
  ? (...args: P extends [] ? [args: undefined, options: CallOptions] : [...P, options: CallOptions]) => R
  : never;

/**
 * Each method keeps its own signature (generics and overloads intact) and gains an overload that
 * takes CallOptions last. With options, the argument types come from the last overload.
 */
export type PluginMethods<Api> = { [K in keyof Api]: Api[K] & WithOptions<Api[K]> };

export type Plugin<Api, Events = Record<never, never>> = PluginMethods<Api> & PluginHandle<Api, Events>;

const RESERVED = new Set([...RESERVED_MEMBERS, "$$typeof"]);

/** Identity helper that gives web implementations their types. */
export function defineWebPlugin<Api, Events = Record<never, never>>(
  impl: WebPlugin<Api, Events>,
): WebPlugin<Api, Events> {
  return impl;
}

export function definePlugin<Api extends object, Events extends object = Record<never, never>>(
  id: string,
  options: PluginOptions<Api, Events>,
): Plugin<Api, Events> {
  const { web } = options;
  const route = createPluginRoute(id, web);
  const { call, callNative } = createPluginCalls(id, route, web);
  const listen = createPluginListen(id, route, callNative, web);

  const handle: PluginHandle<Api, Events> = {
    id,
    methods: options.methods,
    events: options.events ?? [],
    implementation: route.implementation,
    isSupported: (method) => route.implementation(method) !== "none",
    isAllowed: (method) => route.access(method).allowed,
    eventImplementation: route.eventImplementation,
    listen: listen as PluginHandle<Api, Events>["listen"],
  };

  const plugin: Record<string, unknown> = { ...handle };
  for (const method of options.methods) {
    if (RESERVED.has(method) || !MEMBER_NAME.test(method))
      throw new Error(`[akan-native] plugin ${id}: method name "${method}" is reserved or not a name`);
    plugin[method] = (args?: unknown, options?: CallOptions) => call(method, args, options);
  }
  return Object.freeze(plugin) as Plugin<Api, Events>;
}
