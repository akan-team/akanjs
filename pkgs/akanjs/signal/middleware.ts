import type { BackendEnv, Cls, PromiseOrObject } from "akanjs/base";
import { Logger } from "akanjs/common";
import { timerMs } from "../common/timerMs";
import { CallEnd } from "../service/callEnd";
import { ByIdRead } from "./byIdRead";
import { ByteStreamAnswer } from "./byteStreamAnswer";
import { EndpointErrorContract } from "./endpointErrorContract";
import { Exception, isExceptionLike } from "./exception";
import { OverdueCall } from "./overdueCall";
import type { SignalContext } from "./signalContext";
import { SignalFailure } from "./SignalFailure";
import { reportedTraceOf } from "./trace";

export interface Middleware<Env extends BackendEnv = BackendEnv> {
  use(env: Env): PromiseOrObject<(context: SignalContext, next: () => Promise<unknown>) => PromiseOrObject<unknown>>;
}

export interface MiddlewareStatics {
  readonly refName: string;
  /**
   * Declared on a class whose handler returns `await next()` as it came, never reading or replacing it. A list may then
   * be answered straight from its rows, which `next()` hands on in a form only the framework reads.
   */
  readonly passesAnswer?: boolean;
}
export type MiddlewareCls = Cls<Middleware, MiddlewareStatics>;

export const middleware = (refName: string) => {
  return class Middleware {
    static refName = refName;
    async use(env: BackendEnv) {
      return async (context: SignalContext, next: () => Promise<unknown>) => {
        return await next();
      };
    }
  };
};

export class Logging extends middleware("logging") {
  static readonly passesAnswer = true;
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const start = Date.now();
      // Registered by default, so the messages are only built when `debug` is on; re-read per call for `setLevel`.
      const debug = Logger.shouldLog("debug");
      if (debug) context.adaptor.logger.debug(`Before ${context.endpointInfo.type}-${context.key} / ${start}`);
      try {
        const result = await next();
        if (debug) {
          context.adaptor.logger.debug(`After ${context.endpointInfo.type}-${context.key} / ${Date.now() - start}ms`);
        }
        return result;
      } catch (error) {
        //? A body the caller could not deliver is its own 400, unlogged as when the body was read before the chain.
        if (context.isBodyReadFailure(error)) throw error;
        const status = SignalFailure.statusOf(error);
        //? `SignalContext.run` writes a 5xx once, with its type and stack; a line here would be its second record.
        if (status >= 500) throw error;
        const cause = error instanceof Error && error.cause !== undefined ? ` (cause: ${String(error.cause)})` : "";
        const line = `Error ${context.endpointInfo.type}-${context.key} / ${Date.now() - start}ms: ${String(error)}${cause}`;
        // A refused flood would write a line per call; `EndpointRateLimit` already warned once for the endpoint.
        //? A declared error is an answer the endpoint documents, so probes of a public one must not reach error alerts.
        if (
          status === 429 ||
          ByIdRead.missed(context, error) ||
          (isExceptionLike(error) && EndpointErrorContract.promised(context.endpointInfo, error))
        ) {
          if (debug) context.adaptor.logger.debug(line);
        } else context.adaptor.logger.warn(line);
        throw error;
      }
    };
  }
}

// Registered by default, so only an endpoint that declared a `timeout` is bounded.
// XXX losing the race does not cancel the work: `next()` keeps running, so a handler that writes still writes, and
// `OverdueCall` tells how it ended. Only a `ByteStream` source is cancelled, and one that sent its first byte is past
// the deadline for good.
export class Timeout extends middleware("timeout") {
  static readonly passesAnswer = true;
  override async use() {
    return async (context: SignalContext, next: () => Promise<unknown>) => {
      const timeout = context.endpointInfo.signalOption.timeout;
      if (!timeout || !Number.isFinite(timeout) || timeout <= 0) return await next();
      const start = performance.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;
      const deadline = new AbortController();
      const running = CallEnd.within(() => deadline.signal, next);
      try {
        return await Promise.race([
          running,
          // A dictionary key, the same answer the client gives when its own budget runs out.
          new Promise((_, reject) => {
            //? Off the clock while a deferred body uploads: that runs at the caller's pace, not the handler's.
            const expire = () => {
              if (settled) return;
              const { ms, pending } = context.bodyReadTime;
              if (pending) return void pending.then(expire);
              const left = start + timeout + ms - performance.now();
              if (left > 0) timer = setTimeout(expire, timerMs(left));
              else {
                const late = new Exception(504, "base.error.gatewayTimeout");
                reject(late);
                deadline.abort(late);
                ByteStreamAnswer.abandon(context, late);
                Timeout.#follow(context, running, late);
              }
            };
            timer = setTimeout(expire, timerMs(timeout));
          }),
        ]);
      } finally {
        settled = true;
        clearTimeout(timer);
      }
    };
  }

  static #follow(context: SignalContext, running: Promise<unknown>, answer: Exception) {
    const { type } = context.endpointInfo;
    const endpoint = `${type}:${context.key}`;
    OverdueCall.follow(running, {
      name: context.adaptor.logger.name ?? "App",
      call: `${type}-${context.key}`,
      answer,
      reportOf: (status) => (status >= 500 ? { source: "server", ...reportedTraceOf(), endpoint } : null),
    });
  }
}
