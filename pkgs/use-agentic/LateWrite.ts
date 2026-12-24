export type LeaveListener = (write: () => void) => () => void;

export class LateWrite {
  static readonly quietMs = 300;

  static readonly onPageLeave: LeaveListener = (write) => {
    if (typeof window === "undefined") return () => undefined;
    const onHide = () => {
      if (document.visibilityState === "hidden") write();
    };
    window.addEventListener("pagehide", write);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", write);
      document.removeEventListener("visibilitychange", onHide);
    };
  };

  readonly #onLeave: LeaveListener;
  #write: (() => void) | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #stopListening: (() => void) | null = null;

  constructor(onLeave: LeaveListener = LateWrite.onPageLeave) {
    this.#onLeave = onLeave;
  }

  schedule(write: () => void, waitMs = LateWrite.quietMs) {
    this.#write = write;
    if (this.#timer) clearTimeout(this.#timer);
    this.#stopListening ??= this.#onLeave(this.flush);
    this.#timer = setTimeout(this.flush, waitMs);
  }

  flush = () => {
    const write = this.#write;
    this.cancel();
    write?.();
  };

  cancel() {
    if (this.#timer) clearTimeout(this.#timer);
    this.#stopListening?.();
    this.#timer = null;
    this.#stopListening = null;
    this.#write = null;
  }
}
