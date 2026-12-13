import type { MessageAttachment, ToolCallRequest, TranscriptMessage, WireMessage, WireToolResult } from "./types";

export interface SeenOptions {
  onScreen?: boolean;
}

type ResultOf<M extends WireMessage> = NonNullable<M["toolResults"]>[number];
type CallOf<M extends WireMessage> = NonNullable<M["toolCalls"]>[number];

/**
 * The transcript's own invariant, in one place because three paths break it: a turn stopped between a tool call
 * and its result, a transcript restored from storage mid-turn, and a stored transcript capped to its newest
 * messages, which can cut a call away from the result answering it.
 *
 * Every provider dialect requires each tool call to be answered by a result and each result to answer a call the
 * request carries. A transcript that breaks the pairing is not degraded — it is refused, on this turn and on
 * every later one, so the conversation is over until the user clears it. Which is why the repair runs where the
 * transcript is assembled rather than where each hole is made.
 */
export class Transcript {
  static readonly unanswered = "The turn was stopped before this call ran.";

  /** What one turn posts: no host-only message, no unanswered call, no result answering a call nobody sees. */
  static wire<M extends TranscriptMessage>(messages: readonly M[], options: SeenOptions = {}): M[] {
    return Transcript.sanitize(
      Transcript.seen(
        messages.filter((message) => !message.local),
        options,
      ).map(Transcript.#sent),
    );
  }

  /**
   * A file a tool returned before the user's latest message, as a note in its place. A picture costs a turn over a
   * thousand tokens and would ride every turn after the one that asked for it; a later question about it calls the
   * tool again, which is why the note says to — and to do it while the picture is on screen, where a tool can reach it.
   */
  static seen<M extends TranscriptMessage>(messages: readonly M[], { onScreen = true }: SeenOptions = {}): M[] {
    const latest = messages.findLastIndex(
      (message) => message.role === "user" && !message.summary && !message.local && !message.context,
    );
    if (latest <= 0) return [...messages];
    return messages.map((message, at) =>
      at < latest && message.toolResults?.some(Transcript.#carriesFile)
        ? { ...message, toolResults: message.toolResults.map((result) => Transcript.#noted(result, onScreen)) }
        : message,
    );
  }

  static #carriesFile(result: WireToolResult): boolean {
    return !!result.attachments?.some((attachment) => !attachment.text);
  }

  static #noted<R extends WireToolResult>(result: R, onScreen: boolean): R {
    if (!Transcript.#carriesFile(result)) return result;
    const again = onScreen ? `call ${result.name} again while it is on screen` : `call ${result.name} again`;
    const attachments = result.attachments?.map(
      (attachment): MessageAttachment =>
        attachment.text
          ? attachment
          : {
              name: attachment.name,
              mimeType: attachment.mimeType,
              text: `[Seen earlier and no longer attached. To look at it again, ${again}.]`,
            },
    );
    return { ...result, attachments };
  }

  static #sent<M extends TranscriptMessage>(message: M): M {
    const unmeasured = Transcript.unmeasured(message);
    return unmeasured.errorCode ? { ...unmeasured, errorCode: undefined } : unmeasured;
  }

  /** A message without the provider's count for its turn — what the wire carries and what a compaction keeps. */
  static unmeasured<M extends TranscriptMessage>(message: M): M {
    return message.usage ? { ...message, usage: undefined } : message;
  }

  static sanitize<M extends WireMessage>(messages: readonly M[], openCallId?: string): M[] {
    const unanswered = Transcript.#unanswered(messages, openCallId);
    const owed = new Map<string, number>();
    const kept: M[] = [];
    for (const [at, message] of messages.entries()) {
      if (message.role === "tool") {
        //? A retried run may store one tool message twice, and a provider refuses two results for one call.
        const results = (message.toolResults ?? []).filter((result) => Transcript.#take(owed, result.id));
        if (results.length) Transcript.#answer(kept, { ...message, toolResults: results });
        continue;
      }
      if (message.role === "assistant" && !Transcript.carries(message)) continue;
      kept.push(message);
      const calls = message.toolCalls ?? [];
      for (const call of calls) owed.delete(call.id);
      for (const call of calls) owed.set(call.id, (owed.get(call.id) ?? 0) + 1);
      const stopped = unanswered.get(at) ?? [];
      // Answered rather than erased: what the agent tried to do is the transcript's, and a model told the call
      // was stopped asks again, where one shown no call at all answers as if it had the result.
      if (stopped.length)
        Transcript.#answer(kept, {
          role: "tool",
          toolResults: stopped.map((call) => ({ id: call.id, name: call.name, error: Transcript.unanswered })),
        } as M);
    }
    return kept;
  }

  //? Read from the end, as a result answers the nearest call before it: some models reuse an id across turns, and by id
  //? alone the earlier turn's result would make a later call nothing answered look answered.
  static #unanswered(messages: readonly WireMessage[], openCallId?: string): Map<number, ToolCallRequest[]> {
    const waiting = new Map<string, number>();
    const unanswered = new Map<number, ToolCallRequest[]>();
    for (let at = messages.length - 1; at >= 0; at -= 1) {
      const { toolCalls = [], toolResults = [] } = messages[at] ?? {};
      for (const result of toolResults) waiting.set(result.id, (waiting.get(result.id) ?? 0) + 1);
      const stopped = toolCalls.filter((call) => !Transcript.#take(waiting, call.id) && call.id !== openCallId);
      if (stopped.length) unanswered.set(at, stopped);
      for (const call of toolCalls) waiting.delete(call.id);
    }
    return unanswered;
  }

  //? Counted, not a set of ids: a model may give two calls of one batch the same id, and each is owed its own result.
  static #take(counts: Map<string, number>, id: string): boolean {
    const left = counts.get(id) ?? 0;
    if (left > 0) counts.set(id, left - 1);
    return left > 0;
  }

  //? A batch may be stored one tool message a call, and OpenAI's dialect puts a message's pictures straight after its
  //? answers, which between two of them leaves a call unanswered when the next non-tool message arrives.
  static #answer<M extends WireMessage>(kept: M[], message: M) {
    const last = kept.at(-1);
    if (last?.role !== "tool") kept.push(message);
    else
      kept[kept.length - 1] = { ...last, toolResults: [...(last.toolResults ?? []), ...(message.toolResults ?? [])] };
  }

  /** An empty assistant message is a draft a reload or an abort caught before it said anything. */
  static carries(message: WireMessage) {
    return (
      !!message.text ||
      !!message.error ||
      !!message.toolCalls?.length ||
      !!message.attachments?.length ||
      !!message.references?.length
    );
  }

  static pending<M extends WireMessage>(messages: readonly M[]): CallOf<M>[] {
    const at = messages.findLastIndex((message) => message.role !== "tool");
    const last = messages[at];
    if (last?.role !== "assistant" || !last.toolCalls?.length) return [];
    const answers = new Map<string, number>();
    for (const { id } of Transcript.results(messages.slice(at + 1))) answers.set(id, (answers.get(id) ?? 0) + 1);
    return last.toolCalls.filter((call) => !Transcript.#take(answers, call.id));
  }

  //? Paired as `sanitize` pairs them, a result with the nearest call before it by that id; one no call is owed has none.
  static answered<M extends WireMessage>(messages: readonly M[]): [ResultOf<M>, CallOf<M> | undefined][] {
    const owed = new Map<string, CallOf<M>[]>();
    const pairs: [ResultOf<M>, CallOf<M> | undefined][] = [];
    for (const message of messages) {
      if (message.role === "tool") {
        for (const result of message.toolResults ?? []) pairs.push([result, owed.get(result.id)?.shift()]);
        continue;
      }
      const calls: CallOf<M>[] = message.toolCalls ?? [];
      for (const call of calls) owed.delete(call.id);
      for (const call of calls) owed.set(call.id, [...(owed.get(call.id) ?? []), call]);
    }
    return pairs;
  }

  static results<M extends WireMessage>(messages: readonly M[]): ResultOf<M>[] {
    return messages.flatMap((message): ResultOf<M>[] => (message.role === "tool" ? (message.toolResults ?? []) : []));
  }
}
