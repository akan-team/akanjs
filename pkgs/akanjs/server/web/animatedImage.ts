// Bun.Image.metadata() has no frame count and decodes an animated GIF to frame 1, so read the container bytes.

/** Steps through a container: each step passes over `skip` bytes and is handed the `take` bytes after them. */
type FrameWalk = Generator<{ skip: number; take: number }, boolean, Buffer>;

const colorTableSize = (packed = 0): number => ((packed & 0x80) === 0 ? 0 : 3 * 2 ** ((packed & 0x07) + 1));

// Raw `0x2C` counts overcount (the byte occurs in colour tables and LZW data), so every block is stepped over.
function* walkGif(): FrameWalk {
  let skip = colorTableSize((yield { skip: 10, take: 1 })[0]) + 2;
  for (let frames = 0; ;) {
    const [block] = yield { skip, take: 1 };
    if (block === 0x2c) {
      frames += 1;
      if (frames > 1) return true;
      skip = colorTableSize((yield { skip: 8, take: 1 })[0]) + 1;
    } else if (block === 0x21) skip = 1;
    else return false;
    //? Sub-blocks are a `[length][bytes]…[0]` chain, so a frame's payload cannot be skipped by size alone.
    for (let size = -1; size !== 0; skip = size) size = (yield { skip, take: 1 })[0] ?? 0;
  }
}

/** An animated WebP is an extended (`VP8X`) file carrying an `ANIM` chunk; a still one never has it. */
function* walkWebp(): FrameWalk {
  for (let skip = 12; ;) {
    const chunk = yield { skip, take: 8 };
    if (chunk.toString("ascii", 0, 4) === "ANIM") return true;
    const size = chunk.readUInt32LE(4);
    skip = size + (size % 2);
  }
}

/** APNG marks itself with an `acTL` chunk, which the spec requires before the first `IDAT`. */
function* walkPng(): FrameWalk {
  for (let skip = 8; ;) {
    const chunk = yield { skip, take: 8 };
    const id = chunk.toString("ascii", 4, 8);
    if (id === "acTL") return true;
    if (id === "IDAT" || id === "IEND") return false;
    skip = chunk.readUInt32BE(0) + 4;
  }
}

const walks: Partial<Record<string, () => FrameWalk>> = {
  "image/gif": walkGif,
  "image/webp": walkWebp,
  "image/png": walkPng,
};

/** Finds a second frame in a picture whose bytes come in pieces; one cut short is a still one. */
export class FrameWatch {
  readonly #walk: FrameWalk | undefined;
  #step: IteratorResult<{ skip: number; take: number }, boolean>;
  #skipped = 0;
  #taken: Buffer = Buffer.alloc(0);

  constructor(contentType: string) {
    this.#walk = walks[contentType]?.();
    this.#step = this.#walk?.next() ?? { done: true, value: false };
  }

  get isAnimated() {
    return this.#step.done === true && this.#step.value;
  }

  take(chunk: Buffer) {
    for (let offset = 0; !this.#step.done;) {
      const { skip, take } = this.#step.value;
      const passed = Math.min(skip - this.#skipped, chunk.length - offset);
      this.#skipped += passed;
      const found = chunk.subarray(offset + passed, offset + passed + take - this.#taken.length);
      offset += passed + found.length;
      this.#taken = this.#taken.length ? Buffer.concat([this.#taken, found]) : found;
      if (this.#taken.length < take) return;
      this.#step = this.#walk?.next(this.#taken) ?? this.#step;
      this.#skipped = 0;
      this.#taken = Buffer.alloc(0);
    }
  }
}

export const isAnimatedImage = (buffer: Buffer, contentType: string): boolean => {
  const frames = new FrameWatch(contentType);
  frames.take(buffer);
  return frames.isAnimated;
};
