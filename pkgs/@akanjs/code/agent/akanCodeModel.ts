import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { AkanEnvKeys } from "../tools/AkanEnvKeys";

// The engine's `Model` type (from `pi-ai`) is not re-exported, so it is recovered from `getModel`.
export type CodeAgentModel = NonNullable<ReturnType<ModelRuntime["getModel"]>>;

export interface CodeAgentModelRef {
  provider: string;
  id: string;
}

/** DeepSeek's million-token window is what makes the always-loaded `AGENTS.md` affordable on every turn. */
export const akanCodeDefaultModel: CodeAgentModelRef = { provider: "deepseek", id: "deepseek-flash" };

// An empty API key yields a successful empty response rather than an error, so unauthorized providers are skipped.
export const akanCodeModel = async (runtime: ModelRuntime, ref?: CodeAgentModelRef) => {
  if (ref) {
    const requested = runtime.getModel(ref.provider, ref.id);
    if (!requested) throw new Error(`Unknown model: ${ref.provider}/${ref.id}`);
    if (!runtime.hasConfiguredAuth(ref.provider))
      throw new Error(`No API key configured for ${ref.provider}. Set ${AkanEnvKeys.envKeyOf(ref.provider)}.`);
    return requested;
  }
  const fallback = runtime.getModel(akanCodeDefaultModel.provider, akanCodeDefaultModel.id);
  if (fallback && runtime.hasConfiguredAuth(fallback.provider)) return fallback;
  return (await runtime.getAvailable())[0];
};

// A wrong catalogue entry is corrected by a models.json `modelOverrides` `input`, not by a list here.
// `deepseek/deepseek-v4-pro` is text-only by right: it accepts an image and then says it cannot view it.
export const akanCodeModelSupportsImages = (model: CodeAgentModel | undefined) => !!model?.input.includes("image");

// Deliberately the only check: `maxTokens >= contextWindow` or `reserveTokens > maxTokens` flag 1 model in 7.
export const akanCodeModelWarnings = (model: CodeAgentModel | undefined, compactionFloor: number) => {
  if (!model) return [];
  if (model.contextWindow >= compactionFloor) return [];
  return [
    `${model.provider}/${model.id} declares a ${model.contextWindow}-token context window, below the ${compactionFloor} the compaction policy needs, so every turn will compact immediately. Check the model entry in ~/.akan/code/models.json.`,
  ];
};
