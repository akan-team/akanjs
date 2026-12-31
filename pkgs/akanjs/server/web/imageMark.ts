import { createHash } from "node:crypto";
import { imageTypeOf } from "../../common/imageTypeOf";
import { FrameWatch, isAnimatedImage } from "./animatedImage";

export interface ImageFacts {
  contentType: string;
  animated: boolean;
  upstreamTag: string;
  bytes: number;
}

/** Learns what a picture is as its bytes pass, so that it need not be in memory whole. */
export class ImageMark {
  //? As many as `imageTypeOf` looks at.
  static readonly #headBytes = 256;
  readonly #declaredType: string;
  readonly #hash = createHash("sha256");
  #bytes = 0;
  #head: Buffer = Buffer.alloc(0);
  #contentType = "";
  #frames: FrameWatch | null = null;

  constructor(declaredType: string) {
    this.#declaredType = declaredType;
  }

  static tagOf(buffer: Buffer) {
    return `"${createHash("sha256").update(buffer).digest("base64url")}"`;
  }

  static factsOf(buffer: Buffer, declaredType: string, upstreamTag = ImageMark.tagOf(buffer)): ImageFacts {
    const contentType = imageTypeOf(buffer) || declaredType;
    return { contentType, animated: isAnimatedImage(buffer, contentType), upstreamTag, bytes: buffer.length };
  }

  take(chunk: Buffer) {
    this.#hash.update(chunk);
    this.#bytes += chunk.length;
    if (this.#frames) return this.#frames.take(chunk);
    this.#head = this.#head.length ? Buffer.concat([this.#head, chunk]) : chunk;
    if (this.#head.length >= ImageMark.#headBytes) this.#watchFrames();
  }

  end(): ImageFacts {
    const { isAnimated } = this.#frames ?? this.#watchFrames();
    const upstreamTag = `"${this.#hash.digest("base64url")}"`;
    return { contentType: this.#contentType, animated: isAnimated, upstreamTag, bytes: this.#bytes };
  }

  #watchFrames() {
    this.#contentType = imageTypeOf(this.#head) || this.#declaredType;
    this.#frames = new FrameWatch(this.#contentType);
    this.#frames.take(this.#head);
    this.#head = Buffer.alloc(0);
    return this.#frames;
  }
}
