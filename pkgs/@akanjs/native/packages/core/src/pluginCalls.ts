import { AkanNativeError } from "./errors.ts";
import type { CallOptions, WebCallContext, WebPlugin } from "./plugin.ts";
import type { PluginRoute } from "./pluginRoute.ts";
import type { BridgeRequest, BridgeResponse, CancelReason } from "./protocol.ts";
import { cancelCall, runtime } from "./runtime.ts";

export type CallNative = (method: string, args: unknown, signal?: AbortSignal) => Promise<unknown>;

export function createPluginCalls<Api, Events>(id: string, route: PluginRoute, web?: WebPlugin<Api, Events>) {
  const callNative: CallNative = async (method, args, signal) => {
    const rt = runtime();
    const request: BridgeRequest = { v: 1, id: ++rt.nextId, plugin: id, method };
    if (args !== undefined) request.args = args;
    if (!rt.transport) throw new AkanNativeError("UNSUPPORTED", `${id}.${method}() has no host on ${rt.boot.platform}`);
    // Dev builds: where the page made the call, as the error's cause (the host's answer comes
    // back on another stack; architecture review stage 5).
    const site = rt.boot.dev ? new Error(`${id}.${method}() was called here`) : undefined;
    if (rt.boot.dev) {
      const problem = cloneProblem(args, "args");
      if (problem)
        throw new AkanNativeError("INVALID_ARGS", `${id}.${method}(): ${problem}`, { name: "DataCloneError" });
    }
    let response: BridgeResponse;
    try {
      const sent = rt.transport.send(request);
      response = signal ? await untilAborted(sent, signal, (reason) => cancelCall(rt, request.id, reason)) : await sent;
    } catch (error) {
      throw AkanNativeError.from(error);
    }
    if (response.ok) return response.result;
    throw AkanNativeError.fromBody(response.error, site);
  };

  const call = (method: string, args: unknown, options?: CallOptions): Promise<unknown> => {
    const signal = options?.signal;
    if (signal?.aborted) return Promise.reject(abortError(signal.reason));
    switch (route.implementation(method)) {
      case "native":
        return callNative(method, args, signal);
      case "web": {
        const granted = route.access(method);
        if (!granted.allowed) return Promise.reject(route.notAllowed(`${method}()`));
        // Call synchronously: web implementations such as <input type=file>.click()
        // need the user activation of the click that triggered this call.
        const fn = (web!.methods as Record<string, (a: unknown, ctx: WebCallContext) => unknown>)[method]!;
        const ctx: WebCallContext = {};
        if (granted.scope) ctx.scope = granted.scope;
        if (signal) ctx.signal = signal;
        try {
          const result = Promise.resolve(fn(args, ctx)).catch((error: unknown) => {
            throw AkanNativeError.from(error);
          });
          return signal ? untilAborted(result, signal) : result;
        } catch (error) {
          return Promise.reject(AkanNativeError.from(error));
        }
      }
      case "none": {
        const { platform, plugins } = runtime().boot;
        const unbuilt = platform !== "web" && !plugins?.[id] ? `, or this app was built without the ${id} plugin` : "";
        return Promise.reject(
          new AkanNativeError("UNSUPPORTED", `${id}.${method}() is not supported on ${platform}${unbuilt}`),
        );
      }
    }
  };

  return { call, callNative };
}

/** What a signal's reason means for the host: a TimeoutError (AbortSignal.timeout) or any other abort. */
function reasonOf(reason: unknown): CancelReason {
  return (reason as { name?: unknown } | undefined)?.name === "TimeoutError" ? "timeout" : "abort";
}

/** The rejection for an aborted call: TIMEOUT for AbortSignal.timeout, else CANCELLED; the reason is the cause. */
function abortError(reason: unknown): AkanNativeError {
  if (reason instanceof AkanNativeError) return reason;
  const timeout = reasonOf(reason) === "timeout";
  const message = (reason as { message?: unknown } | undefined)?.message;
  return new AkanNativeError(
    timeout ? "TIMEOUT" : "CANCELLED",
    typeof message === "string" && message ? message : timeout ? "the call timed out" : "the call was aborted",
    { cause: reason },
  );
}

/** Settles with `work`, or rejects as soon as the signal fires (after `onAbort`, e.g. telling the host). */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal, onAbort?: (reason: CancelReason) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      onAbort?.(reasonOf(signal.reason));
      reject(abortError(signal.reason));
    };
    signal.addEventListener("abort", abort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

/**
 * Dev builds: why `value` would not survive the JSON trip to a native host, or null. JSON would
 * silently turn these into something else (a Date into a string, a Map into {}, NaN into null) or
 * throw (BigInt, a cycle). Plain objects, arrays, strings, finite numbers, booleans and null pass.
 */
export function cloneProblem(value: unknown, path: string, ancestors: object[] = []): string | null {
  switch (typeof value) {
    case "string":
    case "boolean":
    case "undefined":
      return null;
    case "number":
      return Number.isFinite(value) ? null : `${path} is ${value} (JSON has no such number)`;
    case "bigint":
      return `${path} is a BigInt (JSON has no such number)`;
    case "function":
    case "symbol":
      return `${path} is a ${typeof value}`;
  }
  if (value === null) return null;
  const object = value as object;
  if (ancestors.includes(object)) return `${path} refers back to itself (a cycle)`;
  const proto = Object.getPrototypeOf(object);
  if (!Array.isArray(object) && proto !== Object.prototype && proto !== null) {
    const name = (object as { constructor?: { name?: string } }).constructor?.name || "class instance";
    return `${path} is a ${name}: only plain objects, arrays, strings, numbers, booleans and null cross the bridge`;
  }
  ancestors.push(object);
  try {
    for (const [key, item] of Object.entries(object)) {
      const problem = cloneProblem(item, Array.isArray(object) ? `${path}[${key}]` : `${path}.${key}`, ancestors);
      if (problem) return problem;
    }
  } finally {
    ancestors.pop();
  }
  return null;
}
