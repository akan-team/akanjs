import { Translator } from "akanjs/client";
import { FailureCode } from "akanjs/common";
import { failureCodeOf } from "use-agentic/wire";
import { pageLocale } from "../../client/makePageProto";
import { actionErrorMessageOf, actionErrorTextKey } from "../actionErrorMessage";

/** A tool's failure in the sentence the page itself would show, beside the key that a result's `code` is read from. */
export const wordedFailure = async (error: unknown): Promise<unknown> => {
  if (!(error instanceof Error)) return error;
  const key = actionErrorTextKey(error);
  //? It ends in "Please try again", which a person may weigh; a model would write twice what may have gone through.
  if (key === "base.error.requestFailed") return error;
  await Translator.ready(pageLocale(), key);
  const text = actionErrorMessageOf(error);
  if (text === error.message) return error;
  //? The code by value, as a class that keeps its own in a private field throws when it is read through another object.
  //? `error` holds a key alone: one worded twice, as a chat's own surface lent to a run is, would read a code as its text.
  const code = failureCodeOf(error);
  const named = FailureCode.isKey(code) ? code : undefined;
  return Object.create(error, { message: { value: text }, error: { value: named }, code: { value: code } });
};
