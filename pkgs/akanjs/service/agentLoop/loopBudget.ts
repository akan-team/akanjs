import type { LlmUsage } from "../predefinedAdaptor/llm.adaptor";
import type { AgentLoopBudget, AgentLoopStop } from "./agentLoopTypes";

export class LoopBudget {
  readonly #budget: AgentLoopBudget;
  #tokens = 0;
  #toolCalls = 0;

  constructor(budget: AgentLoopBudget | undefined) {
    this.#budget = budget ?? {};
  }

  spend({ inputTokens, outputTokens }: LlmUsage) {
    this.#tokens += inputTokens + outputTokens;
  }

  call() {
    this.#toolCalls += 1;
  }

  roundStop(): AgentLoopStop | null {
    const { tokens } = this.#budget;
    return tokens !== undefined && this.#tokens >= tokens ? "budget" : null;
  }

  callStop(): AgentLoopStop | null {
    const { toolCalls } = this.#budget;
    return toolCalls !== undefined && this.#toolCalls >= toolCalls ? "budget" : null;
  }
}
