import { Translator } from "akanjs/client";
import { type AgentRunner, type RunnerEvent, ToolRunner } from "use-agentic";
import { TurnCode } from "./TurnCode";

const unreachable = async (): Promise<RunnerEvent> => {
  const code = "base.error.serverUnreachable";
  const locale = Translator.getActiveLocale() ?? "en";
  await Translator.ready(locale, code);
  return { type: "error", message: Translator.translateByLocale(locale, code), code };
};

/** Runs each turn against `<serverHttpUri>/runAgentTurn` (service signals mount unprefixed) through `httpRunner`. */
export const fetchRunner = (options: { fetcher?: typeof globalThis.fetch } = {}): AgentRunner => ({
  async *run(request) {
    let turn: Awaited<ReturnType<typeof TurnCode.read>>;
    try {
      turn = await ToolRunner.raced(TurnCode.read(), request.signal);
    } catch (error) {
      if (request.signal.aborted) throw error;
      TurnCode.tell(error);
      yield await unreachable();
      return;
    }
    yield* turn(request, options);
  },
});
