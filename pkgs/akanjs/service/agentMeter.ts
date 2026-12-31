import { AsyncLocalStorage } from "node:async_hooks";
import type { PromiseOrObject } from "akanjs/base";
import { AbortSignals, Logger } from "akanjs/common";
import { Err } from "akanjs/dictionary";
import type { AgentTurnContext } from "./agentRelayPolicy";
import type { LlmTurnRequest, LlmUsage } from "./predefinedAdaptor/llm.adaptor";
import { LlmSpend } from "./predefinedAdaptor/llmSpend";

export type AgentTurnOutcome = "ok" | "failed" | "aborted";

export interface AgentUsageReport {
  account: unknown;
  turn: AgentTurnContext;
  model: string | null;
  /** On a failed or aborted turn, what the provider spent before it ended; zero where it spent nothing. */
  usage: LlmUsage;
  /**
   * Some of `usage` is the framework's estimate, not the provider's count: a stream cut short sends no counts of its
   * own, and some providers send none at all, so what was sent and written stands in for them, erring high.
   */
  estimated?: boolean;
  /** `aborted` is a turn whose caller went away before the answer, `failed` one the provider or the network ended. */
  outcome: AgentTurnOutcome;
}

export interface AgentQuotaCheck {
  account: unknown;
  turn: AgentTurnContext;
  /** What the request policy returned; absent when server code meters a turn without naming it. */
  request?: LlmTurnRequest;
}

export interface AgentMeterScope {
  turn?: AgentTurnContext;
  request?: LlmTurnRequest;
  signal?: AbortSignal;
}

export interface AgentMeteredAnswer {
  usage?: LlmUsage;
  /** Stands in for `usage` where the provider sent no counts. */
  estimate?: LlmUsage;
  model?: string;
}

export type AgentUsageHook = (report: AgentUsageReport) => PromiseOrObject<void>;
export type AgentQuotaHook = (check: AgentQuotaCheck) => PromiseOrObject<boolean>;

/** `account` is whatever the app's account middleware put on the call; the framework has no account model. */
export class AgentMeter {
  static #usage: AgentUsageHook | null = null;
  static #quota: AgentQuotaHook | null = null;
  static #serial: boolean = true;
  static usageTimeoutMs = 30_000;
  static quotaTimeoutMs = 30_000;
  static readonly #lanes = new Map<string, Promise<void>>();
  static #logger = new Logger("AgentMeter");
  static readonly #outsideCallers = AsyncLocalStorage.snapshot();

  /** `serial: false` lets one caller's turns run side by side again, each checking the quota on its own. */
  static use({
    usage,
    quota,
    serial,
  }: {
    usage?: AgentUsageHook | null;
    quota?: AgentQuotaHook | null;
    serial?: boolean;
  }) {
    if (usage !== undefined) AgentMeter.#usage = usage;
    if (quota !== undefined) AgentMeter.#quota = quota;
    if (serial !== undefined) AgentMeter.#serial = serial;
  }

  static turnOf(account: unknown, { headers, ip }: { headers?: Headers; ip?: string | null } = {}): AgentTurnContext {
    return { id: crypto.randomUUID(), headers: headers ?? new Headers(), account, ip: ip ?? null };
  }

  static async run<T extends AgentMeteredAnswer | null>(
    account: unknown,
    turn: () => Promise<T>,
    scope: AgentMeterScope = {},
  ) {
    const context = scope.turn ?? AgentMeter.turnOf(account);
    const check: AgentQuotaCheck = { account, turn: context, ...(scope.request ? { request: scope.request } : {}) };
    const quota = AgentMeter.#quota;
    if (!quota) return await AgentMeter.#spend(check, turn, scope.signal, () => undefined);
    const key = AgentMeter.#serial ? AgentMeter.#keyOf(account) : null;
    if (key === null) {
      await AgentMeter.#admit(quota, check, scope.signal);
      return await AgentMeter.#spend(check, turn, scope.signal, () => undefined);
    }
    //? One turn per caller until its usage is reported, or a burst sent together passes the quota before any is billed.
    const ahead = AgentMeter.#lanes.get(key);
    let open: () => void = () => undefined;
    const lane = new Promise<void>((resolve) => {
      open = resolve;
    });
    AgentMeter.#lanes.set(key, lane);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      if (AgentMeter.#lanes.get(key) === lane) AgentMeter.#lanes.delete(key);
      open();
    };
    try {
      if (ahead) await AbortSignals.race(ahead, scope.signal);
      await AgentMeter.#admit(quota, check, scope.signal);
    } catch (error) {
      //? A turn that left before its place came up still keeps those behind it from passing the one ahead.
      if (ahead) void ahead.then(release);
      else release();
      throw error;
    }
    return await AgentMeter.#spend(check, turn, scope.signal, release);
  }

  static async #admit(quota: AgentQuotaHook, check: AgentQuotaCheck, signal: AbortSignal | undefined) {
    signal?.throwIfAborted();
    const timeoutMs = AgentMeter.quotaTimeoutMs;
    const stalled = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      AgentMeter.#logger.warn(`agent quota hook has not settled in ${timeoutMs} ms; the turn is refused`);
      stalled.reject(new Err("base.error.gatewayTimeout", undefined, { statusCode: 504 }));
    }, timeoutMs);
    try {
      if (!(await AbortSignals.race(Promise.race([quota(check), stalled.promise]), signal)))
        throw new Err("agent.error.quotaExceeded");
    } finally {
      clearTimeout(timer);
    }
  }

  static async #spend<T extends AgentMeteredAnswer | null>(
    { account, turn: context }: AgentQuotaCheck,
    turn: () => Promise<T>,
    signal: AbortSignal | undefined,
    settled: () => void,
  ) {
    let result: T;
    try {
      result = await turn();
    } catch (error) {
      const outcome = signal?.aborted ? "aborted" : "failed";
      const report = () =>
        void LlmSpend.settled(error).then((spent) =>
          AgentMeter.#report(
            {
              account,
              turn: context,
              model: spent?.model ?? null,
              usage: spent?.usage ?? AgentMeter.#unspent(),
              ...(spent?.estimated ? { estimated: true } : {}),
              outcome,
            },
            settled,
          ),
        );
      //? The provider's counts may come long after its caller left, whose transaction is undone by then.
      if (outcome === "aborted") AgentMeter.#outsideCallers(report);
      else report();
      throw error;
    }
    AgentMeter.#report(
      {
        account,
        turn: context,
        model: result?.model ?? null,
        usage: result?.estimate ?? result?.usage ?? AgentMeter.#unspent(),
        ...(result?.estimate ? { estimated: true } : {}),
        outcome: "ok",
      },
      settled,
    );
    return result;
  }

  //? One per report: a hook that rewrites its report's usage in place must not bill the next turn with it.
  static #unspent(): LlmUsage {
    return { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  }

  static #report(report: AgentUsageReport, settled: () => void) {
    const hook = AgentMeter.#usage;
    if (!hook) {
      settled();
      return;
    }
    //* Never awaited: a slow or failing ledger must not cost the user a turn the provider already billed.
    const reported = Promise.resolve()
      .then(() => hook(report))
      .catch((error: unknown) =>
        AgentMeter.#logger.error(`agent usage hook failed: ${error instanceof Error ? error.message : String(error)}`),
      );
    const timeoutMs = AgentMeter.usageTimeoutMs;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stalled = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        AgentMeter.#logger.warn(
          `agent usage hook has not settled in ${timeoutMs} ms; the caller's next turn goes ahead`,
        );
        resolve();
      }, timeoutMs);
      timer.unref();
    });
    void Promise.race([reported, stalled]).finally(() => {
      clearTimeout(timer);
      settled();
    });
  }

  //? An anonymous caller names no one to queue behind, so its turns are not held for one another.
  static #keyOf(account: unknown): string | null {
    if (!account || typeof account !== "object") return null;
    const { id, sub, sid } = account as { id?: unknown; sub?: unknown; sid?: unknown };
    const claim = [id, sub, sid].find((value) => typeof value === "string" && value);
    return typeof claim === "string" ? claim : null;
  }
}
