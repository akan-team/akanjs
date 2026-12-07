import type {
  BoundaryResult,
  ExtensionAPI,
  InlineExtension,
  MessageEndEventResult,
  TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import type { CodeAgentTurnError } from "akanjs/common";
import {
  type CodeAgentMessage,
  type CodeAgentToolCall,
  codeAgentArgumentsRefusal,
  codeAgentCloseUnansweredCalls,
  codeAgentTextOf,
  codeAgentToolCalls,
  codeAgentWritesCallAsText,
} from "./codeAgentRepair";

export interface CodeAgentRecoveryOptions {
  /** The required parameters a tool declares, named in a refusal so the model can send them. */
  requiredOf: (toolName: string) => string[] | undefined;
  /** The turn cannot be recovered and ends as `error`, with this cause. */
  onGiveUp: (error: CodeAgentTurnError) => void;
}

const continueCut =
  "Your previous reply was cut off by the output limit. Continue exactly where it stopped, without repeating what you already wrote.";
const callForReal =
  "Your previous reply wrote a tool call out as text, so nothing ran. Make the call through the tool interface, or answer in plain prose.";

/**
 * Keeps a reply the model broke from passing as a finished one: a cut-off answer is continued, a call written as text
 * is asked for again, a refused call is explained in a line, and a call left without a result is given one.
 * Continuations are asked at the engine's `turn_end`, inside its loop: they come before the engine's own reading of a
 * cut-off answer at the end of the run, which drops that answer from the context to compact and retry.
 */
export class CodeAgentRecovery {
  static readonly maxContinuations = 2;
  static readonly maxCallRetries = 1;
  readonly #options: CodeAgentRecoveryOptions;
  #continuations = 0;
  #callRetries = 0;
  #calls = new Map<string, CodeAgentToolCall>();
  #cutOff = false;

  constructor(options: CodeAgentRecoveryOptions) {
    this.#options = options;
  }

  extension(): InlineExtension {
    return {
      name: "akan-recovery",
      factory: (pi: ExtensionAPI) => {
        // Per prompt: a run that continued twice must not leave the next prompt nothing to continue with.
        pi.on("before_agent_start", () => {
          this.#continuations = 0;
          this.#callRetries = 0;
          return undefined;
        });
        pi.on("message_end", (event) => this.#repairResult(event.message));
        // What the model is sent, not what is stored: the record keeps the call exactly as it was left.
        pi.on("context", (event) => {
          const closed = codeAgentCloseUnansweredCalls(event.messages);
          return closed ? { messages: closed } : undefined;
        });
        pi.on("turn_end", (event) => this.#afterReply(event));
      },
    };
  }

  #repairResult(message: CodeAgentMessage): MessageEndEventResult | undefined {
    if (message.role === "assistant") {
      this.#calls = new Map(codeAgentToolCalls(message).map((call) => [call.id, call]));
      this.#cutOff = message.stopReason === "length";
      return undefined;
    }
    if (message.role !== "toolResult" || !message.isError) return undefined;
    const call = this.#calls.get(message.toolCallId);
    if (!call) return undefined;
    const output = codeAgentTextOf(message.content);
    const text = codeAgentArgumentsRefusal(output, call, this.#cutOff, this.#options.requiredOf(call.name));
    if (!text) return undefined;
    return { message: { ...message, content: [{ type: "text", text }] } };
  }

  #afterReply(event: TurnEndEvent): BoundaryResult | undefined {
    const last = event.message;
    if (event.outcome !== "completed" || last.role !== "assistant") return undefined;
    if (last.stopReason === "length" && !codeAgentToolCalls(last).length) {
      // Past the last continuation the turn ends `truncated`, which the event mapper reads from the same message.
      if (this.#continuations >= CodeAgentRecovery.maxContinuations) return undefined;
      this.#continuations += 1;
      return CodeAgentRecovery.#nudge(continueCut);
    }
    if (last.stopReason !== "stop" || !codeAgentWritesCallAsText(last)) return undefined;
    if (this.#callRetries < CodeAgentRecovery.maxCallRetries) {
      this.#callRetries += 1;
      return CodeAgentRecovery.#nudge(callForReal);
    }
    this.#options.onGiveUp({
      kind: "malformed_output",
      message: "The model wrote a tool call out as text instead of making it, so nothing ran.",
    });
    return undefined;
  }

  // Never shown: a host draws the model's continuation, not the instruction that asked for it.
  static #nudge(content: string): BoundaryResult {
    return {
      entries: [{ type: "custom_message", customType: "akan-recovery", content, display: false }],
      continue: true,
    };
  }
}
