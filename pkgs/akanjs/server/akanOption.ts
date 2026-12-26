import { AkanError, type BackendEnv, type PromiseOrObject } from "akanjs/base";
import type { Adaptor, AdaptorCls, AgentAccountResolver, LiveRoomLimitSetting, LlmOption } from "akanjs/service";
import type {
  AgentQuotaHook,
  AgentRequestPolicy,
  AgentUsageHook,
  CrossSiteOption,
  ErrorReporter,
  GuardCls,
  MiddlewareCls,
  RateLimitSetting,
} from "akanjs/signal";
import type { ClientReportSetting } from "./clientErrorReport";
import type { HostedAppsOption } from "./hosted/hostedApps";
import type { McpServerOption } from "./mcp/mcpServerOption";
import type { WebProxyRegistration } from "./proxy";
import { HostBasePathWebProxy, LocaleWebProxy } from "./proxy";
import type { SessionRefreshHook } from "./sessionRefresh";
import type { CsrHeadHook } from "./web/csrHead";

export interface AdaptorOverride {
  role: AdaptorCls;
  adaptor: AdaptorCls;
}

export class AkanOption<Env extends BackendEnv = BackendEnv> {
  readonly #getUses: ((env: Env) => Record<string, PromiseOrObject<unknown>>)[] = [];
  readonly #middlewares: MiddlewareCls[] = [];
  readonly #adaptorOverrides: AdaptorOverride[] = [];
  readonly #webProxies: WebProxyRegistration[] = [];
  readonly #getLlms: ((env: Env) => LlmOption)[] = [];
  readonly #envTransforms: ((env: Env) => Env)[] = [];
  readonly #hostedApps: HostedAppsOption[] = [];
  #getMcp: ((env: Env) => boolean | McpServerOption) | undefined;
  #agentAccess: GuardCls | GuardCls[] | null | undefined;
  #agentRequestPolicy: AgentRequestPolicy | null | undefined;
  #agentUsage: AgentUsageHook | null | undefined;
  #agentQuota: AgentQuotaHook | null | undefined;
  #agentAccountResolver: AgentAccountResolver | null | undefined;
  #crossSite: CrossSiteOption | undefined;
  #getRateLimit: ((env: Env) => RateLimitSetting | false) | undefined;
  #liveRoomLimit: LiveRoomLimitSetting | undefined;
  #errorReporter: ErrorReporter | null | undefined;
  #clientReport: ClientReportSetting | boolean | undefined;
  readonly #page: { sessionRefresh?: SessionRefreshHook | null; csrHead?: CsrHeadHook | null } = {};
  use(fnOrObject: ((env: Env) => Record<string, PromiseOrObject<unknown>>) | Record<string, PromiseOrObject<unknown>>) {
    if (typeof fnOrObject === "function")
      this.#getUses.push(fnOrObject as (env: Env) => Record<string, PromiseOrObject<unknown>>);
    else this.#getUses.push(() => fnOrObject);
    return this;
  }
  applyMiddleware(...middlewares: MiddlewareCls[]) {
    this.#middlewares.push(...middlewares);
    return this;
  }
  /** Rebinds a predefined adaptor role (e.g. `LlmAdaptorRole`) to the app's own implementation. Last writer wins. */
  applyAdaptor<T extends Adaptor>(role: AdaptorCls<T>, adaptor: AdaptorCls<T>) {
    this.#adaptorOverrides.push({ role: role as AdaptorCls, adaptor: adaptor as AdaptorCls });
    return this;
  }
  applyWebProxy(...proxies: WebProxyRegistration[]) {
    this.#webProxies.push(...proxies);
    return this;
  }
  /**
   * Serves other built apps under a path of this server: each starts on its first request as a process of its own,
   * gets every request and socket under `<path>/<name>` with that prefix removed, and stops once idle.
   */
  hostApps(option: HostedAppsOption) {
    this.#hostedApps.push(option);
    return this;
  }
  /** Merged over the `AKAN_MCP_*` env and under the constructor option; the app's `option.ts` wins over its libs'. */
  setMcp(mcpOrFn: boolean | McpServerOption | ((env: Env) => boolean | McpServerOption) = true) {
    this.#getMcp = typeof mcpOrFn === "function" ? mcpOrFn : () => mcpOrFn;
    return this;
  }
  /** Guards for the `runAgentTurn` relay: with none every call is refused, several are ANDed, `null` clears a lib's. */
  setAgentAccess(guards: GuardCls | GuardCls[] | null) {
    this.#agentAccess = guards;
    return this;
  }
  /**
   * Sees each relayed turn after the access guard, before the quota and the model, and returns the request to send: a
   * server-fixed lead to `instructions`, an allowlist of tools, caps. A thrown `Err` refuses it; `null` clears a lib's.
   */
  setAgentRequestPolicy(policy: AgentRequestPolicy | null) {
    this.#agentRequestPolicy = policy;
    return this;
  }
  /** Called once per relayed turn the quota passed, failed and aborted ones included; `null` clears a lib's. */
  setAgentUsage(hook: AgentUsageHook | null) {
    this.#agentUsage = hook;
    return this;
  }
  /**
   * Asked before a turn spends the key; `false` refuses it with `agent.error.quotaExceeded`, and no answer within
   * 30 seconds with `base.error.gatewayTimeout`.
   */
  setAgentQuota(hook: AgentQuotaHook | null) {
    this.#agentQuota = hook;
    return this;
  }
  /**
   * Turns a stored principal into the account an `agentService.loop` run acts as, at its start and before each
   * round; `null` ends the run as `"unauthorized"`. A principal is server-stored, never client input.
   */
  setAgentAccountResolver(resolver: AgentAccountResolver | null) {
    this.#agentAccountResolver = resolver;
    return this;
  }
  /** Extra origins that may drive a mutation beyond the serving one and native shells; the gate is on by default. */
  setCrossSite(crossSite: CrossSiteOption) {
    this.#crossSite = crossSite;
    return this;
  }
  /**
   * Endpoint budgets: a default for endpoints that declare none, overrides by endpoint key, and who `by: "account"`
   * counts. Merged in mount order, the app's last; `AKAN_RATE_LIMIT=off` still turns them all off.
   */
  setRateLimit(settingOrFn: RateLimitSetting | false | ((env: Env) => RateLimitSetting | false)) {
    this.#getRateLimit = typeof settingOrFn === "function" ? settingOrFn : () => settingOrFn;
    return this;
  }
  /**
   * Rooms one websocket may hold (256 unless named), one caller across its sockets on a server (2,000), and live rooms
   * every write to one model evaluates on a server (50,000), past which a subscribe is refused with 429
   * `liveRoomLimit`. Merged in mount order, the app's last; `AKAN_LIVE_ROOMS_PER_SOCKET`, `AKAN_LIVE_ROOMS_PER_CALLER`
   * and `AKAN_LIVE_ROOMS_PER_MODEL` win over them.
   */
  setLiveRoomLimit(setting: LiveRoomLimitSetting) {
    this.#liveRoomLimit = setting;
    return this;
  }
  /**
   * Runs before a page or RSC navigation renders, with the request as the browser sent it, and returns `Set-Cookie`
   * values (or none). The render reads the cookies they set and the response carries them, so a session whose access
   * token expired is renewed before a guard sees it. The app's wins over its libs'; `null` clears a lib's.
   */
  setSessionRefresh(hook: SessionRefreshHook | null) {
    this.#page.sessionRefresh = hook;
    return this;
  }
  /**
   * Gets each server 5xx, failed run of an internal, render error, uncaught exception and unhandled rejection of a
   * server process, and each browser report `setClientReport` lets in, once, after the response. A failing reporter is
   * logged once and changes nothing else. The app's wins over its libs'; `null` clears a lib's.
   */
  setErrorReporter(reporter: ErrorReporter | null) {
    this.#errorReporter = reporter;
    return this;
  }
  /**
   * Opens `/_akan/client-report`, where a page's script sends the errors its browser hit, and makes the page send them:
   * `sampleRate` of page views (1), requests per address (10) and reports per server (120) a minute. Off unless set;
   * `false` turns a lib's off, and the app's wins.
   */
  setClientReport(setting: ClientReportSetting | boolean = true) {
    this.#clientReport = setting;
    return this;
  }
  /**
   * Names the title, meta tags and canonical link of the CSR document a server with SSR off answers a page path with,
   * so a link preview or a crawler reads them without a render; a `Response` answers the request instead, such as a
   * 404 for a page taken down. A hook that throws is logged and the built document goes out. The app's wins over its
   * libs'; `null` clears a lib's.
   */
  setCsrHead(hook: CsrHeadHook | null) {
    this.#page.csrHead = hook;
    return this;
  }
  /** Injected into the `LlmAdaptorRole` adaptor as the `llmOption` use; merged in mount order, the app's last. */
  setLlm<Option extends LlmOption>(llmOrFn: Option | ((env: Env) => Option)) {
    if (typeof llmOrFn === "function") this.#getLlms.push(llmOrFn);
    else this.#getLlms.push(() => llmOrFn);
    return this;
  }
  /**
   * Rewrites the server env once, when the server is built and before any option, injection or lib reads it; libs in
   * mount order, the app's last. Gets a copy, so the imported env module is left as it was.
   */
  transformEnv(fn: (env: Env) => Env) {
    this.#envTransforms.push(fn);
    return this;
  }
  resolveEnv(env: Env): Env {
    if (!this.#envTransforms.length) return env;
    return this.#envTransforms.reduce((current, fn) => {
      const next = fn(current);
      if (!next || typeof next !== "object")
        throw new AkanError(
          "invalidConfig",
          `transformEnv must return the env object, and one returned ${next === null ? "null" : typeof next}`,
        );
      return next;
    }, AkanOption.#copyPlain(env));
  }
  /** Every entry in declaration order, duplicates kept: the boot stage rejects a key claimed twice. */
  getUses(env: Env): [string, PromiseOrObject<unknown>][] {
    return this.#getUses.flatMap((fn) => Object.entries(fn(env)));
  }
  getMiddlewares(): MiddlewareCls[] {
    return this.#middlewares;
  }
  getAdaptorOverrides(): AdaptorOverride[] {
    return this.#adaptorOverrides;
  }
  getWebProxies(): WebProxyRegistration[] {
    return this.#webProxies;
  }
  getHostedApps(): HostedAppsOption[] {
    return this.#hostedApps;
  }
  getMcp(env: Env): boolean | McpServerOption | undefined {
    return this.#getMcp?.(env);
  }
  getAgentAccess(): GuardCls | GuardCls[] | null | undefined {
    return this.#agentAccess;
  }
  getAgentRequestPolicy(): AgentRequestPolicy | null | undefined {
    return this.#agentRequestPolicy;
  }
  getAgentUsage(): AgentUsageHook | null | undefined {
    return this.#agentUsage;
  }
  getAgentQuota(): AgentQuotaHook | null | undefined {
    return this.#agentQuota;
  }
  getAgentAccountResolver(): AgentAccountResolver | null | undefined {
    return this.#agentAccountResolver;
  }
  getCrossSite(): CrossSiteOption | undefined {
    return this.#crossSite;
  }
  getRateLimit(env: Env): RateLimitSetting | false | undefined {
    return this.#getRateLimit?.(env);
  }
  getLiveRoomLimit(): LiveRoomLimitSetting | undefined {
    return this.#liveRoomLimit;
  }
  getSessionRefresh(): SessionRefreshHook | null | undefined {
    return this.#page.sessionRefresh;
  }
  getErrorReporter(): ErrorReporter | null | undefined {
    return this.#errorReporter;
  }
  getCsrHead(): CsrHeadHook | null | undefined {
    return this.#page.csrHead;
  }
  getClientReport(): ClientReportSetting | boolean | undefined {
    return this.#clientReport;
  }
  getLlm(env: Env): LlmOption {
    return Object.assign({}, ...this.#getLlms.map((fn) => fn(env)));
  }
  //? Not structuredClone, which throws on a function the env holds: a function or class instance stays shared.
  static #copyPlain<T>(value: T): T {
    if (Array.isArray(value)) return value.map((item) => AkanOption.#copyPlain(item)) as T;
    if (!value || typeof value !== "object") return value;
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, AkanOption.#copyPlain(item)])) as T;
  }
}

/** @internal */
export function createDefaultAkanOption() {
  return new AkanOption().applyWebProxy(LocaleWebProxy, HostBasePathWebProxy);
}
