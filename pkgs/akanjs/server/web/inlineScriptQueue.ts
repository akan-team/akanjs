import { parsePositiveInt } from "../shared/cachePolicy";
import { createInlineRscScript, createSoftRedirectScript, SsrInlineScripts } from "../shared/ssrInlineScripts";
import type { SsrLateRedirect } from "../shared/ssrTypes";

const DEFAULT_MAX_PENDING_INLINE_RSC_BYTES = 16 * 1024;

interface InlineScriptQueueOptions {
  token: string;
  maxPendingRscBytes?: number;
  onPendingRscBytes?: (bytes: number) => void;
}

/** The Flight chunks and late redirects of a page that wait for its HTML to pause, written there as inline data. */
export class InlineScriptQueue {
  readonly #encoder = new TextEncoder();
  readonly #token: string;
  readonly #maxRscBytes: number;
  readonly #onRscBytes?: (bytes: number) => void;
  readonly #rscChunks: Uint8Array[] = [];
  readonly #controls: Uint8Array[] = [];
  readonly #drainResolvers: Array<() => void> = [];
  readonly #changeResolvers: Array<() => void> = [];
  #isClosed = false;

  constructor({ token, maxPendingRscBytes, onPendingRscBytes }: InlineScriptQueueOptions) {
    this.#token = token;
    this.#maxRscBytes = InlineScriptQueue.#maxBytesOf(maxPendingRscBytes);
    this.#onRscBytes = onPendingRscBytes;
  }

  static #maxBytesOf(explicitMax: number | undefined): number {
    return explicitMax !== undefined && Number.isFinite(explicitMax) && explicitMax > 0
      ? Math.floor(explicitMax)
      : (parsePositiveInt(process.env.AKAN_MAX_PENDING_INLINE_RSC_BYTES) ?? DEFAULT_MAX_PENDING_INLINE_RSC_BYTES);
  }

  get isEmpty() {
    return !this.#rscChunks.length && !this.#controls.length;
  }

  get #rscBytes() {
    return this.#rscChunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  }

  //? Encoded only when flushed: encoding in the tick that passes the shell on would hold back its socket write.
  pushRsc(chunk: Uint8Array) {
    this.#rscChunks.push(chunk);
    this.#onRscBytes?.(this.#rscBytes);
    this.changed();
  }

  pushRedirect(redirect: SsrLateRedirect) {
    this.#controls.push(this.#encoder.encode(createSoftRedirectScript(redirect, this.#token)));
    this.changed();
  }

  flushTo(controller: ReadableStreamDefaultController<Uint8Array>) {
    if (!this.#isClosed && !this.isEmpty) {
      for (const control of this.#controls.splice(0)) controller.enqueue(control);
      for (const chunk of this.#rscChunks.splice(0))
        controller.enqueue(this.#encoder.encode(createInlineRscScript(chunk, this.#token)));
      controller.enqueue(this.#encoder.encode(SsrInlineScripts.flushTag));
    }
    InlineScriptQueue.#release(this.#drainResolvers);
  }

  async whenRoom() {
    while (!this.#isClosed && this.#rscBytes >= this.#maxRscBytes)
      await new Promise<void>((resolve) => this.#drainResolvers.push(resolve));
  }

  whenChanged() {
    return new Promise<void>((resolve) => this.#changeResolvers.push(resolve));
  }

  changed() {
    InlineScriptQueue.#release(this.#changeResolvers);
  }

  close() {
    this.#isClosed = true;
    InlineScriptQueue.#release(this.#drainResolvers);
    this.changed();
  }

  static #release(resolvers: Array<() => void>) {
    for (const resolve of resolvers.splice(0)) resolve();
  }
}
