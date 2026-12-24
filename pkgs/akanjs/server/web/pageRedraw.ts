import { AkanError } from "akanjs/base";
import type { Logger } from "akanjs/common";

/** Draws a page once more when the worker that drew it ended and the caller was sent none of it. */
export class PageRedraw {
  static readonly #reads = new Set(["GET", "HEAD"]);

  //? Once: a page that ends its worker each time would take the pages beside it down with it for as long as it is asked.
  static async once<T>(req: Request, { pathname }: URL, logger: Logger, draw: () => Promise<T>): Promise<T> {
    try {
      return await draw();
    } catch (error) {
      if (!AkanError.is(error, "rscWorkerStopped") || !PageRedraw.#reads.has(req.method) || req.signal.aborted)
        throw error;
      logger.warn(`[SSR] drawing ${pathname} again: ${error.message}`);
      return await draw();
    }
  }
}
