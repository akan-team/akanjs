import type {
  AgentWireAttachment,
  AgentWireMessage,
  AgentWireToolResult,
  LlmTurnRequest,
} from "./predefinedAdaptor/llm.adaptor";

/** The file to send, or why it is not read. */
export type FileReading = (attachment: AgentWireAttachment) => AgentWireAttachment | string;

/** Swaps each file `read` gives a reason for with a note; dropped silently, it is guessed at from its name. */
export class UnreadFiles {
  static noted(request: LlmTurnRequest, read: FileReading): LlmTurnRequest {
    if (!request.messages.some(UnreadFiles.#carriesFiles)) return request;
    return { ...request, messages: request.messages.map((message) => UnreadFiles.#message(message, read)) };
  }

  static #carriesFiles(message: AgentWireMessage): boolean {
    return !!message.attachments?.length || !!message.toolResults?.some((result) => result.attachments?.length);
  }

  static #message(message: AgentWireMessage, read: FileReading): AgentWireMessage {
    const { attachments = [], ...rest } = message;
    const own = message.toolResults
      ? { ...rest, toolResults: message.toolResults.map((result) => UnreadFiles.#result(result, read)) }
      : rest;
    if (!attachments.length) return own;
    const kept: AgentWireAttachment[] = [];
    const notes: string[] = [];
    for (const attachment of attachments) {
      const answer = read(attachment);
      if (typeof answer === "string") notes.push(UnreadFiles.#note(attachment, answer));
      else kept.push(answer);
    }
    return {
      ...own,
      ...(kept.length ? { attachments: kept } : {}),
      ...(notes.length ? { text: [message.text, ...notes].filter(Boolean).join("\n\n") } : {}),
    };
  }

  //* A tool message has no text a provider mapping reads, so the note stands where the file stood, as a `text` one.
  static #result(result: AgentWireToolResult, read: FileReading): AgentWireToolResult {
    if (!result.attachments?.length) return result;
    const attachments = result.attachments.map((attachment) => {
      const answer = read(attachment);
      if (typeof answer !== "string") return answer;
      return { name: attachment.name, mimeType: attachment.mimeType, text: UnreadFiles.#note(attachment, answer) };
    });
    return { ...result, attachments };
  }

  static #note({ name, mimeType }: AgentWireAttachment, why: string): string {
    return `[Attachment not read: ${name} (${mimeType}) — ${why}. Tell the user it was not read instead of guessing what it holds, and ask for the text if the answer needs it.]`;
  }
}
