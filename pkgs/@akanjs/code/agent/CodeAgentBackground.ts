import path from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { CodeAgentEventBody, CodeAgentInputOrigin, CodeAgentTask } from "akanjs/common";
import type { SubagentBackground, SubagentPool } from "./SubagentPool";

export interface CodeAgentBackgroundHost {
  sessionDir: () => string | undefined;
  session: () => AgentSession | undefined;
  emit: (body: CodeAgentEventBody) => void;
  /** Hands the session an input of its own. */
  prompt: (text: string, origin: CodeAgentInputOrigin) => Promise<void>;
  waitForIdle: () => Promise<void>;
}

// The root session's side of its background tasks: what their reports open, and what a resume says about them.
export class CodeAgentBackground {
  readonly #host: CodeAgentBackgroundHost;
  #pool: SubagentPool | undefined;
  #unfinished: CodeAgentTask[] = [];
  #disposed: boolean = false;
  // Turns a task opened by itself and that have not reached the engine yet, so a drain does not miss them.
  readonly #waking = new Set<Promise<void>>();

  constructor(host: CodeAgentBackgroundHost) {
    this.#host = host;
  }

  /** What the pool is built with, before the session it reports to exists. */
  hooks(): SubagentBackground {
    return {
      file: () => {
        const dir = this.#host.sessionDir();
        const id = this.#host.session()?.sessionId;
        return dir && id ? path.join(dir, `${id}.tasks.json`) : null;
      },
      onEvent: (event) => this.#host.emit(event),
      onWake: (origin, text) => this.#wake(origin, text),
      onNote: (text) => this.#note(text),
    };
  }

  /** Call once the session exists: the task list of the process this one replaced is read against its id. */
  attach(pool: SubagentPool | undefined) {
    this.#pool = pool;
    this.#unfinished = pool?.restore() ?? [];
    if (!this.#unfinished.length) return;
    const names = this.#unfinished.map((task) => `${task.taskId} (${task.kind} · ${task.description})`).join("; ");
    this.#note(
      `This session was restarted. These background tasks died unfinished with the previous process: ${names}. They cannot be resumed; start a new task if the work is still wanted.`,
    );
  }

  //* Said once, to the host that resumed the session; the model reads the same in a note at its next turn.
  announce() {
    for (const task of this.#unfinished)
      this.#host.emit({ type: "task_end", task, status: "stopped", reason: "unfinished_at_resume", report: "" });
    this.#unfinished = [];
    if (this.#pool) this.#host.emit({ type: "tasks", tasks: this.#pool.running() });
  }

  running(): CodeAgentTask[] {
    return this.#pool?.running() ?? [];
  }

  /** A stop the main session did not ask for, so it is told at its next turn. */
  async stop(taskId: string) {
    return !!(await this.#pool?.stop(taskId, "task_stop", { tell: true }));
  }

  async stopAll() {
    return (await this.#pool?.stopAll("abort")) ?? [];
  }

  /** Resolves once the turn in flight, every task and the turns their reports open have all ended. */
  async drain() {
    for (;;) {
      await Promise.all([...this.#waking]);
      await this.#host.waitForIdle();
      await this.#pool?.settled();
      if (!this.#waking.size && !this.#host.session()?.isStreaming && !this.running().length) return;
    }
  }

  dispose() {
    this.#disposed = true;
    this.#pool?.dispose();
  }

  // A report that lands mid-turn joins that turn as a follow-up; one that lands on an idle session opens a turn.
  #wake(origin: CodeAgentInputOrigin, text: string) {
    if (this.#disposed) return;
    const waking: Promise<void> = this.#host
      .prompt(text, origin)
      .catch((error: unknown) => this.#host.emit({ type: "notice", level: "error", message: String(error) }))
      .finally(() => this.#waking.delete(waking));
    this.#waking.add(waking);
  }

  // Context without a turn: the engine appends it now when idle, and at the end of the turn when one is running.
  #note(text: string) {
    if (this.#disposed) return;
    void this.#host
      .session()
      ?.sendCustomMessage({ customType: "akan-task-note", content: text, display: false }, { triggerTurn: false })
      .catch(() => {});
  }
}
