import { AkanError } from "akanjs/base";
import { type RestRefusal, RestRequestError } from "./restRequestError";

export class OutsideRefusal {
  /** The error of the app that called: the outside service's own status and body. */
  static of(refusal: RestRefusal): RestRequestError {
    const error = new RestRequestError("requestFailed", refusal.body, { statusCode: refusal.status, data: refusal });
    //? A log line prints the stack, whose first line is then the call's name instead of the outside service's body.
    error.stack = OutsideRefusal.#named(refusal).stack;
    return error;
  }

  //? By code and shape, not by class: a server bundle and main.js each carry a copy of `RestRequestError`.
  static is(error: unknown): error is AkanError<"requestFailed", RestRefusal> & { data: RestRefusal } {
    const isRequestFailed = AkanError.is(error) && error.code === "requestFailed";
    return isRequestFailed && typeof (error.data as Partial<RestRefusal> | undefined)?.host === "string";
  }

  /**
   * What a server answers, logs and reports for `error` when nothing caught it. A refusal is its own 502: the outside
   * 401 or 404 is about this app's key and address, and would tell a visitor that their session is over or their page is
   * gone. Anything else is itself.
   */
  static served(error: unknown): unknown {
    if (!OutsideRefusal.is(error)) return error;
    const served = OutsideRefusal.#named(error.data);
    served.stack = error.stack;
    return served;
  }

  static messageOf(error: unknown): string {
    const served = OutsideRefusal.served(error);
    return served instanceof Error ? served.message : String(served);
  }

  static #named({ method, host, status }: RestRefusal) {
    return new AkanError("requestFailed", `${method} ${host} answered ${status}`, {
      statusCode: 502,
      data: { method, host, status },
    });
  }
}
