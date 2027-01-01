import { isServerReached } from "./serverReach";

//* A page asleep runs no timer, so its silence is counted in turns of one and not read off a clock.
export const turnMs = 5_000;
export const turnsAMinute = 60_000 / turnMs;
const reachMs = 30_000;

export interface UploadOnLine {
  /** Turns without a sign since it began or since the last one. */
  quiet: number;
  /** The turns it is given: a minute's while its bytes go out, and more where the page cannot tell. */
  limit: number;
  isWhole: boolean;
  lose: () => void;
}

/** The uploads of a page to one server, which share its line and the connections a browser opens to it. */
export class UploadLine {
  static readonly #lines = new Map<string, UploadLine>();
  readonly #uploads = new Set<UploadOnLine>();
  readonly #ask: () => Promise<boolean>;
  #timer?: ReturnType<typeof setInterval>;
  #quiet = 0;
  #askAt = turnsAMinute;
  #missed = 0;
  /** Another one since a question was asked makes its answer void. */
  #signs = 0;

  constructor(ask: () => Promise<boolean>) {
    this.#ask = ask;
  }

  static to(url: string, socketUrl: string): UploadLine {
    const { origin } = new URL(url, typeof location === "undefined" ? undefined : location.href);
    const line = UploadLine.#lines.get(origin) ?? new UploadLine(() => isServerReached(url, reachMs, socketUrl));
    UploadLine.#lines.set(origin, line);
    return line;
  }

  join(upload: UploadOnLine): () => void {
    if (!this.#uploads.size) {
      this.sign();
      this.#timer = setInterval(() => this.#turn(), turnMs);
      window.addEventListener("online", this.#hurry);
    }
    this.#uploads.add(upload);
    return () => {
      this.#uploads.delete(upload);
      if (this.#uploads.size) return;
      clearInterval(this.#timer);
      window.removeEventListener("online", this.#hurry);
    };
  }

  /** A part of any of them went out, or an answer came: the line carries, and those that wait for it have their time. */
  sign() {
    this.#signs += 1;
    this.#quiet = 0;
    this.#askAt = turnsAMinute;
    this.#missed = 0;
    for (const upload of this.#uploads) upload.quiet = 0;
  }

  #turn() {
    this.#quiet += 1;
    for (const upload of this.#uploads) {
      upload.quiet += 1;
      if (upload.quiet > upload.limit) upload.lose();
    }
    if (this.#quiet >= this.#askAt && this.#unsure().length) void this.#question();
  }

  #unsure(): UploadOnLine[] {
    return [...this.#uploads].filter(({ quiet, limit }) => limit > turnsAMinute && quiet >= turnsAMinute);
  }

  //? Twice in a row: a server that works on a file without a pause answers nothing else either, and has the file.
  async #question() {
    const [signs, askedAt] = [this.#signs, this.#quiet];
    this.#askAt = Number.POSITIVE_INFINITY;
    const isReached = await this.#ask();
    if (signs !== this.#signs) return;
    this.#missed = isReached ? 0 : this.#missed + 1;
    this.#askAt = askedAt + (isReached ? turnsAMinute : reachMs / turnMs);
    if (this.#missed > 1) for (const upload of this.#unsure()) upload.lose();
  }

  //? A request from before the line went away is seldom answered after it is back.
  readonly #hurry = () => {
    for (const upload of this.#uploads)
      if (upload.isWhole) upload.quiet = Math.max(upload.quiet, upload.limit - turnsAMinute);
  };
}
