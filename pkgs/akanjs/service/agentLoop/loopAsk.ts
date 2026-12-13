import { askUserTool } from "use-agentic/wire";
import type { AgentTool } from "../predefinedAdaptor/agentTools.adaptor";
import type { AgentWireToolCall, AgentWireToolResult } from "../predefinedAdaptor/llm.adaptor";

export class LoopAsk {
  static readonly toolName = askUserTool.name;
  static readonly tool: AgentTool = { ...askUserTool, readOnly: true };
  static readonly noQuestion = "askUser needs a question to ask.";

  readonly #on: boolean;

  constructor(on: boolean | undefined) {
    this.#on = on === true;
  }

  isMeta(name: string): boolean {
    return this.#on && name === LoopAsk.toolName;
  }

  listed(): AgentTool[] {
    return this.#on ? [LoopAsk.tool] : [];
  }

  static refusalOf({ id, name, args }: AgentWireToolCall): AgentWireToolResult | null {
    const question = typeof args.question === "string" ? args.question.trim() : "";
    return question ? null : { id, name, error: LoopAsk.noQuestion };
  }
}
