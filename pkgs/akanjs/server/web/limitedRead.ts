import { timerMs } from "../../common/timerMs";
import { ImageOptimizerError } from "./imageOptimizerError";

export interface ReadLimits {
  maxBytes: number;
  /** How long one step may bring nothing. */
  stallMs: number;
}

/** Reads a picture's body until it is too large, brings nothing for a while, or its caller leaves. */
export class LimitedRead {
  readonly #limits: ReadLimits;
  #left: ImageOptimizerError | null = null;
  #stop: ((reason: ImageOptimizerError) => void) | null = null;

  constructor(limits: ReadLimits, signal?: AbortSignal) {
    this.#limits = limits;
    const leave = () => {
      this.#left = new ImageOptimizerError(499, "Nobody waits for the image any more");
      this.#stop?.(this.#left);
    };
    if (signal?.aborted) leave();
    else signal?.addEventListener("abort", leave, { once: true });
  }

  //? No `Promise.race` against one promise for the whole read: that one would keep what each step brought to its end.
  async step<T>(step: Promise<T>): Promise<T> {
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    const stall = () => reject(new ImageOptimizerError(504, "Image source stands still"));
    const timer = setTimeout(stall, timerMs(this.#limits.stallMs));
    this.#stop = reject;
    if (this.#left) reject(this.#left);
    step.then(resolve, reject);
    try {
      return await promise;
    } finally {
      clearTimeout(timer);
      this.#stop = null;
    }
  }

  async *chunksOf(res: Response): AsyncGenerator<Buffer> {
    const reader = res.body?.getReader();
    try {
      let bytes = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
      if (bytes > this.#limits.maxBytes) throw new ImageOptimizerError(413, "Remote image is too large");
      bytes = 0;
      while (reader) {
        const { done, value } = await this.step(reader.read());
        if (done) return;
        bytes += value.byteLength;
        if (bytes > this.#limits.maxBytes) throw new ImageOptimizerError(413, "Remote image is too large");
        yield Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      }
    } finally {
      reader?.cancel().catch(() => undefined);
    }
  }

  async bufferOf(res: Response): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of this.chunksOf(res)) chunks.push(chunk);
    return Buffer.concat(chunks);
  }
}
