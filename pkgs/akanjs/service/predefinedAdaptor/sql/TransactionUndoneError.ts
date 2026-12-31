import { AkanError } from "akanjs/base";
import { Logger } from "akanjs/common";
import { errorMessageOf } from "../../../common/errorMessageOf";

// Pinned to `process`, as the statement probe is: the app bundle and the framework runtime may each load this file.
const pinned = process as { __akanHearUndone?: (reason: unknown) => void };

/** What is still asked in a transaction that was undone is refused with this, whichever error undid it. */
export class TransactionUndoneError extends AkanError<"transactionUndone"> {
  private constructor(cause: unknown) {
    super(
      "transactionUndone",
      `Not stored, as the transaction it was started in was undone (${errorMessageOf(cause).replace(/\s*\n\s*/g, " ")}): await it in there, or start what has to last where the transaction's error is caught`,
      { cause },
    );
  }

  static by(cause: unknown) {
    pinned.__akanHearUndone ??= TransactionUndoneError.#hear;
    if (!process.listeners("unhandledRejection").includes(pinned.__akanHearUndone))
      process.on("unhandledRejection", pinned.__akanHearUndone);
    return new TransactionUndoneError(cause);
  }

  //? Mostly nobody awaits it, and a script has no other listener: Bun would end the process for it. A listener keeps
  //? Bun from that for any rejection, so one that is not ours is raised again without it.
  static #hear(reason: unknown) {
    const isAlone = process.listenerCount("unhandledRejection") === 1;
    if (!isAlone) return;
    if (AkanError.is(reason, "transactionUndone"))
      return new Logger("Transaction").error(reason.stack ?? reason.message);
    if (pinned.__akanHearUndone) process.off("unhandledRejection", pinned.__akanHearUndone);
    void Promise.reject(reason);
  }
}
