/**
 * Notices a stream that went silent without closing, once its own comments have shown the pace they come at. A stream
 * that sends none, or only one as it opens, may stay silent for as long as its model thinks.
 */
export class StreamWatch {
  static readonly silent = Symbol("silent");
  static readonly #missed = 3;
  static readonly #leastMs = 45_000;
  static readonly #mostMs = 180_000;
  static readonly #openingMs = 1_000;
  static readonly #lateMs = 5_000;
  static readonly #lastLookMs = 1_000;
  //? A proxy that holds small pieces back lets a comment through only with an answer, and that tells no pace.
  static readonly #alone = /^(?::[^\r\n]*[\r\n]+)+$/;

  #commentAt = Date.now();
  #limitMs: number | null = null;

  /** `before` is what the stream sent ahead of `chunk`, of which the last character tells where a line starts. */
  heard(chunk: string, before: string) {
    if (this.#limitMs !== null || !/[\r\n]:/.test((before.at(-1) ?? "\n") + chunk)) return;
    const gapMs = Date.now() - this.#commentAt;
    this.#commentAt = Date.now();
    if (gapMs < StreamWatch.#openingMs || !StreamWatch.#alone.test(chunk)) return;
    this.#limitMs = Math.min(Math.max(gapMs * StreamWatch.#missed, StreamWatch.#leastMs), StreamWatch.#mostMs);
  }

  async bounded<T>(read: Promise<T>): Promise<T | typeof StreamWatch.silent> {
    const limitMs = this.#limitMs;
    if (limitMs === null) return await read;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silence = new Promise<typeof StreamWatch.silent>((resolve) => {
      const wait = () => {
        const from = Date.now();
        timer = setTimeout(() => {
          //? A timer that comes late was held by a page asleep or slowed, and so was whatever the line had sent.
          if (Date.now() - from > limitMs + StreamWatch.#lateMs) wait();
          //? A page that wakes may run a timer that is due before it reads what the line had sent.
          else timer = setTimeout(() => resolve(StreamWatch.silent), StreamWatch.#lastLookMs);
        }, limitMs);
      };
      wait();
    });
    try {
      return await Promise.race([read, silence]);
    } finally {
      clearTimeout(timer);
    }
  }
}
