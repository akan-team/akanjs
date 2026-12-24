import { normalizeHref } from "./rscClientCache";
import { chunkServedAgain, claimEmptiedPageReload } from "./rscClientChunks";
import { RscDocumentLoad } from "./rscDocumentLoad";

export class RscEmptiedPage {
  //? React takes the whole page away on an error no boundary caught. A failed fetch that can pass is left alone on a
  //? page that still shows something, but an empty one would stay so until the person reloads.
  static readonly recover = (error: unknown): void => {
    void chunkServedAgain(error).then((chunk) => {
      if (!chunk || RscDocumentLoad.isUnderWay || !claimEmptiedPageReload(chunk)) return;
      RscDocumentLoad.start(normalizeHref(window.location.href), true, error);
    });
  };
}
