import { TokenEstimate } from "./TokenEstimate";
import { type SeenOptions, Transcript } from "./Transcript";
import type { ChatMessage, TranscriptMessage, TurnLimits, TurnOverflow, WireMessage } from "./types";

export interface CutOptions {
  /** Counts a run of tool messages as one: the server loop stores a batch's results one tool message a call. */
  toolRunsAsOne?: boolean;
}

export interface CompactOptions {
  /**
   * Estimated transcript tokens above which a turn summarizes its own history first — a ceiling on what each turn
   * costs, apart from the window guard. `Infinity` leaves only the guard; `0` turns automatic compaction off
   * altogether, the guard and the recovery from a refusal included.
   */
  at?: number;
  /** Messages left verbatim below the summary. The cut slides down to the first message that can safely open one. */
  keep?: number;
  /**
   * Tokens held free below the model's window on top of its answer ceiling, once the backend has reported the
   * window. It covers what the estimate cannot see: what arrived after the provider last counted, and a screen
   * that changed since.
   */
  buffer?: number;
  /** Produces the summary from the digest. Default: one tool-less turn through the session's own runner. */
  summarize?: (digest: string, signal: AbortSignal) => Promise<string>;
}

/** When a transcript is compacted and where it is cut: what every turn asks, where `Compaction` is for the few that do. */
export class CompactionPlan {
  /**
   * `at` is a ceiling on cost rather than on the window. The relay holds no session, so every turn resends the
   * whole transcript and the app pays for each one — a chat left to fill a million-token window prefills most of
   * a million tokens per answer. The window is guarded on its own once the backend reports it, and `buffer` is the
   * margin that guard holds back: 13k, the one Claude Code leaves below its own threshold.
   */
  static readonly defaults = { at: 24_000, keep: 6, buffer: 13_000 };

  /** The answer ceiling assumed when the backend did not report one — the one most relays request when they do. */
  static readonly answerTokens = 8_192;

  /**
   * Four characters per token, counted over the JSON the turn actually posts. A rough estimate on purpose: this
   * places a threshold, and shipping a per-provider tokenizer to the browser to place it more exactly would cost
   * more than the slack the estimate leaves.
   */
  static tokensOf(messages: readonly TranscriptMessage[], options?: SeenOptions): number {
    let chars = 0;
    for (const message of Transcript.seen(messages, options))
      if (!message.local) chars += CompactionPlan.#charsOf(message);
    return Math.ceil(chars / 4);
  }

  static frameTokensOf(frame: object): number {
    return Math.ceil(JSON.stringify(frame).length / 4);
  }

  /**
   * What the next request is estimated to cost, prompt and all: the provider's own count for the last turn that
   * reported one, plus four characters a token for what the transcript gained since. The provider's number is the
   * one that knows its tokenizer — Hangul sits nearer one character a token than four — so the rule only has to
   * cover the tail. With no count to start from, `overhead` stands in for what rides every turn beside the
   * transcript: the tools, the screen context and the instructions.
   */
  static promptTokensOf(messages: readonly ChatMessage[], overhead: () => number): number {
    for (let at = messages.length - 1; at >= 0; at -= 1) {
      const { usage } = messages[at];
      if (usage) return usage.input + usage.output + CompactionPlan.tokensOf(messages.slice(at + 1));
    }
    return CompactionPlan.tokensOf(messages) + overhead();
  }

  //? Scaled by the refusal's own limit-to-requested ratio, so a cap counted in bytes lands in the prompt estimate's unit.
  static windowOf({ limit, requested }: TurnOverflow, messages: readonly ChatMessage[], overhead: number) {
    if (!limit || !requested || requested <= limit) return limit;
    return Math.floor((CompactionPlan.promptTokensOf(messages, () => overhead) * limit) / requested);
  }

  /**
   * The prompt size past which a turn compacts first, or `Infinity` while the window is unknown. The answer shares
   * the window with the prompt, so its ceiling is held back along with `buffer`.
   */
  static thresholdOf(limits: TurnLimits, buffer: number): number {
    if (!limits.window) return Number.POSITIVE_INFINITY;
    return limits.window - (limits.output ?? CompactionPlan.answerTokens) - buffer;
  }

  static #charsOf(message: TranscriptMessage): number {
    const posted =
      message.usage || message.errorCode ? { ...message, usage: undefined, errorCode: undefined } : message;
    const own = TokenEstimate.blanked(message.attachments);
    let images = own.images;
    const toolResults = message.toolResults?.map((result) => {
      const blanked = TokenEstimate.blanked(result.attachments);
      images += blanked.images;
      return blanked.images ? { ...result, attachments: blanked.attachments } : result;
    });
    if (!images) return JSON.stringify(posted).length;
    return (
      JSON.stringify({ ...posted, attachments: own.attachments, toolResults }).length + images * TokenEstimate.image * 4
    );
  }

  /**
   * Where the kept half starts, or `-1` when nothing can be cut. A user message is the boundary to prefer —
   * everything above it is settled — but one assistant turn that ran ten tools leaves no user message anywhere
   * near the tail, and that is exactly the transcript that outgrows the window. What the pairing every provider
   * dialect enforces actually requires is only that the kept half not open with a `tool` result whose call was
   * summarized away, so any non-`tool` message opens one too. `keep: 0` summarizes the whole transcript, which is
   * what the command does.
   */
  static cutAt(messages: readonly WireMessage[], keep: number, { toolRunsAsOne = false }: CutOptions = {}): number {
    if (!messages.length) return -1;
    if (keep <= 0) return messages.length;
    const target = toolRunsAsOne ? CompactionPlan.#keptFrom(messages, keep) : messages.length - keep;
    if (target <= 0) return -1;
    let boundary = -1;
    for (let at = target; at < messages.length; at += 1) {
      if (messages[at].role === "user") return at;
      if (boundary < 0 && messages[at].role !== "tool") boundary = at;
    }
    if (boundary >= 0) return boundary;
    // The whole tail is one trailing result: cut above the call it answers rather than between the two.
    for (let at = target - 1; at > 0; at -= 1) if (messages[at].role !== "tool") return at;
    return -1;
  }

  static #keptFrom(messages: readonly WireMessage[], keep: number): number {
    let at = messages.length;
    for (let kept = 0; at > 0 && kept < keep; at -= 1)
      if (messages[at - 1]?.role !== "tool" || messages[at - 2]?.role !== "tool") kept += 1;
    return at;
  }
}
