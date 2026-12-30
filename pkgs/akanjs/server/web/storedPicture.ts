import { type ImageFacts, ImageMark } from "./imageMark";
import { ImageOptimizerError } from "./imageOptimizerError";
import { LimitedRead, type ReadLimits } from "./limitedRead";
import type { StoredFiles } from "./storedFiles";

/** A picture of the app's storage: read on every request to see whether it changed, in memory only to be worked on. */
export class StoredPicture {
  readonly #files: StoredFiles;
  readonly #pathname: string;
  readonly #asked: Request;
  readonly #limits: ReadLimits;

  constructor(files: StoredFiles, pathname: string, asked: Request, limits: ReadLimits) {
    this.#files = files;
    this.#pathname = pathname;
    this.#asked = asked;
    this.#limits = limits;
  }

  /** `null` for one the browser is to fetch itself, as it is too large or its storage too slow. */
  async factsOf(answer: Response): Promise<ImageFacts | null> {
    const mark = new ImageMark(Bun.file(this.#pathname).type);
    try {
      for await (const chunk of new LimitedRead(this.#limits, this.#asked.signal).chunksOf(answer)) mark.take(chunk);
      return mark.end();
    } catch (error) {
      if (error instanceof ImageOptimizerError) return null;
      throw error;
    }
  }

  /** Its bytes, or `null` once it is another picture or gone: its own route tells the browser which. */
  async read({ upstreamTag }: ImageFacts): Promise<Buffer | null> {
    const read = new LimitedRead(this.#limits);
    try {
      //? Others may have joined the request that asked first, so this goes on where its caller leaves.
      const answer = await read.step(this.#files.readAgain(this.#pathname, this.#asked));
      const buffer = answer?.ok ? await read.bufferOf(answer) : null;
      return buffer && ImageMark.tagOf(buffer) === upstreamTag ? buffer : null;
    } catch {
      return null;
    }
  }
}
