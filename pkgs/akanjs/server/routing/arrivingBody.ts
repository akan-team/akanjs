/**
 * A request's body while the caller still sends it, for a server that bounds how long it waits for the next part and
 * nothing else: a handler at work, or one that has not asked for more yet, keeps no caller waiting on a clock.
 */
export class ArrivingBody {
  //? A body this small is read whole under one limit, two minutes by default: about 500 bytes a second.
  static readonly #wholeBytes = 64 * 1024;

  readonly #req: Request;
  readonly #wait: (waits: boolean) => void;
  #whole: ArrayBuffer | null = null;
  #reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  private constructor(req: Request, wait: (waits: boolean) => void) {
    this.#req = req;
    this.#wait = wait;
  }

  /** `null` for a request with no body. `wait` hears `true` as each part is waited for, and `false` once it came. */
  static of(req: Request, wait: (waits: boolean) => void = () => undefined): ArrivingBody | null {
    if (req.method === "GET" || req.method === "HEAD") return null;
    const declared = req.headers.get("content-length");
    if (declared === null ? !req.body : Number(declared) === 0) return null;
    return new ArrivingBody(req, wait);
  }

  /** Whether another `content` would lack a part an earlier one has handed out. */
  get isSpent(): boolean {
    return this.#reader !== null;
  }

  /** Whole for a small declared body, which can be asked for again, else a stream. Rejects once the caller is gone. */
  async content(): Promise<ArrayBuffer | ReadableStream<Uint8Array>> {
    const declared = Number(this.#req.headers.get("content-length") ?? Number.POSITIVE_INFINITY);
    if (declared > ArrivingBody.#wholeBytes) return this.#stream();
    this.#whole ??= await this.#awaited(() => this.#req.arrayBuffer());
    return this.#whole;
  }

  /** The request over this body, for a handler to read as it likes. */
  async request(): Promise<Request> {
    const { url, method, headers, signal } = this.#req;
    return new Request(url, { method, headers, signal, body: await this.content(), duplex: "half" } as RequestInit);
  }

  async #awaited<T>(read: () => Promise<T>): Promise<T> {
    this.#wait(true);
    try {
      return await read();
    } finally {
      this.#wait(false);
    }
  }

  //? The reader is taken at the first pull: a stream no one reads, as of a dial that failed, leaves the body as it was.
  #stream(): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>(
      {
        pull: async (controller) => {
          this.#reader ??= this.#req.body?.getReader() ?? null;
          const reader = this.#reader;
          const part = reader ? await this.#awaited(() => reader.read()) : null;
          if (part?.value) controller.enqueue(part.value);
          else controller.close();
        },
        cancel: async (reason) => await this.#reader?.cancel(reason),
      },
      { highWaterMark: 0 },
    );
  }
}
