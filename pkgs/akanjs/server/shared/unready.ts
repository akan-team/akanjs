import { SignalFailure } from "../../signal/SignalFailure";

/** What a page read is away for now. `seconds` is the wait its API call was given, if any. */
export interface Unready {
  seconds?: number;
}

export class UnreadyAnswer {
  static readonly status = 503;

  /** By the API's own rule, so that a page and the call it could not finish give one answer. */
  static of(error: unknown): Unready | null {
    if (SignalFailure.statusOf(error) !== UnreadyAnswer.status) return null;
    const seconds = SignalFailure.headersOf(error, UnreadyAnswer.status)["Retry-After"];
    return seconds === undefined ? {} : { seconds: Number(seconds) };
  }

  static name(headers: Headers, unready: Unready | null | undefined) {
    if (unready?.seconds !== undefined) headers.set("Retry-After", String(unready.seconds));
    return headers;
  }
}
