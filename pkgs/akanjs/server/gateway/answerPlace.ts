import type { OpenRequestCaller, OpenRequests, OpenRequestTurn } from "./openRequests";

/** The place of one answer among the long ones: asked for once, held until the answer is over. */
export class AnswerPlace {
  //? Any shorter one costs no more than the open request it is.
  static readonly #shortBytes = 256 * 1024;
  //? One its caller does not read takes about twice its length, up to the 4 MB of a whole place.
  static readonly #wholeBytes = 2 * 1024 * 1024;
  static readonly #parts = 16;

  readonly #places: OpenRequests;
  readonly #caller: OpenRequestCaller;
  #turn: OpenRequestTurn | null = null;

  constructor(places: OpenRequests, caller: OpenRequestCaller) {
    this.#places = places;
    this.#caller = caller;
  }

  /** Takes a place, or a turn at the next, for an answer of `length` bytes; why not, where as many wait as may. */
  claim(length: number): "limit" | "address" | null {
    if (this.#turn || length <= AnswerPlace.#shortBytes) return null;
    const parts = Math.ceil(Math.min(1, length / AnswerPlace.#wholeBytes) * AnswerPlace.#parts);
    const turn = this.#places.queue(this.#caller, parts / AnswerPlace.#parts);
    if (typeof turn === "string") return turn;
    this.#turn = turn;
    return null;
  }

  /** Waits for the place before more than `sentBytes` go out; why it cannot have one, if so. */
  async refusal(sentBytes: number): Promise<string | null> {
    //? One that did not say how long it is may be of any length.
    if (sentBytes > AnswerPlace.#shortBytes && this.claim(Number.POSITIVE_INFINITY))
      return "as many long answers wait for a place as may";
    await this.#turn?.admission;
    return null;
  }

  over() {
    this.#turn?.leave();
  }
}
