import type { AgentSessionOptions } from "./AgentSession";
import type { SessionCompaction } from "./SessionCompaction";
import type { SessionQuestion } from "./SessionQuestion";
import type { SessionTranscript } from "./SessionTranscript";
import { ToolRunner } from "./ToolRunner";
import type { TurnFrame } from "./TurnFrame";
import type { AgentRunner, ChatMessage, RunnerEvent, ToolCallRequest, ToolCallResult, TurnStop } from "./types";
import { ToolOutput } from "./wire/ToolOutput";
import { Transcript } from "./wire/Transcript";

interface TurnLoopParts {
  options: Pick<AgentSessionOptions, "maxTurns" | "continueAsk" | "noAnswer" | "cutAnswer">;
  runner: AgentRunner;
  transcript: SessionTranscript;
  frame: TurnFrame;
  tools: ToolRunner;
  compaction: SessionCompaction;
  questions: SessionQuestion;
}

type FailedTurn = Extract<RunnerEvent, { type: "error" }>;

const cutText = {
  ceiling: "The model ran out of room mid-answer, so this turn is incomplete. Ask again, or raise the answer limit.",
  filter: "The provider's content filter ended this answer early, so it is incomplete. Try asking in other words.",
};

export class TurnLoop {
  readonly #parts: TurnLoopParts;

  constructor(parts: TurnLoopParts) {
    this.#parts = parts;
  }

  async run(signal: AbortSignal) {
    const { transcript, tools, compaction, options } = this.#parts;
    const maxTurns = options.maxTurns ?? 12;
    let budget = maxTurns;
    let recovered = false;
    for (let turn = 0; ; turn += 1) {
      if (signal.aborted) return;
      if (turn >= budget) {
        // The cap is a guess about when a loop has gone wrong, and the user is the one who can tell. The answer
        // rides as a user message, so a steer typed instead of the keep-going choice reaches the model as one.
        const answer = await this.#askToContinue(turn, signal);
        if (answer === null) {
          transcript.fail(`Stopped after ${turn} assistant turns without a final answer.`);
          return;
        }
        transcript.append({ role: "user", text: answer });
        budget = turn + maxTurns;
      }
      await compaction.beforeTurn(signal);
      const { toolCalls, stop, cutBy, failure } = await this.#assistantTurn(signal);
      // Stop can land after the calls were recorded and before any of them ran. They are answered rather than
      // dropped: an unanswered call is the one shape every provider dialect refuses, and the transcript this
      // turn leaves behind is what the next one posts.
      if (signal.aborted) {
        transcript.close(toolCalls);
        return;
      }
      if (failure) {
        if (!failure.overflow || recovered || !(await compaction.afterRefusal(failure.overflow, signal))) {
          if (!signal.aborted) transcript.fail(failure.message, failure.code);
          return;
        }
        recovered = true;
        continue;
      }
      // A turn the provider cut off is one whose last call may be missing, so the ones that did arrive are
      // closed rather than run: acting on half an intention is worse than stopping. The user is told because
      // nothing else can tell them — a truncated answer is otherwise a complete-looking one, and a turn cut off
      // before its call finished ends the loop looking exactly like a model that decided it was done.
      if (stop === "length") {
        // Marked before the calls are closed, so the error lands on the assistant draft that was cut off rather
        // than opening a second assistant turn after the tool message.
        transcript.fail(options.cutAnswer?.(cutBy) ?? cutText[cutBy ?? "ceiling"]);
        transcript.close(toolCalls);
        return;
      }
      if (stop !== "toolUse" || !toolCalls.length) {
        const told = options.noAnswer?.() ?? "The model gave no answer. Send a message to go on.";
        if (!toolCalls.length && !transcript.messages.at(-1)?.text?.trim()) transcript.fail(told, "noAnswer");
        return;
      }
      const toolResults: ToolCallResult[] = [];
      for (const call of toolCalls)
        toolResults.push(
          signal.aborted
            ? { id: call.id, name: call.name, error: Transcript.unanswered }
            : await tools.run(call, signal),
        );
      transcript.append({ role: "tool", toolResults: ToolOutput.deduped(toolResults) });
    }
  }

  async #assistantTurn(
    signal: AbortSignal,
  ): Promise<{ toolCalls: ToolCallRequest[]; stop: TurnStop; cutBy?: "filter"; failure?: FailedTurn }> {
    const { runner, transcript, frame, tools, compaction } = this.#parts;
    const content = frame.handOver();
    compaction.measure(content);
    const request = tools.sending({ messages: Transcript.wire(transcript.messages), ...content, signal });
    transcript.append({ role: "assistant" });
    let text = "";
    const toolCalls: ToolCallRequest[] = [];
    let stop: TurnStop = "end";
    let cutBy: "filter" | undefined;
    let given: Pick<ChatMessage, "usage" | "kept"> = {};
    for await (const event of runner.run(request)) {
      if (signal.aborted) break;
      if (event.type === "text") {
        text += event.delta;
        transcript.patch({ text });
      } else if (event.type === "toolCall") toolCalls.push(ToolRunner.requested(event));
      else if (event.type === "done") {
        stop = toolCalls.some((call) => call.argsError) ? "toolUse" : event.stop;
        cutBy = event.cutBy;
        given = { ...(event.usage ? { usage: event.usage } : {}), ...(event.kept ? { kept: event.kept } : {}) };
        if (event.limits) compaction.learn(event.limits);
      } else return { toolCalls: [], stop: "end", failure: event };
    }
    if (toolCalls.length || given.usage || given.kept)
      transcript.patch({ ...(toolCalls.length ? { toolCalls } : {}), ...given });
    return { toolCalls, stop, cutBy };
  }

  /** `null` when the user declined or no ask is configured: both mean stop and record why. */
  async #askToContinue(turns: number, signal: AbortSignal): Promise<string | null> {
    const ask = this.#parts.options.continueAsk?.();
    if (!ask) return null;
    const asked = { question: ask.question, choices: [ask.keep], multiple: false };
    const settled = await this.#parts.questions.wait(`continue-${turns}`, asked, signal);
    if ("error" in settled) return null;
    return Array.isArray(settled.result) ? settled.result.join(", ") : settled.result;
  }
}
