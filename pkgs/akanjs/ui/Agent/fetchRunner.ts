import { type AgentRunner, ToolRunner } from "use-agentic";
import { TurnCode } from "./TurnCode";
import { unreachableTurn } from "./unreachableTurn";

/** Runs each turn against `<serverHttpUri>/runAgentTurn` (service signals mount unprefixed) through `httpRunner`. */
export const fetchRunner = (options: { fetcher?: typeof globalThis.fetch } = {}): AgentRunner => ({
  async *run(request) {
    let turn: Awaited<ReturnType<typeof TurnCode.read>>;
    try {
      turn = await ToolRunner.raced(TurnCode.read(), request.signal);
    } catch (error) {
      if (request.signal.aborted) throw error;
      TurnCode.tell(error);
      yield await unreachableTurn();
      return;
    }
    yield* turn(request, options);
  },
});
