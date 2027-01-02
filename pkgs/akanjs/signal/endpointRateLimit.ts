import { addressBlockOf, Logger } from "akanjs/common";
import { CacheAdaptorRole, type LiveRegistry, type RateCounter, RateLimiter } from "akanjs/service";
import { ownFieldsKey } from "../common/ownFieldsAsk";
import { carriedClientIps } from "./carriedClientIps";
import type { EndpointInfo } from "./endpointInfo";
import { Exception } from "./exception";
import { OwnFieldsAnswer } from "./ownFieldsAnswer";
import type { SignalContext } from "./signalContext";

export interface RateLimitBudget {
  calls: number;
  /** 60_000 when unset. */
  windowMs?: number;
  /**
   * `ip` (default) counts the caller's address, an IPv6 one by its /64, and an in-process agent call that names none
   * by `accountKey(account)`; `account` counts `accountKey(account)`, else the address.
   */
  by?: "ip" | "account";
}

export interface RateLimitSetting {
  /** `false` lets every budget stand aside, as for a deployment rate-limited at its edge. */
  enabled?: boolean;
  /** The budget of every endpoint that declares none; unset leaves those unlimited. */
  budget?: RateLimitBudget;
  /** By endpoint key, over what the endpoint declares (a lib's included); `false` exempts it. */
  endpoints?: { [key: string]: Partial<RateLimitBudget> | false };
  /** Who `by: "account"` counts; nothing returned counts the caller's address instead. */
  accountKey?: (account: unknown) => string | null | undefined;
  /** Subscribe frames, over every pubsub endpoint, per websocket and per caller; `false` lifts one or both. */
  subscribe?: SubscribeRateSetting | false;
}

export interface SubscribeRateSetting {
  perSocket?: Omit<RateLimitBudget, "by"> | false;
  /** Counted by `accountKey(account)`, else the caller's address, across every socket and replica. */
  perCaller?: Omit<RateLimitBudget, "by"> | false;
}

type ResolvedBudget = Required<RateLimitBudget>;
type WindowBudget = Omit<ResolvedBudget, "by">;

/** @internal */
export class EndpointRateLimit {
  static readonly #logger = new Logger("EndpointRateLimit");
  static readonly #defaultWindowMs = 60_000;
  static #enabled: boolean | undefined;
  static #budget: RateLimitBudget | null = null;
  static #endpoints: NonNullable<RateLimitSetting["endpoints"]> = {};
  static #accountKey: NonNullable<RateLimitSetting["accountKey"]> = (account) => EndpointRateLimit.#claimOf(account);
  static readonly #limiters = new WeakMap<object, RateLimiter>();
  static #localLimiter: RateLimiter | null = null;
  static readonly #warned = new Set<string>();
  //? A reconnect resubscribes every room the socket held in one burst, and a socket holds at most 256 rooms.
  static readonly defaultSubscribePerSocket: WindowBudget = { calls: 1_000, windowMs: 60_000 };
  //? Ten sockets' worth: a caller's tabs and devices all resubscribe at once after a server restart.
  static readonly defaultSubscribePerCaller: WindowBudget = { calls: 10_000, windowMs: 60_000 };
  static #subscribe: SubscribeRateSetting = {};
  static #socketLimiter: RateLimiter | null = null;
  static readonly #socketIds = new WeakMap<object, number>();
  static #socketCount = 0;

  /** Merges over what an earlier call set, so libs configure in mount order and the app's `option.ts` goes last. */
  static configure(setting: RateLimitSetting | false) {
    if (setting === false) {
      EndpointRateLimit.#enabled = false;
      return;
    }
    if (setting.enabled !== undefined) EndpointRateLimit.#enabled = setting.enabled;
    if (setting.budget) EndpointRateLimit.#budget = setting.budget;
    if (setting.endpoints) EndpointRateLimit.#endpoints = { ...EndpointRateLimit.#endpoints, ...setting.endpoints };
    if (setting.accountKey) EndpointRateLimit.#accountKey = setting.accountKey;
    if (setting.subscribe === false) EndpointRateLimit.#subscribe = { perSocket: false, perCaller: false };
    else if (setting.subscribe)
      EndpointRateLimit.#subscribe = { ...EndpointRateLimit.#subscribe, ...setting.subscribe };
  }

  /**
   * `off` wins over the code, `on` turns budgets on in a local environment, and `<calls>[/<seconds>]` is the default
   * budget wherever the code names none. Unset, budgets apply everywhere but `local`.
   */
  static applyEnv(value: string | undefined, environment: string) {
    const raw = value?.trim().toLowerCase() ?? "";
    if (raw === "off" || raw === "false" || raw === "0") {
      EndpointRateLimit.#enabled = false;
      return;
    }
    const [calls, seconds] = raw.split("/").map((part) => Number(part));
    const budget = Number.isInteger(calls) && calls > 0 ? { calls, windowMs: (seconds || 60) * 1000 } : null;
    if (budget && !EndpointRateLimit.#budget) EndpointRateLimit.#budget = budget;
    const switchedOn = raw === "on" || raw === "true" || raw === "1" || !!budget;
    EndpointRateLimit.#enabled ??= switchedOn || environment !== "local";
  }

  static reset() {
    EndpointRateLimit.#enabled = undefined;
    EndpointRateLimit.#budget = null;
    EndpointRateLimit.#endpoints = {};
    EndpointRateLimit.#accountKey = (account) => EndpointRateLimit.#claimOf(account);
    EndpointRateLimit.#localLimiter = null;
    EndpointRateLimit.#warned.clear();
    EndpointRateLimit.#subscribe = {};
    EndpointRateLimit.#socketLimiter = null;
  }

  static subscribeBudgetOf(per: keyof SubscribeRateSetting): WindowBudget | null {
    if (EndpointRateLimit.#enabled === false) return null;
    const setting = EndpointRateLimit.#subscribe[per];
    if (setting === false) return null;
    const fallback =
      per === "perSocket" ? EndpointRateLimit.defaultSubscribePerSocket : EndpointRateLimit.defaultSubscribePerCaller;
    const calls = Math.floor(Number(setting?.calls ?? fallback.calls));
    const windowMs = Math.floor(Number(setting?.windowMs ?? fallback.windowMs));
    return {
      calls: calls >= 1 ? calls : fallback.calls,
      windowMs: windowMs >= 1 ? windowMs : EndpointRateLimit.#defaultWindowMs,
    };
  }

  static budgetOf(key: string, endpointInfo: EndpointInfo): ResolvedBudget | null {
    if (EndpointRateLimit.#enabled === false) return null;
    const override = EndpointRateLimit.#endpoints[key];
    if (override === false) return null;
    const declared = endpointInfo.signalOption.rateLimit;
    const base = declared === false ? null : (declared ?? EndpointRateLimit.#budget);
    const merged = override ? { ...base, ...override } : base;
    const calls = Math.floor(Number(merged?.calls));
    if (!merged || !(calls >= 1)) return null;
    const windowMs = Math.floor(Number(merged.windowMs ?? EndpointRateLimit.#defaultWindowMs));
    return {
      calls,
      windowMs: windowMs >= 1 ? windowMs : EndpointRateLimit.#defaultWindowMs,
      by: merged.by === "account" ? "account" : "ip",
    };
  }

  /**
   * `ip` runs before the request body is read; `account` after the middlewares resolved the caller. What open pages
   * ask of their reader's own fields of a live list is counted apart, so that it refuses nobody the list.
   */
  static admit(context: SignalContext, phase: "ip" | "account", live?: LiveRegistry): Promise<void> | undefined {
    if (context.transport === "http" && carriedClientIps.get(context.getHttpContext().req)?.isCounted) return;
    const subscribing =
      context.transport === "websocket" && context.getWebSocketContext().eventType === "subscribe"
        ? EndpointRateLimit.subscribeBudgetOf(phase === "ip" ? "perSocket" : "perCaller")
        : null;
    const budget = EndpointRateLimit.budgetOf(context.key, context.endpointInfo);
    const own = budget?.by === phase ? budget : null;
    if (!subscribing) {
      const asksOwnFields = !!own && !!live && OwnFieldsAnswer.isAskedIn(context, live);
      return own ? EndpointRateLimit.#consume(context, phase, own, asksOwnFields) : undefined;
    }
    return EndpointRateLimit.#consumeSubscribe(context, phase, subscribing).then(async () => {
      if (own) await EndpointRateLimit.#consume(context, phase, own);
    });
  }

  //? The socket is counted before the arguments are read, the caller once the middlewares resolved the account.
  static async #consumeSubscribe(context: SignalContext, phase: "ip" | "account", budget: WindowBudget) {
    const per = phase === "ip" ? "socket" : "caller";
    const caller = phase === "ip" ? null : EndpointRateLimit.callerOf(context);
    if (phase === "account" && !caller) return;
    const verdict =
      phase === "ip"
        ? await EndpointRateLimit.#socketLimiterOf().consume(EndpointRateLimit.#socketOf(context), budget)
        : await EndpointRateLimit.#limiterOf(context).consume(`subscribe:${caller}`, budget);
    if (verdict.ok) return;
    EndpointRateLimit.#warnOnce(
      `refused:subscribe:${per}`,
      `A ${per} went over its budget of ${budget.calls} subscribes / ${Math.round(budget.windowMs / 1000)}s (first on "${context.key}"); later refusals are not logged.`,
    );
    throw new Exception(429, "base.error.tooManyRequests", undefined, {
      seconds: Math.max(1, Math.ceil(verdict.retryAfterMs / 1000)),
    });
  }

  //? Unlike an endpoint budget, an unknown address is not pooled: every anonymous socket behind a proxy that records
  //? no address would share one budget, and the socket budget still bounds each of them.
  static callerOf(context: SignalContext) {
    return EndpointRateLimit.#accountOf(context) ?? EndpointRateLimit.#addressOf(context);
  }

  static #addressOf(context: SignalContext) {
    const ip = context.getClientIp();
    return ip ? `ip:${addressBlockOf(ip)}` : null;
  }

  static #socketOf(context: SignalContext) {
    const { ws } = context.getWebSocketContext();
    let id = EndpointRateLimit.#socketIds.get(ws);
    if (id === undefined) {
      id = ++EndpointRateLimit.#socketCount;
      EndpointRateLimit.#socketIds.set(ws, id);
    }
    return `socket:${id}`;
  }

  static #socketLimiterOf() {
    EndpointRateLimit.#socketLimiter ??= new RateLimiter(null, { topic: "subscribeRate" });
    return EndpointRateLimit.#socketLimiter;
  }

  static async #consume(
    context: SignalContext,
    phase: "ip" | "account",
    budget: ResolvedBudget,
    asksOwnFields = false,
  ) {
    const caller =
      (phase === "account" ? EndpointRateLimit.#accountOf(context) : null) ?? EndpointRateLimit.#ipOf(context);
    const counted = asksOwnFields ? `${context.key}:${ownFieldsKey}` : context.key;
    const verdict = await EndpointRateLimit.#limiterOf(context).consume(`${counted}:${caller}`, budget);
    if (verdict.ok) return;
    EndpointRateLimit.#warnOnce(
      `refused:${counted}`,
      `"${context.key}"${asksOwnFields ? ", asked for its reader's own fields alone," : ""} refused a caller over its budget of ${budget.calls} calls / ${Math.round(budget.windowMs / 1000)}s by ${budget.by}; later refusals are not logged.`,
    );
    throw new Exception(429, "base.error.tooManyRequests", undefined, {
      seconds: Math.max(1, Math.ceil(verdict.retryAfterMs / 1000)),
    });
  }

  static #accountOf(context: SignalContext) {
    return EndpointRateLimit.#keyOf(context.get("account"));
  }

  static #keyOf(account: unknown) {
    const key = EndpointRateLimit.#accountKey(account);
    return typeof key === "string" && key ? `account:${key}` : null;
  }

  // Fail closed: callers whose address is unknown share one budget rather than each getting a fresh one.
  static #ipOf(context: SignalContext) {
    const address = EndpointRateLimit.#addressOf(context);
    if (address) return address;
    const agent = context.transport === "http" ? carriedClientIps.get(context.getHttpContext().req)?.agent : undefined;
    if (agent) {
      const account = EndpointRateLimit.#keyOf(agent.account);
      if (account) return account;
      EndpointRateLimit.#warnOnce(
        "unknown-agent",
        `An in-process agent call (first on "${context.key}") named no \`ip\`, and its account has no key to count it by, so every such call shares one rate limit budget.`,
      );
      return "ip:unknown";
    }
    EndpointRateLimit.#warnOnce(
      "unknown-ip",
      `Rate limit cannot resolve the caller's address (first on "${context.key}"), so every such caller shares one budget. Check that the proxy in front records X-Real-IP or X-Forwarded-For and is trusted (AKAN_TRUSTED_PROXIES).`,
    );
    return "ip:unknown";
  }

  static #limiterOf(context: SignalContext) {
    const cache = EndpointRateLimit.#cacheOf(context);
    if (!cache) {
      EndpointRateLimit.#localLimiter ??= new RateLimiter(null, { topic: "endpointRate" });
      return EndpointRateLimit.#localLimiter;
    }
    const found = EndpointRateLimit.#limiters.get(cache);
    if (found) return found;
    const limiter = new RateLimiter(cache, { topic: "endpointRate" });
    EndpointRateLimit.#limiters.set(cache, limiter);
    return limiter;
  }

  static #cacheOf(context: SignalContext): (RateCounter & object) | null {
    try {
      return context.getAdaptor(CacheAdaptorRole) as unknown as RateCounter & object;
    } catch {
      return null;
    }
  }

  static #claimOf(account: unknown) {
    if (!account || typeof account !== "object") return null;
    const { id, sub, sid } = account as { id?: unknown; sub?: unknown; sid?: unknown };
    const claim = [id, sub, sid].find((value) => typeof value === "string" && value);
    return typeof claim === "string" ? claim : null;
  }

  static #warnOnce(key: string, message: string) {
    if (EndpointRateLimit.#warned.has(key)) return;
    EndpointRateLimit.#warned.add(key);
    EndpointRateLimit.#logger.warn(message);
  }
}
