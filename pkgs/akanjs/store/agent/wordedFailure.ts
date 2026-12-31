import { Translator } from "akanjs/client";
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
  //? A new one, not one made over `error`: a class that keeps its code in a private field throws when read through that.
  const code = failureCodeOf(error);
  return Object.assign(new Error(text, { cause: error }), { error: code, code });
};
