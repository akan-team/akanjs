const quietMs = 5_000;

/**
 * Calls `lost` as the browser's line comes back to a document that has brought nothing for five seconds and never ended.
 * No browser tells of one that broke off: it reads as `loading`, with a placeholder where its late parts belong.
 */
export class RscDocumentLine {
  #heardAt = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isDrawn = false;
  #isBack = false;

  constructor(private readonly lost: () => void) {
    window.addEventListener("online", this.#look);
  }

  heard() {
    this.#heardAt = Date.now();
  }

  /** Only a page that is drawn can be asked for again, and the line may be back before its scripts are. */
  drawn() {
    this.#isDrawn = true;
    if (this.#isBack) this.#look();
  }

  end() {
    this.#isBack = false;
    clearTimeout(this.#timer);
    window.removeEventListener("online", this.#look);
  }

  readonly #look = () => {
    clearTimeout(this.#timer);
    this.#isBack = true;
    if (!this.#isDrawn) return;
    const left = quietMs - (Date.now() - this.#heardAt);
    if (left > 0) this.#timer = setTimeout(this.#look, left);
    else {
      this.end();
      this.lost();
    }
  };
}
