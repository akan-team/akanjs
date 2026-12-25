import { type AgentWireMessage, type AgentWireProviderContent, llmProviderOf } from "./llm.adaptor";
import type { OpenaiMessage } from "./openaiDialect";

interface OpenaiKeptPart {
  type?: "reasoning" | "tool_call";
  reasoning_content?: unknown;
  id?: string;
  extra_content?: unknown;
}

/** How a conversation is sent again after its provider refused the reasoning kept with it, or missed some. */
export type OpenaiMend = "unthought" | "signed" | "bare";

export interface OpenaiReplay {
  host?: string;
  mend?: OpenaiMend;
}

//? DeepSeek refuses a request with tools unless the `reasoning_content` of every earlier answer comes back, and Gemini 3
//? one whose calls lost their `extra_content.google.thought_signature`. Both are no part of OpenAI's own wire, so what
//? one host sent goes back to that host alone.
export class OpenaiKept {
  static readonly dialect = "openai";
  //? Google's documented stand-in for the signature of a call Gemini did not make, or whose signature is gone.
  static readonly unsigned = { google: { thought_signature: "skip_thought_signature_validator" } };

  static readonly mends: Readonly<Record<OpenaiMend, string>> = {
    unthought: "with thinking off",
    signed: "with a stand-in for each signature",
    bare: "without it",
  };

  static of(
    reasoning: string | null | undefined,
    calls: { id?: string; extra?: unknown }[],
    host?: string,
  ): AgentWireProviderContent | undefined {
    const content: OpenaiKeptPart[] = [
      ...(typeof reasoning === "string" ? [{ type: "reasoning" as const, reasoning_content: reasoning }] : []),
      ...calls.flatMap(({ id, extra }) =>
        id && extra && typeof extra === "object" ? [{ type: "tool_call" as const, id, extra_content: extra }] : [],
      ),
    ];
    return content.length ? { dialect: OpenaiKept.#named(host), content, unbound: true } : undefined;
  }

  static replayed(sent: OpenaiMessage, message: AgentWireMessage, { host, mend }: OpenaiReplay): OpenaiMessage {
    const kept = mend === "bare" ? [] : OpenaiKept.#partsOf(message.providerContent, host);
    const reasoning = kept.find((part) => part.type === "reasoning")?.reasoning_content;
    const extras = new Map(kept.map((part) => [part.id, part.extra_content]));
    const calls = sent.tool_calls?.map((call, at) => {
      //? Of calls made side by side only the first is signed.
      const extra = mend === "signed" ? (at ? undefined : OpenaiKept.unsigned) : extras.get(call.id);
      return extra && typeof extra === "object" ? { ...call, extra_content: extra } : call;
    });
    return {
      ...sent,
      ...(typeof reasoning === "string" && mend !== "unthought" ? { reasoning_content: reasoning } : {}),
      ...(calls ? { tool_calls: calls } : {}),
    };
  }

  /** Whether a model that asks every answer's reasoning back would miss some; it asks only where there are tools. */
  static lacks({ messages, tools }: { messages: OpenaiMessage[]; tools?: unknown[] }): boolean {
    return !!tools && messages.some((sent) => sent.role === "assistant" && sent.reasoning_content === undefined);
  }

  /** `null` for a refusal that is about something else. */
  static mendOf(reason: string): OpenaiMend | null {
    if (/thought[_ ]signature/i.test(reason)) return "signed";
    if (!/reasoning_content|extra_content/i.test(reason)) return null;
    return /must be passed back|missing|required/i.test(reason) ? "unthought" : "bare";
  }

  static #named(host: string | undefined): string {
    return host ? `${OpenaiKept.dialect}:${llmProviderOf(host)}` : OpenaiKept.dialect;
  }

  //? A caller that names no host has one, so whatever this dialect kept is that host's.
  static #partsOf(own: AgentWireProviderContent | undefined, host: string | undefined): OpenaiKeptPart[] {
    if (!own || !Array.isArray(own.content) || typeof own.dialect !== "string") return [];
    const names = [OpenaiKept.dialect, OpenaiKept.#named(host)];
    if (host ? !names.includes(own.dialect) : own.dialect.split(":")[0] !== OpenaiKept.dialect) return [];
    return own.content.filter((part): part is OpenaiKeptPart => !!part && typeof part === "object");
  }
}
