/** Chromium's own limit (MediaSessionImpl): a sound this short is an effect, not something to control. */
const SHORT_SOUND_SECONDS = 5;

const CHANGES = [
  "playing",
  "pause",
  "ended",
  "emptied",
  "waiting",
  "seeked",
  "ratechange",
  "volumechange",
  "durationchange",
] as const;

const audible = (element: HTMLMediaElement) =>
  !element.paused &&
  !element.ended &&
  !element.muted &&
  element.volume > 0 &&
  !(element.duration <= SHORT_SOUND_SECONDS);

/** The page's `<audio>` and `<video>` elements that can be heard, attached to the document or not. */
export class SoundingMedia {
  /** What sounds now, in the order it began. */
  readonly #sounding = new Set<HTMLMediaElement>();
  readonly #watched = new WeakSet<HTMLMediaElement>();
  readonly #changed: () => void;
  #current: HTMLMediaElement | null = null;

  constructor(w: Window & typeof globalThis, changed: () => void) {
    this.#changed = changed;
    const watch = (element: HTMLMediaElement) => this.#watch(element);
    // An element that is in no document (`new Audio()`) sends its events to nobody else, so its play() tells of it.
    const { prototype } = w.HTMLMediaElement;
    const { play } = prototype;
    prototype.play = function (this: HTMLMediaElement) {
      watch(this);
      return play.call(this);
    };
    for (const type of ["play", "playing"])
      w.document.addEventListener(
        type,
        ({ target }) => {
          if (target instanceof w.HTMLMediaElement) this.#watch(target);
        },
        true,
      );
  }

  /** The last one that began to sound; it stays when it is paused, so that play brings it back. */
  get current(): HTMLMediaElement | null {
    return this.#current;
  }

  get heard(): boolean {
    // A paused element is silent at once, and its event comes later.
    return [...this.#sounding].some(audible);
  }

  pause(): void {
    for (const element of [...this.#sounding]) element.pause();
  }

  #watch(element: HTMLMediaElement): void {
    if (this.#watched.has(element)) return;
    this.#watched.add(element);
    for (const type of CHANGES) element.addEventListener(type, () => this.#hear(element));
  }

  #hear(element: HTMLMediaElement): void {
    if (audible(element)) {
      if (!this.#sounding.has(element)) this.#current = element;
      this.#sounding.add(element);
    } else if (this.#sounding.delete(element)) this.#current = [...this.#sounding].at(-1) ?? element;
    if (this.#current) this.#changed();
  }
}
