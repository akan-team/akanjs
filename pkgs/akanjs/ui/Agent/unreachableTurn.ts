import { Translator } from "akanjs/client";
import type { RunnerEvent } from "use-agentic";

/** What a turn ends with when the app's server was not reached, in the words the page itself has for it. */
export const unreachableTurn = async (): Promise<RunnerEvent> => {
  const code = "base.error.serverUnreachable";
  const locale = Translator.getActiveLocale() ?? "en";
  await Translator.ready(locale, code);
  return { type: "error", message: Translator.translateByLocale(locale, code), code };
};
