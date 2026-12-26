import { Transcript } from "use-agentic/wire";
import type { AgentWireMessage } from "../predefinedAdaptor/llm.adaptor";

export class LoopTranscript {
  static wire(messages: readonly AgentWireMessage[]): AgentWireMessage[] {
    return Transcript.wire(LoopTranscript.#answered(messages), { onScreen: false });
  }

  //? An answer that broke off with nothing said after it is written again, as if it had not begun: many models refuse a
  //? request that ends on their own turn, and some gateways one that holds two of them in a row.
  static #answered(messages: readonly AgentWireMessage[]): AgentWireMessage[] {
    return messages.filter(({ cut }, at) => !cut || (messages[at + 1]?.role ?? "assistant") !== "assistant");
  }

  static seen(messages: readonly AgentWireMessage[]): AgentWireMessage[] {
    return Transcript.seen(messages, { onScreen: false });
  }

  //? Security: a summary replaced the results a run would judge, so an unmarked one counts as tainted; a tool message's
  //? mark stands for what clipping took from the results it stores.
  static markedTainted(messages: readonly AgentWireMessage[]): boolean {
    return messages.some(({ summary, tainted }) => tainted ?? !!summary);
  }
}
