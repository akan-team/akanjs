import type { AgentTool } from "../predefinedAdaptor/agentTools.adaptor";
import type { AgentWireMessage, AgentWireToolCall } from "../predefinedAdaptor/llm.adaptor";
import type { AgentLoopClaim } from "./agentLoopTypes";

export class LoopClaim {
  //? Fails closed, as a verdict of `approve` does: a claim that answers anything but `true` runs nothing.
  static async isGranted(claim: AgentLoopClaim | undefined, call: AgentWireToolCall, tool: AgentTool | undefined) {
    return !claim || !tool || (await claim(call, { tool })) === true;
  }

  //? An app claims a call by its id, and some models give one id to a later turn's call, or to two calls of a batch:
  //? the second would read as claimed by another run, and nothing would ever run it.
  static distinct(calls: AgentWireToolCall[], messages: readonly AgentWireMessage[]): AgentWireToolCall[] {
    const taken = new Set(messages.flatMap((message) => (message.toolCalls ?? []).map(({ id }) => id)));
    return calls.map((call) => {
      const id = taken.has(call.id) ? `call_${crypto.randomUUID()}` : call.id;
      taken.add(id);
      return id === call.id ? call : { ...call, id };
    });
  }
}
