import { RscFetchFailed } from "./rscMoveErrors";

/** A page request that has gone quiet: no byte for `limitMs`, or for `wakeMs` as the browser's line comes back. */
export class RscSilence {
  static readonly limitMs = 60_000;
  static readonly #wakeMs = 5_000;
  readonly lost: Promise<never>;
  #heardAt = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #fail: (error: RscFetchFailed) => void = () => undefined;

  constructor(private readonly limitMs = RscSilence.limitMs) {
    this.lost = new Promise((_resolve, reject) => {
      this.#fail = reject;
    });
    void this.lost.catch(() => undefined);
    window.addEventListener("online", this.#wake);
    this.#arm(limitMs);
  }

  heard() {
    this.#heardAt = Date.now();
  }

  end() {
    clearTimeout(this.#timer);
    window.removeEventListener("online", this.#wake);
  }

  #arm(ms: number) {
    this.#timer = setTimeout(() => {
      const left = this.limitMs - (Date.now() - this.#heardAt);
      if (left > 0) this.#arm(left);
      else this.#lose();
    }, ms);
  }

  readonly #wake = () => {
    if (Date.now() - this.#heardAt >= RscSilence.#wakeMs) this.#lose();
  };

  #lose() {
    this.end();
    this.#fail(new RscFetchFailed(null));
  }
}

interface RscBody {
  stream: ReadableStream<Uint8Array>;
  /** Settles with the last byte; rejects when the answer breaks off or goes quiet. */
  whole: Promise<void>;
}

//? React hands a stream's own error to every boundary still waiting, and one with no digest unmounts the document.
export const rscBodyOf = (
  source: ReadableStream<Uint8Array>,
  { silence, signal, isHeld }: { silence?: RscSilence; signal?: AbortSignal; isHeld?: () => boolean },
): RscBody => {
  const reader = source.getReader();
  let resolve: () => void = () => undefined;
  let reject: (error: unknown) => void = () => undefined;
  const whole = new Promise<void>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  void whole.catch(() => undefined);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await (silence ? Promise.race([reader.read(), silence.lost]) : reader.read());
        if (!done) {
          silence?.heard();
          controller.enqueue(value);
          return;
        }
        silence?.end();
        controller.close();
        resolve();
      } catch (error) {
        silence?.end();
        const lost =
          signal?.aborted || error instanceof RscFetchFailed ? error : new RscFetchFailed(null, { cause: error });
        void reader.cancel(lost).catch(() => undefined);
        reject(lost);
        if (isHeld?.()) await new Promise(() => undefined);
        controller.error(lost);
      }
    },
    cancel: async (reason) => {
      silence?.end();
      await reader.cancel(reason);
    },
  });
  return { stream, whole };
};
