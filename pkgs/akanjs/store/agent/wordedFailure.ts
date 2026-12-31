import { Translator } from "akanjs/client";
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
  return text === error.message ? error : Object.create(error, { message: { value: text } });
};
