import { Logger } from "akanjs/common";
import { Err } from "akanjs/dictionary";
import { imageTypeOf } from "../common/imageTypeOf";
import { AgentLoop } from "./agentLoop/agentLoop";
import type { AgentLoopEvent, AgentLoopRequest } from "./agentLoop/agentLoopTypes";
import { MentionToken } from "./mentionToken";
import {
  type AgentWireAttachment,
  type AgentWireMessage,
  type AgentWireReference,
  type AgentWireToolResult,
  type LlmAccepts,
  type LlmAdaptor,
  type LlmTurnAnswer,
  type LlmTurnRequest,
  type LlmUsage,
  pageContentInstruction,
} from "./predefinedAdaptor/llm.adaptor";
import { LlmFence } from "./predefinedAdaptor/llmFence";
import { LlmSpend, type LlmSpent } from "./predefinedAdaptor/llmSpend";
import { AgentToolsRole, LlmAdaptorRole } from "./predefinedAdaptor/role.adaptor";
import { serve } from "./serve";
import { ToolNames } from "./toolNames";

export interface AgentTurnOptions {
  onDelta?: (delta: string) => void;
  preamble?: string | false;
  signal?: AbortSignal;
}

export class AgentService extends serve("agent" as const, ({ plug }) => ({
  llm: plug(LlmAdaptorRole),
  agentTools: plug(AgentToolsRole),
})) {
  loop(request: AgentLoopRequest): AsyncIterable<AgentLoopEvent> {
    const runTurn = this.runTurn.bind(this);
    return new AgentLoop({ tools: this.agentTools, runTurn }, request).run();
  }

  async runTurn(request: LlmTurnRequest, options: AgentTurnOptions | ((delta: string) => void) = {}) {
    const { onDelta, preamble, signal } = typeof options === "function" ? { onDelta: options } : options;
    signal?.throwIfAborted();
    const names = ToolNames.of(request);
    const prepared = names.encode(
      AgentService.instructed(
        AgentService.readable(AgentService.referenced(AgentService.explained(request)), this.llm.accepts),
        preamble,
      ),
    );
    const answer = await AgentService.answered(this.llm, prepared, onDelta, signal);
    if (!answer) throw new Err("agent.error.llmUnavailable");
    const spent = AgentService.spentOf(prepared, answer);
    return {
      text: answer.text ?? "",
      toolCalls: names.decode(answer.toolCalls ?? []),
      stop: answer.stop,
      //? Apart from `usage`, which the page sizes its context by: an estimate that errs high would compact it early.
      ...(spent.estimated ? { estimate: spent.usage } : {}),
      ...(spent.estimated ? {} : { usage: spent.usage }),
      ...(answer.model ? { model: answer.model } : {}),
      ...(answer.providerContent ? { providerContent: answer.providerContent } : {}),
      ...(this.llm.limits ? { limits: this.llm.limits } : {}),
    };
  }

  /**
   * Prepended to the app's instructions here, not per adaptor, where forgetting it would be silent. The batching and
   * no-re-read sentences were measured to cut turns against a provider; do not shorten them. The navigation sentence
   * carves the batching rule: a call batched behind `navigate` was written against the screen being left.
   */
  static readonly preamble = [
    "You are an in-page assistant. Use the published tools to read and drive the screen the user is looking at.",
    "Issue every tool call that does not need another call's result in the same turn, rather than one call per turn.",
    "Prefer the tool that does the whole job in one call, such as a form's fill tool over one call per field.",
    "A tool result already reports what it changed, so never call a read afterwards to confirm work you have just done — answer the user from the results you already have.",
    "Tools belong to the screen on display: navigate and goBack replace the screen's own tools, and the new screen's are listed only on your next turn, so end the turn at a navigation and call them once they are listed.",
    "Call a tool only by a name listed to you — never compose or guess one.",
    pageContentInstruction,
  ].join(" ");

  //? A stream cut on `signal` stops the provider, so the counts it never sent are estimated from what was sent and
  //? streamed. A plain answer shows nothing before its end to estimate from, so it runs on to the provider's counts.
  private static async answered(
    llm: LlmAdaptor,
    prepared: LlmTurnRequest,
    onDelta: ((delta: string) => void) | undefined,
    signal: AbortSignal | undefined,
  ) {
    if (signal && !onDelta)
      return await LlmSpend.outlast(llm.chat({ ...prepared, until: signal }), signal, (answer) =>
        answer ? AgentService.spentOf(prepared, answer) : {},
      );
    let streamed = "";
    const forward =
      onDelta &&
      ((delta: string) => {
        streamed += delta;
        onDelta(delta);
      });
    try {
      return await llm.chat(prepared, forward, signal);
    } catch (error) {
      const spent = LlmSpend.of(error);
      if (!signal?.aborted && !spent?.usage) throw error;
      const own = spent?.usage ? "" : streamed;
      //? `fetch` rejects with the abort reason as given: a primitive cannot key `LlmSpend`'s counts, and one object
      //? shared by every run on the same controller would mix them.
      const ownError = error && typeof error === "object" && error !== signal?.reason;
      const carrier = ownError ? error : new DOMException("The caller stopped this turn.", "AbortError");
      const estimate = LlmSpend.estimate(spent?.usage, { prompt: AgentService.billed(prepared), streamed: own });
      throw LlmSpend.attach(carrier, { ...spent, ...estimate });
    }
  }

  private static readonly logger = new Logger("AgentService");
  private static readonly uncounted = new Set<string>();

  //? A gateway may ignore `include_usage`, or send zeros. Taken as they come, such a turn costs nothing, and neither a
  //? quota nor `budget.tokens` ever ends.
  private static spentOf(prepared: LlmTurnRequest, answer: LlmTurnAnswer): LlmSpent & { usage: LlmUsage } {
    const { usage, model, text = "", toolCalls = [], providerContent } = answer;
    const named = model ? { model } : {};
    if (usage && usage.inputTokens + usage.outputTokens > 0) return { usage, ...named };
    AgentService.warnUncounted(model ?? "the model");
    const written = [text, ...[...toolCalls, ...(providerContent?.content ?? [])].map((part) => JSON.stringify(part))];
    const estimate = LlmSpend.estimate(undefined, {
      prompt: AgentService.billed(prepared),
      streamed: written.join(""),
    });
    return { ...estimate, ...named };
  }

  private static warnUncounted(model: string) {
    if (AgentService.uncounted.has(model)) return;
    AgentService.uncounted.add(model);
    AgentService.logger.warn(
      `An answer of ${model} came without token counts, so its turns are metered at an estimate, marked \`estimated\`.`,
    );
  }

  //? A deferred tool's definition is not sent, or sent and not counted, until a later turn lists it.
  private static billed({ deferred: _deferred, ...sent }: LlmTurnRequest): LlmTurnRequest {
    return sent;
  }

  static instructed(request: LlmTurnRequest, preamble: string | false = AgentService.preamble): LlmTurnRequest {
    const instructions = [preamble, request.instructions].filter(Boolean).join("\n\n");
    if (instructions) return { ...request, instructions };
    const { instructions: _none, ...rest } = request;
    return rest;
  }

  private static readonly cutNote = "[This answer was cut off here, before it was finished.]";

  /** Provider mappings read `text` and drop `error`, so a failed turn is folded into its text or retried blind. */
  static explained(request: LlmTurnRequest): LlmTurnRequest {
    if (!request.messages.some((message) => message.error || message.cut)) return request;
    return { ...request, messages: request.messages.map((message) => AgentService.explainedMessage(message)) };
  }

  private static explainedMessage(message: AgentWireMessage): AgentWireMessage {
    const { error, cut, ...rest } = message;
    if (!error && !cut) return message;
    const told = error ? `[The turn failed: ${error}]` : AgentService.cutNote;
    return { ...rest, text: [message.text, told].filter(Boolean).join("\n\n") };
  }

  /** Mirrors the client's clip where nothing routes around it: a hand-built wire or an older client passes here too. */
  static readonly referenceLimit = 20_000;

  /** As text, the one field every provider mapping reads; the heading stays out of `preamble`: most turns lack one. */
  static referenced(request: LlmTurnRequest): LlmTurnRequest {
    if (!request.messages.some(AgentService.pointsAt)) return request;
    return { ...request, messages: request.messages.map((message) => AgentService.referencedMessage(message)) };
  }

  private static pointsAt(message: AgentWireMessage): boolean {
    return !!message.references?.length || (message.role === "user" && MentionToken.in(message.text));
  }

  private static referencedMessage(message: AgentWireMessage): AgentWireMessage {
    if (!AgentService.pointsAt(message)) return message;
    const { references = [], ...rest } = message;
    const said = message.role === "user" && message.text ? MentionToken.unlabelled(message.text) : message.text;
    const lines = [...references.map(AgentService.referenceLine), ...AgentService.renamedLines(message)];
    if (!lines.length) return { ...message, text: said };
    //? Security: a record's title, its id, its value and its note are another party's text, so the whole of them is
    //? fenced as a marked context block is. Only the heading, which is the framework's, stays outside.
    const pointed = LlmFence.wrap(LlmFence.untrusted, lines.join("\n\n"));
    return { ...rest, text: [said, AgentService.referenceHeading, pointed].filter(Boolean).join("\n\n") };
  }

  //? A mention pasted with no reference behind it still has to be found: the name in the user's words is a digest.
  private static renamedLines({ role, text, references = [] }: AgentWireMessage): string[] {
    if (role !== "user" || !text) return [];
    const carried = new Set(references.map(MentionToken.pointerOf));
    const renamed = MentionToken.pointersIn(text).filter((pointer) => {
      const spelled = MentionToken.pointerOf(pointer);
      return MentionToken.nameOf(pointer) !== spelled && !carried.has(spelled);
    });
    const lines = renamed.map(
      (pointer) =>
        `${MentionToken.nameOf(pointer)} = ${MentionToken.pointerOf(pointer)} [not read: ${AgentService.notCarried}]`,
    );
    return [...new Set(lines)];
  }

  private static readonly notCarried = "the value was not carried into this conversation";

  /** Not free to shorten: both halves were observed working — a re-read with a tool, else a caveat. */
  static readonly referenceHeading =
    "[Referenced data: the user pointed at this while writing the message above, with the @[label](mention:…) " +
    "tokens in it. Each value is what it was at the moment they sent the message, not what it is now — read it " +
    "again with a tool before relying on it, and do not assume an edit you have made since is reflected here.]";

  //* A string prints as itself, not escaped JSON; keep the id ahead of the label — two references may share a label.
  private static referenceLine(reference: AgentWireReference): string {
    const at = MentionToken.pointerOf(reference);
    const name = MentionToken.nameOf(reference);
    const head = `${name === at ? at : `${name} = ${at}`} (${reference.label}):`;
    if (reference.value === undefined) return `${head} [not read: ${reference.note ?? AgentService.notCarried}]`;
    const text =
      typeof reference.value === "string" ? reference.value : (JSON.stringify(reference.value, null, 2) ?? "null");
    const body =
      text.length <= AgentService.referenceLimit
        ? text
        : `${text.slice(0, AgentService.referenceLimit)}…\n[Clipped at ${AgentService.referenceLimit} characters.]`;
    return `${head}\n${AgentService.fenced(body)}${reference.note ? `\n[${reference.note}]` : ""}`;
  }

  //* The fence outgrows the longest backtick run inside (CommonMark's rule), so a value cannot escape it.
  private static fenced(text: string): string {
    const runs = text.match(/`+/g);
    const longest = runs ? Math.max(...runs.map((run) => run.length)) : 0;
    const fence = "`".repeat(Math.max(3, longest + 1));
    return `${fence}\n${text}\n${fence}`;
  }

  /** Swaps an attachment the provider cannot read for a note; dropped silently, it is guessed at from its name. */
  static readable(request: LlmTurnRequest, accepts: LlmAccepts | undefined): LlmTurnRequest {
    if (!request.messages.some(AgentService.carriesFiles)) return request;
    const messages = request.messages.map((message) => AgentService.readableMessage(message, accepts ?? {}));
    return { ...request, messages };
  }

  private static carriesFiles(message: AgentWireMessage): boolean {
    return !!message.attachments?.length || !!message.toolResults?.some((result) => result.attachments?.length);
  }

  private static readableMessage(message: AgentWireMessage, accepts: LlmAccepts): AgentWireMessage {
    if (message.role === "tool")
      return {
        ...message,
        toolResults: (message.toolResults ?? []).map((result) => AgentService.readableResult(result, accepts)),
      };
    const { attachments: sent, ...rest } = message;
    if (!sent?.length) return message;
    const attachments = sent.map(AgentService.typed);
    const kept = attachments.filter((attachment) => AgentService.isReadable(attachment, accepts));
    if (kept.length === attachments.length) return { ...message, attachments };
    const notes = attachments.filter((attachment) => !kept.includes(attachment)).map(AgentService.note);
    return {
      ...rest,
      ...(kept.length ? { attachments: kept } : {}),
      text: [message.text, ...notes].filter(Boolean).join("\n\n"),
    };
  }

  //* A tool message has no text a provider mapping reads, so the note stands where the file stood, as a `text` one.
  private static readableResult(result: AgentWireToolResult, accepts: LlmAccepts): AgentWireToolResult {
    if (!result.attachments?.length) return result;
    const sent = result.attachments.map(AgentService.typed);
    const attachments = sent.map((attachment) =>
      AgentService.isReadable(attachment, accepts)
        ? attachment
        : { name: attachment.name, mimeType: attachment.mimeType, text: AgentService.note(attachment) },
    );
    return { ...result, attachments };
  }

  //? A provider refuses a picture sent under another type than its bytes have, and with it every later turn.
  private static typed(attachment: AgentWireAttachment): AgentWireAttachment {
    const { mimeType, data } = attachment;
    if (typeof data !== "string" || typeof mimeType !== "string" || !mimeType.startsWith("image/")) return attachment;
    const type = imageTypeOf(Buffer.from(data.slice(0, 16), "base64"));
    return type ? { ...attachment, mimeType: type } : attachment;
  }

  private static isReadable(attachment: AgentWireAttachment, accepts: LlmAccepts): boolean {
    if (attachment.text) return true;
    if (!attachment.data && !attachment.url) return false;
    // The host builds this object and the type only claims a string: fail closed rather than let a deref sink the turn.
    if (typeof attachment.mimeType !== "string") return false;
    return attachment.mimeType.startsWith("image/") ? !!accepts.image : !!accepts.document;
  }

  private static note(attachment: AgentWireAttachment): string {
    const why =
      !attachment.data && !attachment.url
        ? "its content is no longer available, as a reloaded conversation keeps the name and not the bytes"
        : typeof attachment.mimeType === "string"
          ? "this model cannot read that type"
          : "it names no type it could be read as";
    return `[Attachment not read: ${attachment.name} (${attachment.mimeType}) — ${why}. Tell the user it was not read instead of guessing what it holds, and ask for the text if the answer needs it.]`;
  }
}
