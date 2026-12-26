import { AkanCodeEnv } from "@akanjs/devkit/codeAgent";
import {
  type CodeAgentAnswer,
  codeAgentClip,
  type CodeAgentEventBody,
  type CodeAgentInputOrigin,
  codeAgentLabelChars,
  type CodeAgentProfile,
  type CodeAgentQuestion,
  codeAgentRenderAnswer,
} from "../wire";
import type { CodeAgentAllowed } from "./CodeAgentAllowed";
import { CodeAgentAsks } from "./CodeAgentAsks";
import { CodeAgentSuspended } from "./CodeAgentSuspended";
import { CodeApprovalCache } from "./CodePolicyEngine";
import { inputWithLinesNow } from "./linesNow";
import { type CodeAgentToolCall, toolCallDigest } from "./toolCallDigest";
import { toolCallParts, visibleText } from "./toolCallParts";

export interface CodeAgentInteractionHost {
  profile: CodeAgentProfile;
  allowed: CodeAgentAllowed;
  workspaceRoot: () => string;
  cwd: () => string;
  emit: (body: CodeAgentEventBody) => void;
  /** Hands the session an input of its own. */
  prompt: (text: string, origin: CodeAgentInputOrigin) => Promise<void>;
  /** The turn in flight ends on an ask that is parked, not on an answer. */
  onAwaiting: () => void;
}

export type CodeAgentApprovalOutcome = "approved" | "declined" | "parked";

// What a session asks its person: an ask holds its turn open, or is parked and answered by a turn of its own.
export class CodeAgentInteraction {
  readonly #host: CodeAgentInteractionHost;
  readonly #asks = new CodeAgentAsks();
  #suspended = new CodeAgentSuspended(null);

  constructor(host: CodeAgentInteractionHost) {
    this.#host = host;
  }

  /** Call once the session has an id: what the process before this one parked is read from its file. */
  open(suspendedFile: string | null) {
    this.#suspended = new CodeAgentSuspended(suspendedFile);
  }

  //* A resumed worker says again what it is still waiting on, or a host that reattached has no card to answer.
  announce() {
    const { question, approvals } = this.#suspended;
    if (question) this.#host.emit({ type: "question", question });
    for (const request of approvals) this.#host.emit({ type: "approval", request });
  }

  clear() {
    this.#asks.clear();
  }

  /** What is parked can still be answered after a stop; what was approved before it has to be asked again. */
  stop() {
    this.clear();
    this.#suspended.dropPermits();
  }

  clearSuspended() {
    this.#suspended.clear();
  }

  async ask(spec: Omit<CodeAgentQuestion, "questionId">) {
    const { profile, emit, onAwaiting } = this.#host;
    const question: CodeAgentQuestion = { questionId: this.#asks.nextId("q"), ...spec };
    if (!profile.ui.canPrompt) {
      emit({ type: "question_skipped", question, reason: "no-host" });
      return undefined;
    }
    emit({ type: "question", question });
    if (profile.interaction.question === "suspend") {
      this.#suspended.setQuestion(question);
      onAwaiting();
      return undefined;
    }
    return (await this.#asks.openQuestion(question)) || undefined;
  }

  // Not via the agent's `prompt`: that opens a turn with the question slot still filled, which the engine does not stop.
  async answer(questionId: string, answer: CodeAgentAnswer) {
    const { profile, emit, prompt } = this.#host;
    const question = this.#asks.questionOf(questionId);
    const rendered = question ? codeAgentRenderAnswer(question, answer) : (answer.text ?? "");
    if (this.#asks.answer(questionId, rendered)) {
      emit({ type: "question_resolved", questionId, answer, rendered });
      return true;
    }
    if (profile.interaction.question !== "suspend") return false;
    const suspended = this.#suspended.takeQuestion(questionId);
    if (!suspended) return false;
    const suspendedRendered = codeAgentRenderAnswer(suspended, answer);
    emit({ type: "question_resolved", questionId, answer, rendered: suspendedRendered });
    // As prose: compaction and the next turn read message content only, so a structured-only answer is lost.
    await prompt(`The user answered: ${suspendedRendered}\nContinue the task.`, { kind: "answer" });
    return true;
  }

  async requestApproval(
    call: CodeAgentToolCall,
    summary: string,
    offered?: string[],
  ): Promise<CodeAgentApprovalOutcome> {
    const { profile, allowed, emit, onAwaiting } = this.#host;
    const approvalId = this.#asks.nextId("a");
    const suspends = profile.interaction.approval === "suspend";
    // A suspended approval ends its turn, and the retry is a new call, so there is no session answer to offer.
    const remember = suspends ? undefined : offered;
    const request = {
      approvalId,
      toolCallId: call.toolCallId,
      name: call.toolName,
      summary: codeAgentClip(visibleText(summary).shown, codeAgentLabelChars),
      policy: profile.approval,
      ...(remember ? { remember } : {}),
      input: toolCallParts(inputWithLinesNow(this.#host.cwd(), call)),
    };
    emit({ type: "approval", request });
    if (suspends) {
      this.#suspended.addApproval(request, toolCallDigest(call));
      onAwaiting();
      return "parked";
    }
    if (remember) allowed.offer(approvalId, remember);
    const approved = await this.#asks.openApproval(approvalId);
    allowed.settle(approvalId, false);
    return approved ? "approved" : "declined";
  }

  async approve(approvalId: string, approved: boolean, remember?: "session") {
    const { profile, allowed, emit, prompt } = this.#host;
    if (this.#asks.resolveApproval(approvalId, approved)) {
      const remembered = allowed.settle(approvalId, approved && remember === "session");
      this.#persist(remembered);
      emit({ type: "approval_resolved", approvalId, approved, ...(remembered.length ? { remembered } : {}) });
      for (const covered of allowed.covered())
        if (this.#asks.resolveApproval(covered, true))
          emit({ type: "approval_resolved", approvalId: covered, approved: true });
      return true;
    }
    if (profile.interaction.approval !== "suspend") return false;
    const request = this.#suspended.takeApproval(approvalId, approved);
    if (!request) return false;
    emit({ type: "approval_resolved", approvalId, approved });
    if (approved)
      await prompt(
        `The user approved this call of yours: ${request.summary}\nMake that \`${request.name}\` call again with exactly the input it had, then continue the task. The approval covers that one call: any other input is asked about again.`,
        { kind: "answer" },
      );
    return true;
  }

  /** Whether an approved call may run now. It uses the approval up, so ask only for a call that is about to run. */
  takePermit(call: CodeAgentToolCall) {
    return this.#suspended.hasPermits && this.#suspended.takePermit(toolCallDigest(call));
  }

  #persist(remembered: string[]) {
    if (!remembered.length || AkanCodeEnv.get("AKAN_CODE_PERSIST_APPROVALS") !== "1") return;
    const cache = new CodeApprovalCache();
    for (const name of remembered) cache.grant(this.#host.workspaceRoot(), name);
  }
}
