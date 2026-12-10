import type { SettingsManager } from "@earendil-works/pi-coding-agent";
import type { CodeAgentModel } from "./akanCodeModel";

type CompactedModel = Pick<CodeAgentModel, "provider" | "id" | "contextWindow">;

/** Where compaction starts: a share of the window or a token count, the count winning; neither is the default. */
export interface AkanCodeCompactAt {
  percent?: number | undefined;
  tokens?: number | undefined;
}

// The engine compacts above `contextWindow - reserveTokens`, so a share of the window becomes a reserve per model.
export class AkanCodeCompaction {
  // Twice the engine's 16,384: at 16k a reasoning model stops mid-thought at the compaction threshold,
  // and the recovery re-sends a near-full window to retry the turn.
  static readonly reserveFloor = 32_768;
  static readonly steps = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;

  static isStep(percent: number) {
    return AkanCodeCompaction.steps.some((step) => step === percent);
  }

  /** `100` is the default itself, so it is stored as no choice at all. */
  static normalize(percent: number | undefined) {
    if (percent === undefined) return undefined;
    if (!AkanCodeCompaction.isStep(percent))
      throw new Error(`Autocompact takes a percent in steps of 10: ${AkanCodeCompaction.steps.join(", ")}.`);
    return percent === 100 ? undefined : percent;
  }

  /** A token count is a whole positive number; anything else is a mistyped option, not a default. */
  static normalizeTokens(tokens: number | undefined) {
    if (tokens === undefined) return undefined;
    if (!Number.isInteger(tokens) || tokens <= 0)
      throw new Error("Autocompact takes a whole number of tokens above zero.");
    return tokens;
  }

  static thresholdOf(contextWindow: number, where: AkanCodeCompactAt | number | undefined) {
    const at = AkanCodeCompaction.#at(where);
    const share = at.tokens ?? (at.percent ? Math.floor((contextWindow * at.percent) / 100) : contextWindow);
    return Math.min(share, contextWindow - AkanCodeCompaction.reserveFloor);
  }

  static #at(where: AkanCodeCompactAt | number | undefined): AkanCodeCompactAt {
    return typeof where === "object" ? where : { percent: where };
  }

  static apply(settings: SettingsManager, model: CompactedModel, at: AkanCodeCompactAt | number | undefined) {
    const threshold = AkanCodeCompaction.thresholdOf(model.contextWindow, at);
    // Keyed by model, so the next model is never checked against a reserve sized for this one's window.
    settings.applyOverrides({
      compaction: {
        modelOverrides: { [`${model.provider}/${model.id}`]: { reserveTokens: model.contextWindow - threshold } },
      },
    });
  }

  /** Why `at` cannot work on `model`, or undefined when it can. */
  static problemOf(model: CompactedModel, where: AkanCodeCompactAt | number, keepRecentTokens: number) {
    const at = AkanCodeCompaction.#at(where);
    const name = `${model.provider}/${model.id}`;
    if (model.contextWindow <= 0) return `${name} declares no context window, so it has no share to compact at.`;
    const threshold = AkanCodeCompaction.thresholdOf(model.contextWindow, at);
    if (threshold >= keepRecentTokens) return undefined;
    const k = (tokens: number) => `${Math.round(tokens / 1000)}k`;
    const asked = at.tokens ? `${k(at.tokens)} tokens` : `${at.percent}%`;
    return `Compacting at ${asked} of the ${k(model.contextWindow)} window of ${name} starts at ${k(threshold)}, under the ${k(keepRecentTokens)} of recent turns every compaction keeps, so every turn would compact again.`;
  }
}
