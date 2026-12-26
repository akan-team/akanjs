import { Compaction } from "use-agentic/wire";
import type { AgentWireMessage, LlmTurnRequest } from "../predefinedAdaptor/llm.adaptor";
import { LoopLent } from "./loopLent";

const sections = [
  ["Request", "What the user asked for, and how that changed since."],
  ["Constraints", 'Every rule, preference and limit the user set, or "(none)".'],
  ["Facts", "What the tool results said that still matters, with exact ids, names, dates and numbers."],
  ["Done", "What was finished, written or decided, and by which call."],
  ["Errors", 'Each call that failed and what came of it, or "(none)".'],
  ["Remaining", "What is still left to do for the request, the next action first."],
] as const;

export class LoopCompaction {
  static readonly instruction = [
    Compaction.instruction,
    'Write it in the language the user writes in, under exactly these headings, each as "## <heading>":',
    ...sections.map(([name, guide]) => `## ${name}\n${guide}`),
    "A text marked as cut goes on after what is shown: do not take the shown part for all of it.",
  ].join("\n\n");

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

  //? One character for each of `tokens` is a quarter of the request that grew too long, so the summary's call fits.
  static digest(messages: readonly AgentWireMessage[], tokens: number): string {
    return Compaction.digest(messages, Math.max(Compaction.digestChars, Math.floor(tokens)));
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
