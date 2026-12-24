import { LineReturn } from "../../common/lineReturn";
import { RscFetchFailed } from "./rscMoveErrors";

interface AskedRefresh {
  replayed?: boolean;
}

/** The refresh nobody answered yet: the page on screen stays as it is, and is asked for again as the line returns. */
export class RscRefreshRetry {
  #isOwed = false;
  #asked: AskedRefresh = {};
  readonly #line: LineReturn;
  readonly #bodies = new WeakMap<object, Promise<void>>();

  constructor(refresh: (asked: AskedRefresh) => void) {
    this.#line = new LineReturn(() => refresh(this.#asked));
  }

  asked(refresh: AskedRefresh) {
    this.#isOwed = true;
    this.#asked = refresh;
    this.#line.hold();
  }

  failed() {
    this.#isOwed = true;
    this.#line.owe();
  }

  /** A page change that went unanswered leaves the page on screen, and with it the refresh the change cut short. */
  moveFailed() {
    if (this.#isOwed) this.#line.owe();
  }

  noteBody(page: object, whole: Promise<void>) {
    this.#bodies.set(page, whole);
  }

  /** Settles with the page's last row, and rejects when the line broke before it. */
  whole(page: object): Promise<void> | undefined {
    return this.#bodies.get(page);
  }

  //? What a broken line left out of a page on screen shows a notice in its place, until a refresh brings it.
  mend(page: object, needsRefresh: () => boolean) {
    this.whole(page)?.catch((error: unknown) => {
      if (RscFetchFailed.isUnanswered(error) && needsRefresh()) this.failed();
    });
  }

  settled() {
    this.#isOwed = false;
    this.#line.settle();
  }
}
