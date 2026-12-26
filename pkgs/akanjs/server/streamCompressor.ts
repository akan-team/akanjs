import { constants, createBrotliCompress, createGzip } from "node:zlib";
import type { ContentEncoding } from "./contentEncoding";

// Not brotli's default 11: q11 spends tens of ms per response to save a few hundred bytes over q4.
export const BROTLI_QUALITY = 4;
export const GZIP_LEVEL = 6;

export interface StreamCompressorSink {
  onData: (chunk: Uint8Array) => void;
  onError: (error: Error) => void;
}

/** Compresses a body that is still being written, each burst leaving as soon as it is written. */
export class StreamCompressor {
  //? A 256 KB window, not the default 4 MB: akanjs.com pages compress to the same bytes, and each open stream holds a
  //? third less native memory until GC.
  static readonly #brotliWindow = 18;
  //? Past this the source waits for the compressor: a source faster than it would otherwise queue its whole body there.
  static readonly #maxBacklog = 1024 * 1024;
  readonly #compressor: ReturnType<typeof createBrotliCompress> | ReturnType<typeof createGzip>;
  #held: Uint8Array[] = [];
  #heldBytes = 0;
  #burst: ReturnType<typeof setImmediate> | null = null;
  #isCompressing = false;
  #isStopped = false;
  #waiting: (() => void)[] = [];

  constructor(encoding: ContentEncoding, { onData, onError }: StreamCompressorSink) {
    this.#compressor =
      encoding === "br"
        ? createBrotliCompress({
            flush: constants.BROTLI_OPERATION_FLUSH,
            params: {
              [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
              [constants.BROTLI_PARAM_LGWIN]: StreamCompressor.#brotliWindow,
            },
          })
        : createGzip({ flush: constants.Z_SYNC_FLUSH, level: GZIP_LEVEL });
    this.#compressor.on("data", (chunk: Uint8Array) => {
      if (!this.#isStopped) onData(chunk);
    });
    this.#compressor.on("error", (error: Error) => {
      if (!this.#isStopped) onError(error);
      this.#wake();
    });
  }

  /** What a source that can wait waits for before it writes more, or `null` when it need not. */
  write(chunk: Uint8Array): Promise<void> | null {
    if (this.#isStopped) return null;
    this.#held.push(chunk);
    this.#heldBytes += chunk.byteLength;
    this.#burst ??= setImmediate(() => {
      this.#burst = null;
      this.#compressHeld();
    });
    if (this.#heldBytes <= StreamCompressor.#maxBacklog) return null;
    return new Promise<void>((resolve) => this.#waiting.push(resolve));
  }

  /** Resolves once the last byte has been given to `onData`. */
  end(): Promise<void> {
    if (this.#burst) clearImmediate(this.#burst);
    return new Promise<void>((resolve, reject) => {
      this.#compressor.once("end", resolve).once("close", resolve).once("error", reject);
      if (this.#held.length) this.#compressor.write(this.#takeHeld());
      this.#compressor.end();
    });
  }

  stop(): void {
    this.#isStopped = true;
    if (this.#burst) clearImmediate(this.#burst);
    this.#takeHeld();
    this.#compressor.destroy();
    this.#wake();
  }

  //? A burst at a time, however many chunks it was written in: each write is a job on the zlib threads whose answer
  //? waits for the next turn of the loop, and a document written in ten chunks was ten turns behind its last one.
  #compressHeld(): void {
    if (this.#isCompressing || this.#isStopped || !this.#held.length) return;
    this.#isCompressing = true;
    this.#compressor.write(this.#takeHeld(), () => {
      this.#isCompressing = false;
      this.#wake();
      this.#compressHeld();
    });
  }

  #takeHeld(): Uint8Array {
    const [first, ...others] = this.#held;
    this.#held = [];
    this.#heldBytes = 0;
    return first && !others.length ? first : Buffer.concat(first ? [first, ...others] : []);
  }

  #wake(): void {
    for (const goOn of this.#waiting.splice(0)) goOn();
  }
}
