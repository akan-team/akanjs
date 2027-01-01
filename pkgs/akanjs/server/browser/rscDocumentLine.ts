const quietMs = 5_000;

/**
 * Calls `lost` as the browser's line comes back to a document that has brought nothing for five seconds and never ended.
 * No browser tells of one that broke off: it reads as `loading`, with a placeholder where its late parts belong.
 */
export class RscDocumentLine {
  #heardAt = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly lost: () => void) {
    window.addEventListener("online", this.#look);
  }

  heard() {
    this.#heardAt = Date.now();
  }

  end() {
    clearTimeout(this.#timer);
    window.removeEventListener("online", this.#look);
  }

  readonly #look = () => {
    clearTimeout(this.#timer);
    const left = quietMs - (Date.now() - this.#heardAt);
    if (left > 0) this.#timer = setTimeout(this.#look, left);
    else {
      this.end();
      this.lost();
    }
  };
}
