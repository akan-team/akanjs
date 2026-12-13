import { Compaction } from "use-agentic/wire";
import type { AgentWireMessage, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
import { LoopLent } from "./loopLent";

export class LoopCompaction {
  static tokensOf(messages: readonly AgentWireMessage[]): number {
    return Compaction.tokensOf(LoopLent.unlent([...messages]), { onScreen: false });
  }

  //? A deferred tool's definition is sent but not read until a later round lists it.
  static frameTokensOf({ messages: _messages, deferred: _deferred, ...frame }: LlmTurnRequest): number {
    return Compaction.frameTokensOf(frame);
  }

  static cutAt(messages: readonly AgentWireMessage[], keep: number): number {
    return Compaction.cutAt(messages, keep, { toolRunsAsOne: true });
  }

  static message(
    summary: string,
    tainted?: boolean,
    toolkits: string[] = [],
    foundTools: string[] = [],
  ): AgentWireMessage {
    return {
      ...Compaction.message(summary),
      ...(tainted === undefined ? {} : { tainted }),
      ...(toolkits.length ? { toolkits } : {}),
      ...(foundTools.length ? { foundTools } : {}),
    };
  }
}
