import type { ContextEvent } from "@earendil-works/pi-coding-agent";

/** The engine's message union is not re-exported from its package entry, so it is recovered from an event. */
export type CodeAgentMessage = ContextEvent["messages"][number];

export interface CodeAgentToolCall {
  id: string;
  name: string;
  /** The engine's parse error, with the raw text the model sent, when the arguments were not a JSON object. */
  argumentsError?: string;
}

const recordOf = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

export const codeAgentToolCalls = (message: CodeAgentMessage | undefined): CodeAgentToolCall[] => {
  if (message?.role !== "assistant") return [];
  return message.content.flatMap((block) => {
    const call = recordOf(block);
    if (call?.type !== "toolCall" || typeof call.id !== "string" || typeof call.name !== "string") return [];
    return [
      {
        id: call.id,
        name: call.name,
        ...(typeof call.argumentsError === "string" ? { argumentsError: call.argumentsError } : {}),
      },
    ];
  });
};

export const codeAgentTextOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (recordOf(part)?.type === "text" ? String(recordOf(part)?.text ?? "") : "")).join("");
};

/** Tells the model what an unanswered call means, which the engine's own "No result provided" does not. */
export const codeAgentOutcomeUnknown =
  "No result was recorded for this call: the agent stopped before it returned. It may have finished, failed, or still be running. Check the actual state (read the file, list the folder) before relying on it. This is not permission to run it again.";

const unanswered = (call: CodeAgentToolCall) =>
  ({
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text: codeAgentOutcomeUnknown }],
    isError: true,
    timestamp: Date.now(),
  }) as CodeAgentMessage;

/**
 * Gives every call with no result one that says its outcome is unknown: a process stopped mid-call leaves the call in
 * the record and its result nowhere. The engine drops a failed or aborted answer before sending, so its calls are left
 * alone, or their results would arrive without the call. Returns undefined when nothing was missing.
 */
export const codeAgentCloseUnansweredCalls = (messages: CodeAgentMessage[]): CodeAgentMessage[] | undefined => {
  const closed: CodeAgentMessage[] = [];
  let pending: CodeAgentToolCall[] = [];
  const answered = new Set<string>();
  let changed = false;
  const close = () => {
    for (const call of pending) {
      if (answered.has(call.id)) continue;
      closed.push(unanswered(call));
      changed = true;
    }
    pending = [];
    answered.clear();
  };
  for (const message of messages) {
    if (message.role === "toolResult") {
      answered.add(message.toolCallId);
      closed.push(message);
      continue;
    }
    close();
    if (message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted")
      pending = codeAgentToolCalls(message);
    closed.push(message);
  }
  close();
  return changed ? closed : undefined;
};

const requiredText = (required: string[] | undefined) =>
  required?.length ? ` Its required parameters: ${required.join(", ")}.` : "";

// Past this many characters the engine's echo of the sent arguments costs more context than it explains.
const echoLimit = 300;

/**
 * A one-line diagnosis in place of the engine's refusal, which repeats every character of the arguments the model
 * sent: a cut-off `write` would come back as a second copy of the text that did not fit. Undefined for any other error.
 */
export const codeAgentArgumentsRefusal = (
  output: string,
  call: CodeAgentToolCall,
  cutOff: boolean,
  required: string[] | undefined,
): string | undefined => {
  if (cutOff)
    return `The ${call.name} call did not run: the reply hit the output limit, so its arguments were cut off. Sent whole again it would be cut off again: split the work into smaller calls, such as writing the file in parts or editing one section at a time.`;
  if (call.argumentsError)
    return `The ${call.name} call did not run: its arguments were not valid JSON. Call it again with a JSON object of its declared parameters, and split long content across several calls.${requiredText(required)}`;
  const echo = output.indexOf("\n\nReceived arguments:\n");
  if (!output.startsWith("Validation failed for tool") || echo < 0) return undefined;
  if (output.length - echo <= echoLimit) return undefined;
  return `${output.slice(0, echo)}\n\nThe arguments sent are not repeated here.${requiredText(required)}`;
};

const toolCallMarkup = [
  /<\/?(?:tool_calls?|function_calls?|tool_use)\b[^>]*>/i,
  /<invoke\s+name\s*=/i,
  // DeepSeek's `<｜tool▁calls▁begin｜>`, and the `<|tool_call|>` family of other open models.
  /<[|｜][^>\n]{0,12}tool[▁_ ]?calls?/i,
  /\[TOOL_CALLS\]/,
];

/** An answer that wrote a call out as text, which runs nothing; markup quoted in code is an answer about markup. */
export const codeAgentWritesCallAsText = (message: CodeAgentMessage | undefined) => {
  if (message?.role !== "assistant" || codeAgentToolCalls(message).length) return false;
  const prose = codeAgentTextOf(message.content)
    .replace(/```[\s\S]*?(?:```|$)/g, "")
    .replace(/`[^`\n]*`/g, "");
  return toolCallMarkup.some((pattern) => pattern.test(prose));
};
