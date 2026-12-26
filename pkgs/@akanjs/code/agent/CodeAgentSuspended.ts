import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CodeAgentApprovalRequest, CodeAgentQuestion } from "../wire";

interface SuspendedState {
  question?: CodeAgentQuestion;
  approvals: CodeAgentApprovalRequest[];
  /** The digest of the call behind each parked approval, by approval id: a request goes out on the wire, this does not. */
  calls: Record<string, string>;
  /** Digests of approved calls that have not run yet, each good for one run. */
  permits: string[];
}

const nothing: SuspendedState = { approvals: [], calls: {}, permits: [] };

// Taking an ask removes it, which makes an answer idempotent: a second tab or a retried frame finds nothing.
export class CodeAgentSuspended {
  readonly #file: string | null;
  #state: SuspendedState;

  constructor(file: string | null) {
    this.#file = file;
    this.#state = CodeAgentSuspended.#read(file);
  }

  static fileOf(sessionDir: string | undefined, sessionId: string) {
    return sessionDir ? path.join(sessionDir, `${sessionId}.suspended.json`) : null;
  }

  get question() {
    return this.#state.question;
  }

  get approvals(): readonly CodeAgentApprovalRequest[] {
    return this.#state.approvals;
  }

  //* A new question replaces the old one: asking ends the turn, so the earlier question has nobody left to answer it.
  setQuestion(question: CodeAgentQuestion) {
    this.#state = { ...this.#state, question };
    this.#save();
  }

  addApproval(request: CodeAgentApprovalRequest, call: string) {
    const { approvals, calls } = this.#state;
    this.#state = {
      ...this.#state,
      approvals: [...approvals, request],
      calls: { ...calls, [request.approvalId]: call },
    };
    this.#save();
  }

  takeQuestion(questionId: string) {
    const question = this.#state.question;
    if (question?.questionId !== questionId) return undefined;
    this.#state = { ...this.#state, question: undefined };
    this.#save();
    return question;
  }

  takeApproval(approvalId: string, approved: boolean) {
    const request = this.#state.approvals.find((approval) => approval.approvalId === approvalId);
    if (!request) return undefined;
    const { [approvalId]: call, ...calls } = this.#state.calls;
    this.#state = {
      ...this.#state,
      approvals: this.#state.approvals.filter((approval) => approval !== request),
      calls,
      permits: approved && call ? [...this.#state.permits, call] : this.#state.permits,
    };
    this.#save();
    return request;
  }

  get hasPermits() {
    return this.#state.permits.length > 0;
  }

  //* Off the disk before the call runs, so a worker that dies in the middle of it leaves nothing to run it again with.
  takePermit(call: string) {
    const at = this.#state.permits.indexOf(call);
    if (at < 0) return false;
    this.#state = { ...this.#state, permits: this.#state.permits.toSpliced(at, 1) };
    this.#save();
    return true;
  }

  dropPermits() {
    if (!this.hasPermits) return;
    this.#state = { ...this.#state, permits: [] };
    this.#save();
  }

  //* A prompt the user typed instead of answering moves the conversation on; the parked asks belong to a turn it replaced.
  clear() {
    if (this.#isEmpty) return;
    this.#state = nothing;
    this.#save();
  }

  get #isEmpty() {
    return !this.#state.question && !this.#state.approvals.length && !this.hasPermits;
  }

  #save() {
    if (!this.#file) return;
    if (this.#isEmpty) {
      rmSync(this.#file, { force: true });
      return;
    }
    mkdirSync(path.dirname(this.#file), { recursive: true });
    writeFileSync(this.#file, `${JSON.stringify(this.#state)}\n`, { mode: 0o600 });
    chmodSync(this.#file, 0o600);
  }

  static #read(file: string | null): SuspendedState {
    if (!file || !existsSync(file)) return nothing;
    try {
      const { question, approvals, calls, permits } = JSON.parse(readFileSync(file, "utf8")) as Partial<SuspendedState>;
      return {
        ...(question ? { question } : {}),
        approvals: approvals ?? [],
        calls: calls ?? {},
        permits: permits ?? [],
      };
    } catch {
      return nothing;
    }
  }
}
