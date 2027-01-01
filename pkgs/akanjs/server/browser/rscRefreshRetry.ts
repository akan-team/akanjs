import { LineReturn } from "../../common/lineReturn";
import { RscFetchFailed } from "./rscMoveErrors";

interface AskedRefresh {
  replayed?: boolean;
  isForRest?: boolean;
}

/** The refresh nobody answered yet: the page on screen stays as it is, and is asked for again as the line returns. */
export class RscRefreshRetry {
  #isOwed = false;
  #asked: AskedRefresh = {};
  readonly #refresh: (asked: AskedRefresh) => void;
  readonly #line: LineReturn;
  readonly #bodies = new WeakMap<object, Promise<void>>();

  constructor(refresh: (asked: AskedRefresh) => void) {
    this.#refresh = refresh;
    this.#line = new LineReturn(() => refresh(this.#asked));
  }

  get isOwed() {
    return this.#isOwed;
  }

  get isForRest() {
    return this.#isOwed && !!this.#asked.isForRest;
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

  /** A change that keeps the page on screen cut the refresh, or gave up the page change that had. */
  cutShort() {
    if (this.#isOwed && !this.#line.owed) this.#refresh(this.#asked);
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
