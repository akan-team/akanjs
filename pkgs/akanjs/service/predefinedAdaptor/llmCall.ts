import type { Logger } from "akanjs/common";
import type { LlmOption, LlmTurnRequest } from "./llm.adaptor";
import { llmStopped, llmTimeoutMs } from "./llm.adaptor";

export interface LlmPosting {
  url: string;
  headers: Record<string, string>;
  body: string;
  streamed: boolean;
  signal?: AbortSignal;
  until?: LlmTurnRequest["until"];
  timeoutMs?: LlmOption["timeoutMs"];
  retries?: LlmOption["retries"];
  provider: string;
  logger: Pick<Logger, "warn">;
}

export interface LlmReply {
  response: Response;
  call: LlmCall;
}

/** One request to a provider: how long it may stay silent, and when it is sent again. */
export class LlmCall {
  static readonly retries = 2;
  static readonly backoffMs = 500;
  static readonly backoffLimitMs = 8_000;
  static readonly retryAfterLimitMs = 30_000;
  static readonly #timerLimitMs = 2 ** 31 - 1;
  //? The request never reached a server. Any other lost connection may have left an answer being written and charged.
  static readonly #unsent = new Set([
    "ECONNREFUSED",
    "ENOTFOUND",
    "EAI_AGAIN",
    "EHOSTUNREACH",
    "ENETUNREACH",
    "ConnectionRefused",
    "FailedToOpenSocket",
  ]);
  //? A gateway that gave up on its upstream says so with these, while the model behind it goes on and is charged.
  static readonly #gaveUp = new Set([504, 524]);

  readonly #controller = new AbortController();
  readonly #caller: AbortSignal | undefined;
  readonly #timeoutMs: number;
  readonly #streamed: boolean;
  #timer: ReturnType<typeof setTimeout> | undefined;

  static async post(posting: LlmPosting): Promise<LlmReply> {
    const { url, headers, body, signal, until, provider, logger, retries = LlmCall.retries } = posting;
    for (let attempt = 1; ; attempt += 1) {
      const again = attempt <= retries;
      const call = new LlmCall(posting);
      let answered: string;
      let waitMs: number | null;
      try {
        const response = await fetch(url, { method: "POST", headers, body, signal: call.signal });
        waitMs = !response.ok && again ? LlmCall.#waitAfter(response, attempt) : null;
        if (waitMs === null) return { response, call };
        answered = `answered ${response.status}`;
        void response.body?.cancel().catch(() => undefined);
      } catch (error) {
        call.end();
        const { code } = (error ?? {}) as { code?: unknown };
        if (!again || typeof code !== "string" || !LlmCall.#unsent.has(code)) throw error;
        answered = `could not be reached (${code})`;
        waitMs = LlmCall.#backoff(attempt);
      }
      call.end();
      logger.warn(`${provider} ${answered}; asking again in ${Math.round(waitMs)} ms (${attempt} of ${retries})`);
      await LlmCall.#wait(waitMs, [signal, until]);
    }
  }

  /** In whole seconds, rounded up, for a refusal's data; absent where the provider named no wait. */
  static retryAfterOf(headers: Headers): number | undefined {
    const waitMs = LlmCall.#askedFor(headers);
    return waitMs === null ? undefined : Math.ceil(waitMs / 1_000);
  }

  constructor({ signal, timeoutMs, streamed }: Pick<LlmPosting, "signal" | "timeoutMs" | "streamed">) {
    this.#caller = signal;
    this.#timeoutMs = Math.min(timeoutMs ?? llmTimeoutMs, LlmCall.#timerLimitMs);
    this.#streamed = streamed;
    if (signal?.aborted) this.#stop();
    else signal?.addEventListener("abort", this.#stop, { once: true });
    this.#listen();
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  /** The answer's bytes, each piece of which starts the wait for the next one: a ping or a comment is a sign of life. */
  heard(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
    return body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: (piece, out) => {
          this.#listen();
          out.enqueue(piece);
        },
      }),
    );
  }

  end() {
    clearTimeout(this.#timer);
    this.#caller?.removeEventListener("abort", this.#stop);
  }

  #listen() {
    clearTimeout(this.#timer);
    if (this.#controller.signal.aborted) return;
    this.#timer = setTimeout(() => {
      const seconds = this.#timeoutMs / 1_000;
      const what = this.#streamed ? `sent nothing for ${seconds} s` : `did not finish its answer in ${seconds} s`;
      this.#controller.abort(new DOMException(`The model provider ${what}.`, "TimeoutError"));
    }, this.#timeoutMs);
  }

  readonly #stop = () => {
    this.#controller.abort(llmStopped(this.#caller?.reason));
  };

  static #waitAfter({ status, headers }: Response, attempt: number): number | null {
    const said = headers.get("x-should-retry");
    const again =
      said === "true" || (said !== "false" && ([408, 409, 429].includes(status) || LlmCall.#failed(status)));
    if (!again) return null;
    const asked = LlmCall.#askedFor(headers);
    if (asked === null) return LlmCall.#backoff(attempt);
    return asked <= LlmCall.retryAfterLimitMs ? asked : null;
  }

  static #failed(status: number): boolean {
    return status >= 500 && !LlmCall.#gaveUp.has(status);
  }

  static #askedFor(headers: Headers): number | null {
    const ms = Number(headers.get("retry-after-ms") ?? Number.NaN);
    if (Number.isFinite(ms)) return Math.max(0, ms);
    const after = headers.get("retry-after");
    if (!after) return null;
    const seconds = Number(after);
    const waitMs = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(after) - Date.now();
    return Number.isFinite(waitMs) ? Math.max(0, waitMs) : null;
  }

  static #backoff(attempt: number): number {
    const full = Math.min(LlmCall.backoffLimitMs, LlmCall.backoffMs * 2 ** (attempt - 1));
    return full * (0.75 + Math.random() / 4);
  }

  static async #wait(waitMs: number, stops: (AbortSignal | undefined)[]) {
    const signals = stops.filter((stop) => stop !== undefined);
    const stop = AbortSignal.any(signals);
    const waited = Promise.withResolvers<void>();
    const left = () => waited.reject(llmStopped(stop.reason));
    const timer = setTimeout(waited.resolve, waitMs);
    if (stop.aborted) left();
    else stop.addEventListener("abort", left, { once: true });
    try {
      await waited.promise;
    } finally {
      clearTimeout(timer);
      stop.removeEventListener("abort", left);
    }
  }
}
