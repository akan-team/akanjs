import type { AgentSessionOptions } from "./AgentSession";
import type { SessionTranscript } from "./SessionTranscript";
import { ToolRunner } from "./ToolRunner";
import type { TurnFrame, TurnFrameContent } from "./TurnFrame";
import type { AgentRunner, TurnLimits, TurnOverflow } from "./types";
import { CompactionPlan } from "./wire/CompactionPlan";
import { Transcript } from "./wire/Transcript";

interface SessionCompactionParts {
  options: Pick<AgentSessionOptions, "compact" | "onCompact">;
  runner: AgentRunner;
  transcript: SessionTranscript;
  frame: TurnFrame;
}

export class SessionCompaction {
  readonly #parts: SessionCompactionParts;
  readonly #transcript: SessionTranscript;
  readonly #changed: () => void;
  #onCompact: AgentSessionOptions["onCompact"];
  #compacting = false;
  /**
   * Sizes below which auto-compaction stays out of the way, raised when a summary failed to shrink anything — one
   * per trigger, since the ceiling reads the transcript and the guard the whole prompt.
   */
  #floor = { transcript: 0, prompt: 0 };
  /** What the backend reported about its model, or what a refusal named — kept for the life of the session. */
  #limits: TurnLimits = {};
  /** What the tools, the screen context and the instructions cost the last request, for a host's gauge. */
  #overhead = 0;

  constructor(parts: SessionCompactionParts, changed: () => void) {
    this.#parts = parts;
    this.#transcript = parts.transcript;
    this.#changed = changed;
    this.#onCompact = parts.options.onCompact;
  }

  get isCompacting() {
    return this.#compacting;
  }

  get tokens() {
    return CompactionPlan.tokensOf(this.#transcript.messages);
  }

  get context(): { used: number; compactAt?: number } {
    const { at, buffer } = this.#resolved;
    const prompt = CompactionPlan.promptTokensOf(this.#transcript.messages, () => this.#overhead);
    if (!at) return { used: prompt };
    const guard = CompactionPlan.thresholdOf(this.#limits, buffer);
    const ceiling = Number.isFinite(at) ? { used: this.tokens, compactAt: at } : null;
    const window = Number.isFinite(guard) ? { used: prompt, compactAt: guard } : null;
    if (ceiling && window) return ceiling.used / ceiling.compactAt >= window.used / window.compactAt ? ceiling : window;
    return ceiling ?? window ?? { used: prompt };
  }

  attach(onCompact: AgentSessionOptions["onCompact"] | null) {
    this.#onCompact = onCompact ?? undefined;
    return () => {
      if (onCompact && this.#onCompact === onCompact) this.#onCompact = undefined;
    };
  }

  measure(frame: TurnFrameContent) {
    this.#overhead = CompactionPlan.frameTokensOf(frame);
  }

  learn(limits: TurnLimits) {
    this.#limits = { ...this.#limits, ...limits };
  }

  forget() {
    this.#floor = { transcript: 0, prompt: 0 };
  }

  /** Fetches what writes a summary while its file is there: a deploy may take it before the conversation is long. */
  fetchAhead() {
    void import("./wire/Compaction").catch(() => undefined);
  }

  async run(keep: number, signal: AbortSignal): Promise<boolean> {
    const at = CompactionPlan.cutAt(this.#transcript.messages, keep);
    if (at <= 0) return false;
    this.#compacting = true;
    this.#changed();
    try {
      const { Compaction } = await ToolRunner.raced(import("./wire/Compaction"), signal);
      const digest = Compaction.digest(this.#transcript.messages.slice(0, at));
      const summary = (await this.#summarize(digest, Compaction.instruction, signal)).trim();
      if (!summary || signal.aborted) return false;
      const { messages } = this.#transcript;
      const replaced = messages.slice(0, at);
      const message = Compaction.message(summary);
      this.#transcript.replace([message, ...messages.slice(at).map(Transcript.unmeasured)]);
      try {
        this.#onCompact?.(replaced, message);
      } catch {
        // A host that fails to record the cut does not undo one the transcript has already taken.
      }
      return true;
    } finally {
      this.#compacting = false;
      this.#changed();
    }
  }

  /**
   * Runs before the turn that would have overflowed rather than after it fails: the provider answers a request
   * that is too long with a refusal, not with a shorter answer, so waiting for one costs a round trip that was
   * refused. Best effort — a summary that cannot be produced leaves the transcript as it stands and the turn goes
   * out as it would have, since it may well still fit.
   */
  async beforeTurn(signal: AbortSignal) {
    const { at, keep, buffer } = this.#resolved;
    if (!at) return;
    const guard = CompactionPlan.thresholdOf(this.#limits, buffer);
    const measure = () => ({
      transcript: this.tokens,
      prompt: CompactionPlan.promptTokensOf(this.#transcript.messages, () =>
        CompactionPlan.frameTokensOf(this.#parts.frame.read()),
      ),
    });
    const before = measure();
    const floor = this.#floor;
    if (before.transcript < Math.max(at, floor.transcript) && before.prompt <= Math.max(guard, floor.prompt)) return;
    let compacted = false;
    try {
      compacted = await this.run(keep, signal);
    } catch (error) {
      // The floor is left where it is: a summarizer that was momentarily unreachable says nothing about whether
      // this transcript can shrink, and raising it would push the next attempt a whole threshold further out for
      // a turn that never ran.
      SessionCompaction.#warn(error, signal);
      return;
    }
    const after = measure();
    // A transcript still over the threshold after summarizing itself cannot shrink — one kept message is that
    // large, or the tools alone fill the window — so the next attempt waits for another threshold's worth of
    // growth rather than re-summarizing on every turn. A summary that never landed is not that: retrying it costs
    // one call, and never retrying it costs the conversation.
    this.#floor = {
      transcript: compacted && after.transcript >= at ? after.transcript + at : 0,
      prompt: compacted && after.prompt > guard ? after.prompt + buffer : 0,
    };
  }

  /**
   * Answers a refusal for length the one way a session can: compact, and ask again. Once per send — a transcript
   * refused again after its own summary is not one another summary will fit — and never where the host turned
   * automatic compaction off, since that host keeps the window itself.
   */
  async afterRefusal(overflow: TurnOverflow, signal: AbortSignal): Promise<boolean> {
    const window = CompactionPlan.windowOf(overflow, this.#transcript.messages, this.#overhead);
    if (window) this.learn({ window });
    const { at, keep } = this.#resolved;
    if (!at) return false;
    this.#transcript.dropDraft();
    try {
      return await this.run(keep, signal);
    } catch (error) {
      SessionCompaction.#warn(error, signal);
      return false;
    }
  }

  get #resolved() {
    const {
      at = CompactionPlan.defaults.at,
      keep = CompactionPlan.defaults.keep,
      buffer = CompactionPlan.defaults.buffer,
    } = this.#parts.options.compact ?? {};
    return { at, keep, buffer };
  }

  /** No tools and no screen context: this turn summarizes the conversation, and must not act on it. */
  async #summarize(digest: string, instructions: string, signal: AbortSignal): Promise<string> {
    const { options, runner } = this.#parts;
    const custom = options.compact?.summarize;
    if (custom) return await custom(digest, signal);
    let text = "";
    for await (const event of runner.run({
      messages: [{ role: "user", text: digest }],
      tools: [],
      context: [],
      instructions,
      signal,
    })) {
      if (event.type === "text") text += event.delta;
      else if (event.type === "error") throw new Error(event.message);
    }
    return text;
  }

  static #warn(error: unknown, signal: AbortSignal) {
    if (signal.aborted) return;
    console.warn(`[use-agentic] compaction failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
