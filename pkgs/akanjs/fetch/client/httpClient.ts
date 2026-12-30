import { getEnv } from "akanjs/base";
import {
  AbortSignals,
  Backoff,
  isRecord,
  LineReturn,
  Logger,
  type RetryPolicy,
  sessionTokenContract,
} from "akanjs/common";
import type { HttpMutationMethod, SerializedArg } from "akanjs/signal";
import { appBuildContract } from "../../common/appBuild";
import { TraceContext } from "../../common/TraceContext";
import { liveReadHeader } from "../../common/websocketContract";
import { EarlyReadsSlot } from "./earlyReads";
import { FetchClientError } from "./fetchClientError";
import { keepBody } from "./keptBodies";
import { LiveReads } from "./liveReads";
import { PageCall } from "./pageCall";
import {
  type ErrorConstructor,
  type ErrorResponsePayload,
  type RestoredError,
  restoreRemoteError,
} from "./remoteError";
import { DEFAULT_TIMEOUT_MS, DEFAULT_TRY_TIMEOUT_MS, ownCallHeaders, sendCall } from "./requestScope";
import { shellAppBuild } from "./shellAppBuild";
import { unansweredRead } from "./unansweredRead";

export interface HttpClientOptions {
  headers?: Record<string, string>;
  /** Milliseconds before the request is abandoned; `false` waits as long as the browser will. */
  timeout?: number | false;
}

interface FetchOptions extends Pick<HttpClientOptions, "headers" | "timeout"> {
  baseUrl?: string;
  /** Over the client's default; `false` sends once. */
  retry?: RetryPolicy | false;
  /** The endpoint's own `timeout`, before which none of its answers is late. */
  declaredTimeout?: number;
  idempotencyKey?: string;
  /** Goes on once the page is gone; a query ignores it. */
  keepalive?: boolean;
  signal?: AbortSignal;
}

interface BodyReading {
  signal?: AbortSignal;
  isMutation: boolean;
  /** Called at the head and at each part of the body, by a query whose silent answer another try replaces. */
  heard?: () => void;
}

interface SentRequest {
  method: HttpMutationMethod;
  body: FormData | Record<string, unknown>;
}

const transportErrorKeyMap = {
  408: "base.error.gatewayTimeout",
  413: "base.error.payloadTooLarge",
  429: "base.error.tooManyRequests",
  502: "base.error.serverUnavailable",
  503: "base.error.serverUnavailable",
  504: "base.error.gatewayTimeout",
} as const;

const serverUnreachableKey = "base.error.serverUnreachable";
//* What a later try can change: no answer, a restart, a slow upstream, a rate limit, or the same key still running.
const retryableKeys = new Set([
  serverUnreachableKey,
  "base.error.serverUnavailable",
  "base.error.gatewayTimeout",
  "base.error.tooManyRequests",
  "base.error.idempotencyInFlight",
]);
const isRateLimited = (error: unknown) => (error as RestoredError | undefined)?.error === "base.error.tooManyRequests";
const unexpectedResponseKey = "base.error.unexpectedResponse";
const dictionaryErrorKey = /^\w+\.error\./;
const transportDetailLimit = 200;
//* A timer set past 2^31 - 1 ms fires at once.
const maxTimerMs = 0x7fffffff;
const defaultAttempts = 4;
const reachTimeoutMs = 5_000;
//? An endpoint that declares a longer `timeout` is slow to begin its answer, never to go on with one.
const bodySilenceMs = DEFAULT_TRY_TIMEOUT_MS;
const isSentTo = (server: string, { baseUrl }: FetchOptions): boolean => {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).origin === new URL(server).origin;
  } catch {
    return true;
  }
};
export class HttpClient {
  static readonly #logger = /* @__PURE__ */ new Logger("HttpClient");
  readonly baseUrl: string;
  #headers: Record<string, string>;
  #timeout?: number | false;
  #retry: RetryPolicy | false = false;
  readonly #sent = new AbortController();
  constructor(baseUrl: string, options: HttpClientOptions = {}) {
    this.baseUrl = baseUrl;
    this.#headers = options.headers ?? {};
    this.#timeout = options.timeout;
    PageCall.begin(baseUrl);
  }
  /** Abandons every request this client has out, and refuses each one it is asked for after. */
  abort(reason?: unknown) {
    this.#sent.abort(reason);
  }
  //? A call aimed at another server by name has nothing to do with the one the app leaves: a sign-in there goes on.
  #leftSignal(options: FetchOptions): AbortSignal | null {
    return isSentTo(this.baseUrl, options) ? this.#sent.signal : null;
  }
  /** The budget every call that names none takes. `false` waits as long as the runtime will. */
  setTimeout(timeout?: number | false) {
    this.#timeout = timeout;
  }
  get timeout(): number | false | undefined {
    return this.#timeout;
  }
  /** What every call that names no `retry` of its own does; `false`, the default, sends once. */
  setRetry(retry: RetryPolicy | false) {
    this.#retry = retry;
  }
  get retry(): RetryPolicy | false {
    return this.#retry;
  }
  static traceHeaders(): Record<string, string> {
    const traceparent = TraceContext.outbound();
    return traceparent ? { traceparent } : {};
  }
  static callerHeaders(ownOrigin: boolean, origin?: string): Record<string, string> {
    const asksForTokens = ownOrigin && !HttpClient.#isServerRenderedPage();
    return {
      ...HttpClient.traceHeaders(),
      ...ownCallHeaders(origin),
      ...(asksForTokens ? sessionTokenContract.makeHeaders() : {}),
    };
  }
  static #isServerRenderedPage() {
    try {
      const env = getEnv();
      return env.side === "client" && env.renderMode !== "csr";
    } catch {
      // A standalone client runs without Akan public env, so it is no page of this server.
      return false;
    }
  }
  #resolveUrl(url: string, options: FetchOptions) {
    return `${(options.baseUrl ?? this.baseUrl).replace(/\/$/, "")}${url}`;
  }
  // Without `Accept: application/json` a proxy takes this call for a navigation and answers with its own HTML page.
  #makeHeaders(headers: Record<string, string>, options: FetchOptions) {
    const named = { Accept: "application/json", ...this.#headers, ...headers, ...options.headers };
    const app = isSentTo(this.baseUrl, options) ? shellAppBuild() : null;
    return app ? { ...named, Accept: appBuildContract.acceptOf(named.Accept, app) } : named;
  }
  async get<Returns = unknown>(url: string, options: FetchOptions = {}): Promise<Returns> {
    return await this.#request<Returns>(
      this.#resolveUrl(url, options),
      { headers: this.#makeHeaders({ "Content-Type": "application/json" }, options) },
      options,
    );
  }
  #makeReqContent(
    data: FormData | Record<string, unknown>,
    options: FetchOptions,
  ): { body: BodyInit; headers: Record<string, string> } {
    // No Content-Type: fetch adds the boundary, and a bare "multipart/form-data" throws ERR_FORMDATA_PARSE_ERROR.
    if (data instanceof FormData) return { body: data, headers: {} };
    const type = new Headers({ ...this.#headers, ...options.headers }).get("content-type");
    if (type?.startsWith("application/x-www-form-urlencoded"))
      return { body: HttpClient.#formBodyOf(data), headers: {} };
    return { body: JSON.stringify(data), headers: { "Content-Type": "application/json" } };
  }
  static #formBodyOf(data: Record<string, unknown>) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(data))
      for (const item of Array.isArray(value) ? (value as unknown[]) : [value])
        if (item !== null && item !== undefined)
          form.append(key, typeof item === "object" ? JSON.stringify(item) : String(item));
    return form.toString();
  }
  async send<Returns = unknown>(
    method: HttpMutationMethod,
    url: string,
    data: FormData | Record<string, unknown>,
    options: FetchOptions = {},
  ): Promise<Returns> {
    const { body, headers } = this.#makeReqContent(data, options);
    return await this.#request<Returns>(
      this.#resolveUrl(url, options),
      { method, body, headers: this.#makeHeaders(headers, options) },
      options,
    );
  }
  async put<Returns = unknown>(
    url: string,
    data: FormData | Record<string, unknown>,
    options: FetchOptions = {},
  ): Promise<Returns> {
    return await this.send<Returns>("PUT", url, data, options);
  }
  async post<Returns = unknown>(
    url: string,
    data: FormData | Record<string, unknown>,
    options: FetchOptions = {},
  ): Promise<Returns> {
    return await this.send<Returns>("POST", url, data, options);
  }
  async delete<Returns = unknown>(url: string, options: FetchOptions = {}): Promise<Returns> {
    return await this.#request<Returns>(
      this.#resolveUrl(url, options),
      { method: "DELETE", headers: this.#makeHeaders({ "Content-Type": "application/json" }, options) },
      options,
    );
  }

  /**
   * Resolves at the answer's head with its body unread. The budget ends there, while `signal` ends the transfer too;
   * a mutation is sent once, since no key can replay a stream.
   */
  async open(url: string, sent: SentRequest | null, options: FetchOptions = {}): Promise<Response> {
    const { body, headers } = sent ? this.#makeReqContent(sent.body, options) : { body: undefined, headers: {} };
    const init: RequestInit = {
      ...(sent ? { method: sent.method, body } : {}),
      headers: this.#makeHeaders({ ...headers, Accept: "application/json, */*" }, options),
    };
    const joined = AbortSignals.join([options.signal, this.#leftSignal(options)]);
    if (sent) EarlyReadsSlot.get()?.drop();
    const deadline = this.#deadlineOf(init, options);
    const retry = sent ? null : (options.retry ?? this.#retry) || null;
    const target = this.#resolveUrl(url, options);
    try {
      const send = (attempt: number) =>
        this.#openOnce(target, init, deadline, HttpClient.#tryTimeoutOf(attempt, retry, options), joined.signal);
      return await this.#retrying(send, { deadline, retry, signal: joined.signal });
    } catch (error) {
      joined.dispose();
      throw error;
    }
  }

  //? Not `AbortSignal.timeout`, which cannot be put off as a body comes in and would cut one still on its way.
  static #silenceLimit(ms: number) {
    const budget = new AbortController();
    const expire = () => budget.abort(new DOMException("The request timed out.", "TimeoutError"));
    const startOf = (wait: number) => (wait <= maxTimerMs ? setTimeout(expire, Math.max(1, wait)) : undefined);
    let timer = startOf(ms);
    return {
      signal: budget.signal,
      heard: (wait: number) => {
        clearTimeout(timer);
        timer = startOf(wait);
      },
      lift: () => clearTimeout(timer),
    };
  }

  //? No try follows the last one, so cutting it would only lose its answer.
  static #tryTimeoutOf(
    attempt: number,
    retry: RetryPolicy | null,
    { declaredTimeout }: FetchOptions,
    fallback: number | false = DEFAULT_TRY_TIMEOUT_MS,
  ) {
    const named = retry?.tryTimeout ?? fallback;
    if (!retry || attempt >= (retry.attempts ?? defaultAttempts)) return null;
    return named === false || !(named > 0) ? null : Math.max(named, declaredTimeout ?? 0);
  }

  async #openOnce(
    url: string,
    init: RequestInit,
    deadline: number,
    tryTimeout: number | null,
    signal?: AbortSignal,
  ): Promise<Response> {
    if (signal?.aborted) throw this.abortError(signal);
    const limit = HttpClient.#silenceLimit(Math.min(deadline - Date.now(), tryTimeout ?? Number.POSITIVE_INFINITY));
    const joined = AbortSignals.join([signal, limit.signal]);
    try {
      const res = await this.#fetch(url, { ...init, signal: joined.signal }, signal);
      if (!res.ok)
        throw this.#refusalOf(url, res, await this.#readBody(url, res, { signal, isMutation: !!init.method }));
      return res;
    } catch (error) {
      joined.dispose();
      throw error;
    } finally {
      limit.lift();
    }
  }

  //* A mutation retries only under an Idempotency-Key — named, or minted once for every try of this call — so a try
  //* whose answer was lost runs once on the server. An upload is sent once: its body may be a stream already read.
  async #request<Returns>(url: string, init: RequestInit, options: FetchOptions = {}): Promise<Returns> {
    const mutation = !!init.method && init.method !== "GET";
    const retry = options.retry ?? this.#retry;
    const idempotencyKey = options.idempotencyKey ?? (retry && mutation ? HttpClient.#uuid() : undefined);
    const release = mutation && options.keepalive ? keepBody(init.body) : null;
    const sent: RequestInit = {
      ...init,
      ...(release ? { keepalive: true } : {}),
      ...(idempotencyKey
        ? { headers: { ...(init.headers as Record<string, string>), "Idempotency-Key": idempotencyKey } }
        : {}),
    };
    const policy = retry && !(init.body instanceof FormData) ? retry : null;
    const unanswered =
      policy && "untilAnswered" in policy
        ? unansweredRead(policy, {
            retryWait: HttpClient.retryWait,
            isReached: () => HttpClient.#isReached(url),
            declaredTimeout: options.declaredTimeout,
          })
        : undefined;
    //? The budget is the call's, not each try's: every try and every wait between them share one deadline.
    const deadline = this.#deadlineOf(init, options);
    const joined = AbortSignals.join([options.signal, this.#leftSignal(options)]);
    const { signal } = joined;
    const early = EarlyReadsSlot.get();
    if (mutation) early?.drop();
    const settled = mutation ? null : early?.sent(url, init.headers as Record<string, string> | undefined);
    try {
      //? A write still running after its try was cut answers the next one `idempotencyInFlight`, which spends tries fast.
      const tryTimeoutOf = (attempt: number) =>
        unanswered
          ? unanswered.tryTimeout()
          : HttpClient.#tryTimeoutOf(attempt, policy, options, mutation ? false : undefined);
      const send = (attempt: number) =>
        this.#requestOnce<Returns>(url, sent, {
          deadline,
          tryTimeout: tryTimeoutOf(attempt),
          signal,
          isMutation: mutation,
        });
      return await this.#retrying(send, { deadline, retry: policy, signal, unanswered });
    } finally {
      release?.();
      settled?.();
      joined.dispose();
    }
  }

  async #retrying<T>(
    send: (attempt: number) => Promise<T>,
    {
      deadline,
      retry,
      signal,
      unanswered,
    }: {
      deadline: number;
      retry: RetryPolicy | null;
      signal?: AbortSignal;
      unanswered?: ReturnType<typeof unansweredRead>;
    },
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await send(attempt);
      } catch (error) {
        if (signal?.aborted) throw this.abortError(signal);
        const wait = unanswered
          ? await unanswered.waitAfter(error, attempt)
          : retry && HttpClient.retryWait(error, attempt, retry);
        if (signal?.aborted) throw this.abortError(signal);
        if (wait === null || Date.now() + wait >= deadline) throw error;
        if (await this.#wait(wait, { signal, isTimed: isRateLimited(error) })) unanswered?.lineIsBack();
      }
    }
  }

  //? Any answer will do, even an opaque one or another server's 404; a gateway gives this one without the app.
  static async #isReached(url: string) {
    const limit = HttpClient.#silenceLimit(reachTimeoutMs);
    try {
      const target = new URL("/_akan/app/health", new URL(url, window.location.href));
      await fetch(target.href, { method: "HEAD", mode: "no-cors", cache: "no-store", signal: limit.signal });
      return true;
    } catch {
      return false;
    } finally {
      limit.lift();
    }
  }

  //? A line back, or a tab shown again, ends a wait for a server that could not be reached and is answered as true; the
  //? wait a limiting server named is kept.
  #wait(ms: number, { signal, isTimed }: { signal?: AbortSignal; isTimed: boolean }) {
    return new Promise<boolean>((resolve, reject) => {
      const end = (isBack: boolean) => {
        signal?.removeEventListener("abort", abort);
        resolve(isBack);
      };
      const abort = () => {
        cancel();
        if (signal) reject(this.abortError(signal));
      };
      const timer = isTimed ? setTimeout(() => end(false), ms) : undefined;
      const cancel = isTimed ? () => clearTimeout(timer) : LineReturn.after(ms, end);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  abortError(signal: AbortSignal): unknown {
    return HttpClient.abortErrorOf(signal);
  }

  static abortErrorOf(signal: AbortSignal, ErrorCls?: ErrorConstructor): unknown {
    if (AbortSignals.isTimeout(signal))
      return restoreRemoteError({ error: transportErrorKeyMap[408], data: { status: 408 } }, 408, ErrorCls);
    return AbortSignals.reasonOf(signal);
  }

  //? `crypto.randomUUID` exists only in a secure context, which a dev server at http://192.168.x.x is not.
  static #uuid(): string {
    if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /** The wait before the next try, or `null` when this error is final or the tries are spent. */
  static retryWait(
    error: unknown,
    attempt: number,
    { attempts = defaultAttempts, ...backoff }: RetryPolicy,
  ): number | null {
    const restored = error as RestoredError | undefined;
    if (attempt >= attempts || !retryableKeys.has(restored?.error ?? "")) return null;
    const wait = Backoff.delay(attempt, { ...backoff, min: backoff.min ?? 500 });
    const seconds = (restored?.data as { seconds?: unknown } | undefined)?.seconds;
    return typeof seconds === "number" && seconds > 0 ? Math.max(wait, seconds * 1000) : wait;
  }

  async #requestOnce<Returns>(
    url: string,
    init: RequestInit,
    {
      deadline,
      tryTimeout,
      signal,
      isMutation,
    }: { deadline: number; tryTimeout: number | null; signal?: AbortSignal; isMutation: boolean },
  ) {
    if (signal?.aborted) throw this.abortError(signal);
    const limit = tryTimeout === null ? null : HttpClient.#silenceLimit(tryTimeout);
    const joined = this.#withDeadline(init, deadline, [signal, limit?.signal]);
    try {
      const res = await this.#fetch(url, joined.init, signal);
      if (isMutation) limit?.lift();
      const body = await this.#readBody(url, res, {
        signal,
        isMutation,
        heard: tryTimeout === null || isMutation ? undefined : () => limit?.heard(Math.min(tryTimeout, bodySilenceMs)),
      });
      if (res.ok) return LiveReads.note(body as Returns, res.headers.get(liveReadHeader));
      throw this.#refusalOf(url, res, body);
    } finally {
      limit?.lift();
      joined.dispose();
    }
  }

  //? A gateway's own JSON (Kong's `{"message":…}`) names no key or code of ours: it is restored like its HTML page.
  #refusalOf(url: string, res: Response, body: unknown): RestoredError {
    if (res.status in transportErrorKeyMap && !HttpClient.#isServerAnswer(body, res.status))
      return this.#transportError(url, res, JSON.stringify(body));
    return this.#restoreError(HttpClient.#asNamedWait(body, res), res.status);
  }

  //? A 429 or a 503 the server generalized carries its reason and code, and its wait only in Retry-After. It is restored
  //? under the status's own key with that wait, so it is retried and worded as a forwarded one is; with no wait to read
  //? (none sent, or a cross-origin caller not exposed to the header) it stays a refusal, never a guessed retry.
  static #asNamedWait(body: unknown, res: Response) {
    const { status } = res;
    if ((status !== 429 && status !== 503) || !isRecord(body) || dictionaryErrorKey.test(String(body.error)))
      return body;
    const seconds = HttpClient.#namedWaitOf(res);
    return seconds === null ? body : { ...body, error: transportErrorKeyMap[status], data: { seconds } };
  }

  static #isServerAnswer(body: unknown, status: number) {
    if (!isRecord(body) || typeof body.error !== "string") return false;
    return dictionaryErrorKey.test(body.error) || (typeof body.code === "string" && body.statusCode === status);
  }

  //* An upload gets no deadline: a large file on a slow uplink is a long request that is still working.
  #deadlineOf(init: RequestInit, options: FetchOptions) {
    const timeout = options.timeout ?? (init.body instanceof FormData ? false : (this.#timeout ?? DEFAULT_TIMEOUT_MS));
    if (timeout === false || !Number.isFinite(timeout) || timeout <= 0) return Number.POSITIVE_INFINITY;
    return Date.now() + timeout;
  }

  #withDeadline(init: RequestInit, deadline: number, signals: (AbortSignal | undefined)[]) {
    const timeout =
      deadline === Number.POSITIVE_INFINITY ? undefined : AbortSignal.timeout(Math.max(1, deadline - Date.now()));
    const joined = AbortSignals.join([...signals, timeout]);
    return { init: joined.signal ? { ...init, signal: joined.signal } : init, dispose: joined.dispose };
  }

  //* `fetch` rejects only when no response arrived: the server is unreachable, not `TypeError: Failed to fetch`.
  async #fetch(url: string, init: RequestInit, signal?: AbortSignal) {
    try {
      return await (EarlyReadsSlot.get()?.take(url, init) ?? sendCall(url, init, this.baseUrl));
    } catch (error) {
      if (signal?.aborted) throw this.abortError(signal);
      // A caller's own abort stays an `AbortError`; `AbortSignal.timeout`'s `TimeoutError` is this client giving up.
      //? Chrome before 124 and Safari 16.4 reject with an `AbortError` for both; the signal's reason tells them apart.
      const isTimedOut = !!init.signal && AbortSignals.isTimeout(init.signal);
      if (isTimedOut || (error instanceof Error && error.name === "TimeoutError")) throw this.#timeoutError();
      if (error instanceof Error && error.name === "AbortError") throw error;
      throw this.#transportFailure(url, { error: serverUnreachableKey, details: String(error) }, 503);
    }
  }

  #timeoutError() {
    return this.#restoreError({ error: transportErrorKeyMap[408], data: { status: 408 } }, 408);
  }

  //* A proxy answers a restarting upstream with its own page (nginx HTML, the gateway's plain-text 503), not our JSON.
  async #readBody(url: string, res: Response, reading: BodyReading) {
    const raw = await this.#readText(url, res, reading);
    const parsed = HttpClient.#parseJson(raw);
    if (parsed === undefined) throw this.#transportError(url, res, raw);
    return parsed;
  }

  //? A write whose answer broke off has run, and a caller with no identity has no key to run it once under: it is no
  //? unreachable server, which a retry policy would send it to again.
  async #readText(url: string, res: Response, { signal, isMutation, heard }: BodyReading) {
    try {
      return heard && res.body ? await HttpClient.#textHeard(res.body, heard) : await res.text();
    } catch (error) {
      if (signal?.aborted) throw this.abortError(signal);
      if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
        throw this.#timeoutError();
      if (isMutation) throw this.#transportError(url, res, String(error));
      throw this.#transportFailure(url, { error: serverUnreachableKey, details: String(error) }, 503);
    }
  }

  static async #textHeard(body: ReadableStream<Uint8Array>, heard: () => void) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      heard();
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      text += decoder.decode(value, { stream: true });
    }
  }

  // A body without the JSON content-type may still be ours — a proxy can strip the header.
  static #parseJson(raw: string): unknown {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
  }

  #transportError(url: string, res: Response, detail: string): RestoredError {
    const { status } = res;
    const error = transportErrorKeyMap[status as keyof typeof transportErrorKeyMap] ?? unexpectedResponseKey;
    //? A proxy's own 429 may name no wait at all; a minute is what the message then promises.
    const seconds =
      status === 429 || status === 503 ? (HttpClient.#namedWaitOf(res) ?? (status === 429 ? 60 : null)) : null;
    const data = seconds === null ? { status } : { status, seconds };
    return this.#transportFailure(url, { error, data, details: detail.slice(0, transportDetailLimit) }, status);
  }

  //* The detail names this side's network (a host, a proxy's page): a server logs it, and a rethrow never sends it.
  #transportFailure(url: string, body: ErrorResponsePayload, status: number): RestoredError {
    if (typeof window === "undefined")
      HttpClient.#logger.warn(`${body.error} from ${HttpClient.#originAndPath(url)}: ${JSON.stringify(body.details)}`);
    //? An answer that says it went well and holds none of ours is no success for a handler to pass on.
    const error = this.#restoreError(body, status < 400 ? 502 : status);
    const toJSON = error.toJSON?.bind(error);
    if (toJSON)
      error.toJSON = () => {
        const { details: _local, ...wire } = toJSON();
        return wire;
      };
    return error;
  }

  // A query carries the call's arguments and userinfo a credential, neither of which belongs in a log.
  static #originAndPath(url: string) {
    try {
      const { origin, pathname } = new URL(url);
      return `${origin}${pathname}`;
    } catch {
      return url.split("?")[0];
    }
  }

  static #namedWaitOf(res: Response): number | null {
    const header = res.headers.get("retry-after")?.trim() ?? "";
    const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
    return Number.isFinite(seconds) ? Math.max(0, seconds) : null;
  }

  #restoreError(body: unknown, fallbackStatusCode: number): RestoredError {
    return restoreRemoteError(body, fallbackStatusCode);
  }
  static makePath(key: string, paramArgs: SerializedArg[], prefix?: string) {
    const paramPath = paramArgs.length > 0 ? `/${paramArgs.map((arg) => `:${arg.name}`).join("/")}` : "";
    return `${prefix ? `/${prefix}` : ""}/${key}${paramPath}`;
  }
  //? What has a structure goes as JSON, by the rule `HttpExecutionContext` reads it back with. A Date is ISO text: its own
  //? spelling drops the milliseconds and carries the caller's time zone.
  static #addressText(value: unknown, refName?: string): string | undefined {
    if (refName === "Any") return JSON.stringify(value);
    if (value instanceof Date) return value.toISOString();
    return typeof value === "object" ? JSON.stringify(value) : String(value);
  }
  static makeUrl(path: string, searchArgs: SerializedArg[], argMap: Map<string, unknown>) {
    const searchParams = new URLSearchParams();
    searchArgs.forEach(({ name, refName, arrDepth }) => {
      const argValue = argMap.get(name);
      if (argValue === null || argValue === undefined) return;
      if (arrDepth && Array.isArray(argValue)) {
        //? One JSON array alone is a whole list, as older pages send an `[Any]`; a leading space keeps a lone item one.
        const mark = argValue.length === 1 && Array.isArray(argValue[0]) ? " " : "";
        for (const item of argValue)
          searchParams.append(name, mark + (HttpClient.#addressText(item, refName) ?? "null"));
        return;
      }
      // A function or symbol stringifies to `undefined`, which `set` would send as "undefined": left out instead.
      const text = HttpClient.#addressText(argValue, refName);
      if (text !== undefined) searchParams.set(name, text);
    });
    const search = searchParams.toString();
    const searchPath = search ? `?${search}` : "";
    const paramedPath = path.replace(/:(\w+)/g, (match, p1) => {
      const value = argMap.get(p1);
      return value === null || value === undefined ? match : encodeURIComponent(String(HttpClient.#addressText(value)));
    });
    return `${paramedPath}${searchPath}`;
  }
  // A FileList is not an array: appended as one value it would send "[object FileList]".
  static #toUploadValues(argValue: unknown): (Blob | string)[] {
    if (Array.isArray(argValue)) return argValue as (Blob | string)[];
    if (typeof FileList !== "undefined" && argValue instanceof FileList) return Array.from(argValue);
    return [argValue as Blob | string];
  }
  static makeBody(bodyArgs: SerializedArg[], uploadArgs: SerializedArg[], argMap: Map<string, unknown>) {
    const valueOf = (arg: SerializedArg) => {
      const argValue = argMap.get(arg.name);
      if (!arg.nullable && (argValue === null || argValue === undefined))
        throw new FetchClientError("requiredArgument", `Argument ${arg.name} is required`, { statusCode: 400 });
      return argValue;
    };
    if (!uploadArgs.length) return Object.fromEntries(bodyArgs.map((arg) => [arg.name, valueOf(arg)]));
    const formData = new FormData();
    uploadArgs.forEach((arg) => {
      const argValue = valueOf(arg);
      if (argValue === null || argValue === undefined) return;
      HttpClient.#toUploadValues(argValue).forEach((value) => {
        formData.append(arg.name, value);
      });
    });
    bodyArgs.forEach((arg) => {
      const argValue = valueOf(arg);
      if (argValue === null || argValue === undefined) return;
      formData.append(arg.name, HttpClient.#multipartText(arg, argValue));
    });
    return formData;
  }
  //? `HttpExecutionContext` JSON-parses every multipart field but a lone String or ID, so a string bound for any other
  //? type goes quoted too: `"42"` for an `Any` would otherwise arrive as the number 42.
  static #multipartText(arg: SerializedArg, value: unknown): string {
    if (!arg.arrDepth && (arg.refName === "String" || arg.refName === "ID") && typeof value === "string") return value;
    return JSON.stringify(value);
  }
}
