import path from "node:path";
import type { AgentSession, InlineExtension } from "@earendil-works/pi-coding-agent";
import type { CodeAgentTurnError } from "akanjs/common";
import { type AkanCodeCompactAt, AkanCodeCompaction } from "./AkanCodeCompaction";
import { AkanCodeSummary } from "./AkanCodeSummary";
import { CodeAgentRecovery } from "./CodeAgentRecovery";

export interface CodeAgentSafeguardsHost {
  session: () => AgentSession | undefined;
  /** Unset for a session kept in memory, which then has no transcript folder. */
  sessionDir: () => string | undefined;
  autoCompactAt: () => AkanCodeCompactAt | number | undefined;
  /** The turn cannot be recovered and ends as `error`, with this cause. */
  onGiveUp: (error: CodeAgentTurnError) => void;
}

/** The recovery and summary extensions, and what they read from the live session. */
export class CodeAgentSafeguards {
  readonly #host: CodeAgentSafeguardsHost;
  readonly #recovery: CodeAgentRecovery;
  readonly #summary: AkanCodeSummary;

  constructor(host: CodeAgentSafeguardsHost) {
    this.#host = host;
    this.#recovery = new CodeAgentRecovery({
      requiredOf: (toolName) => this.#requiredOf(toolName),
      onGiveUp: host.onGiveUp,
    });
    this.#summary = new AkanCodeSummary(
      AkanCodeSummary.runtimeOf(host.session, {
        transcriptDir: () => this.transcriptDir(),
        humanBudget: () => this.#humanBudget(),
      }),
    );
  }

  extensions(): InlineExtension[] {
    return [this.#recovery.extension(), this.#summary.extension()];
  }

  /** Beside the session file, one folder per session: deleting a session means deleting both. */
  transcriptDir() {
    const sessionDir = this.#host.sessionDir();
    const sessionId = this.#host.session()?.sessionId;
    return sessionDir && sessionId ? path.join(sessionDir, "transcripts", sessionId) : undefined;
  }

  #humanBudget() {
    const model = this.#host.session()?.model;
    const threshold = model ? AkanCodeCompaction.thresholdOf(model.contextWindow, this.#host.autoCompactAt()) : 0;
    // About four characters to a token, the engine's own estimate.
    return Math.max(AkanCodeSummary.humanFloor, Math.floor(threshold * AkanCodeSummary.humanShare) * 4);
  }

  #requiredOf(toolName: string) {
    const tool = this.#host.session()?.agent.state.tools.find((candidate) => candidate.name === toolName);
    const required = (tool?.parameters as { required?: unknown } | undefined)?.required;
    return Array.isArray(required) ? required.filter((name): name is string => typeof name === "string") : undefined;
  }
}
