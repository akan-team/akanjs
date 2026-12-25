import type { ContentEncoding } from "../contentEncoding";
import { PackedChunk } from "../shared/packedChunk";
import { StreamCompressor } from "../streamCompressor";

interface RenderMessage {
  type: string;
  requestId?: string;
  data?: Uint8Array;
}

interface EncodedRender {
  encoding: ContentEncoding;
  compressor: StreamCompressor | null;
}

/**
 * The worker's side of the one channel all its pages share. The serving process reads it once a turn of its loop, and
 * at most what the pipe holds, some 450 KB: sent as they were written, three pages filled it, and each one after them
 * waited behind every page before it. So page bytes leave the worker compressed.
 */
export class RscRenderChannel {
  readonly #post: (message: unknown) => void;
  readonly #encoded = new Map<string, EncodedRender>();

  constructor(post: (message: unknown) => void) {
    this.#post = post;
  }

  /** Bytes of this render go out in `encoding`, for a caller who hands them on as they are. */
  encode(requestId: string, encoding: ContentEncoding): void {
    this.#encoded.set(requestId, { encoding, compressor: null });
  }

  /** The render is over: one that was answered whole has been let go of by its `end`. */
  close(requestId: string): void {
    this.#encoded.get(requestId)?.compressor?.stop();
    this.#encoded.delete(requestId);
  }

  readonly send = (message: unknown): void => {
    const { type, requestId, data } = message as RenderMessage;
    const encoded = requestId === undefined ? undefined : this.#encoded.get(requestId);
    if (requestId === undefined || !encoded) {
      this.#post(type === "chunk" && data ? { type, requestId, ...PackedChunk.of(data) } : message);
      return;
    }
    if (type === "meta") this.#post({ ...(message as object), encoding: encoded.encoding });
    else if (type === "chunk" && data) this.#compress(requestId, encoded, data);
    else if (type === "end") this.#end(requestId, encoded, message);
    else this.#post(message);
  };

  #compress(requestId: string, encoded: EncodedRender, data: Uint8Array): void {
    encoded.compressor ??= new StreamCompressor(encoded.encoding, {
      onData: (chunk) => this.#post({ type: "chunk", requestId, data: PackedChunk.exact(chunk) }),
      onError: (error) => this.#fail(requestId, error),
    });
    encoded.compressor.write(data);
  }

  #end(requestId: string, { compressor }: EncodedRender, message: unknown): void {
    this.#encoded.delete(requestId);
    if (!compressor) this.#post(message);
    else
      void compressor.end().then(
        () => this.#post(message),
        () => undefined,
      );
  }

  #fail(requestId: string, error: Error): void {
    this.close(requestId);
    this.#post({ type: "error", requestId, message: error.message });
  }
}
