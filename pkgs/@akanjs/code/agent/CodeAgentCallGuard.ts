import type { ExtensionAPI, InlineExtension, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import type { CodeAgentChanges } from "./CodeAgentChanges";
import type { CodeAgentGate } from "./CodeAgentGate";
import type { CodeAgentInteraction } from "./CodeAgentInteraction";

export interface CodeAgentCallGuardOptions {
  gate: CodeAgentGate;
  changes: CodeAgentChanges;
  interaction: CodeAgentInteraction;
  canPrompt: boolean;
  onRefused: (call: ToolCallEvent, reason: string) => void;
}

// Stands before every tool call: the gate judges it, and a person settles what the gate leaves to them.
export class CodeAgentCallGuard {
  readonly #options: CodeAgentCallGuardOptions;

  constructor(options: CodeAgentCallGuardOptions) {
    this.#options = options;
  }

  extension(): InlineExtension {
    return {
      name: "akan-profile-gate",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", async (call, { signal }) => {
          await this.#options.changes.released(signal);
          const reason = signal?.aborted ? "The turn was stopped." : await this.#refusal(call);
          if (!reason) return undefined;
          this.#options.onRefused(call, reason);
          return { block: true, reason };
        });
      },
    };
  }

  async #refusal(call: ToolCallEvent) {
    const { gate, interaction, canPrompt } = this.#options;
    const verdict = gate.verdict(call.toolName, call.input);
    if (verdict.block) return verdict.block;
    if (interaction.takePermit(call) || !verdict.approval) return undefined;
    // Nobody to ask refuses the risky calls alone: a pod would otherwise deny every write it was created to make.
    if (!canPrompt) return gate.unattendedRefusal(call.toolName, verdict);
    const approved = await interaction.requestApproval(call, verdict.approval, verdict.remember);
    return approved ? undefined : "The user declined this action.";
  }
}
