import path from "node:path";
import type { AgentSession, InlineExtension } from "@earendil-works/pi-coding-agent";
import type { CodeAgentProfile, CodeAgentTurnError } from "akanjs/common";
import { AkanClaimReceipt } from "./AkanClaimReceipt";
import { type AkanCodeCompactAt, AkanCodeCompaction } from "./AkanCodeCompaction";
import { AkanCodeSummary } from "./AkanCodeSummary";
import { AkanContextPruning } from "./AkanContextPruning";
import { AkanLoopDetector } from "./AkanLoopDetector";
import { CodeAgentLimits } from "./CodeAgentLimits";
import { CodeAgentRecovery } from "./CodeAgentRecovery";

export interface CodeAgentSafeguardsHost {
  session: () => AgentSession | undefined;
  /** Unset for a session kept in memory, which then has no transcript folder. */
  sessionDir: () => string | undefined;
  autoCompactAt: () => AkanCodeCompactAt | number | undefined;
  limits: CodeAgentProfile["limits"];
  akanMode?: boolean;
  abort: () => Promise<void> | void;
  /** The turn cannot be recovered and ends as `error`, with this cause. */
  onGiveUp: (error: CodeAgentTurnError) => void;
}

export class CodeAgentSafeguards {
  readonly #host: CodeAgentSafeguardsHost;
  readonly #recovery: CodeAgentRecovery;
  readonly #summary: AkanCodeSummary;
  readonly #limits: CodeAgentLimits;
  readonly #pruning: AkanContextPruning;
  readonly #claimReceipt: AkanClaimReceipt;
  readonly #loopDetector: AkanLoopDetector;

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
    this.#limits = new CodeAgentLimits({
      limits: host.limits,
      toolOutputDir: () => this.toolOutputDir(),
      abort: host.abort,
      onTurnTimeout: host.onGiveUp,
    });
    this.#pruning = new AkanContextPruning({ toolOutputDir: () => this.toolOutputDir() });
    this.#claimReceipt = new AkanClaimReceipt({ enabled: !!host.akanMode });
    this.#loopDetector = new AkanLoopDetector();
  }

  extensions(): InlineExtension[] {
    return [
      this.#recovery.extension(),
      this.#summary.extension(),
      this.#limits.extension(),
      this.#pruning.extension(),
      this.#claimReceipt.extension(),
      this.#loopDetector.extension(),
    ].filter((ext): ext is InlineExtension => !!ext);
  }

  reset() {
    this.#claimReceipt.reset();
    this.#loopDetector.reset();
  }

  dispose() {
    this.#limits.dispose();
  }

  /** Beside the session file, one folder per session: deleting a session means deleting both. */
  transcriptDir() {
    const sessionDir = this.#host.sessionDir();
    const sessionId = this.#host.session()?.sessionId;
    return sessionDir && sessionId ? path.join(sessionDir, "transcripts", sessionId) : undefined;
  }

  toolOutputDir() {
    const sessionDir = this.#host.sessionDir();
    const sessionId = this.#host.session()?.sessionId;
    return sessionDir && sessionId ? path.join(sessionDir, "tool-outputs", sessionId) : undefined;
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
