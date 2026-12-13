import { Transcript } from "use-agentic/wire";
import type { AgentWireMessage } from "../predefinedAdaptor/llm.adaptor";

export class LoopTranscript {
  static wire(messages: readonly AgentWireMessage[]): AgentWireMessage[] {
    return Transcript.wire(messages, { onScreen: false });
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
