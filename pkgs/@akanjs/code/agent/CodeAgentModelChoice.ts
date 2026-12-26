import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { CodeAgentEffort, CodeAgentProviderInfo } from "../wire";
import { akanCodeModel, akanCodeModelSupportsImages, type CodeAgentModelRef } from "./akanCodeModel";
import { CodeAgentAutoCompact } from "./CodeAgentAutoCompact";

export interface CodeAgentModelChoiceHost {
  session: () => AgentSession;
  contextCap: number;
  onWarning: (message: string) => void;
  onChange: () => void;
}

// The model a session runs on, and what is set against that model: its effort and where it compacts.
export class CodeAgentModelChoice {
  readonly autoCompact: CodeAgentAutoCompact;
  readonly #host: CodeAgentModelChoiceHost;

  constructor(host: CodeAgentModelChoiceHost) {
    this.#host = host;
    this.autoCompact = new CodeAgentAutoCompact(host.session, host.contextCap);
  }

  get canSeeImages() {
    return akanCodeModelSupportsImages(this.#host.session().model);
  }

  efforts(): CodeAgentEffort[] {
    const session = this.#host.session();
    return session.supportsThinking() ? session.getAvailableThinkingLevels() : [];
  }

  setEffort(effort: CodeAgentEffort) {
    const session = this.#host.session();
    if (!session.supportsThinking()) throw new Error(`${session.model?.id ?? "this model"} does no reasoning`);
    // The engine clamps rather than refuses, so the frame that follows is the level that took, not the one asked.
    session.setThinkingLevel(effort);
    this.#host.onChange();
  }

  catalogue(): CodeAgentProviderInfo[] {
    const { modelRuntime: runtime, model: current } = this.#host.session();
    return runtime
      .getProviders()
      .map((provider) => ({
        id: provider.id,
        name: provider.name ?? provider.id,
        authorized: runtime.hasConfiguredAuth(provider.id),
        models: (runtime.getModels(provider.id) ?? []).map((model) => ({
          id: model.id,
          name: model.name,
          ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
          current: model.provider === current?.provider && model.id === current?.id,
        })),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async set(ref: CodeAgentModelRef) {
    const session = this.#host.session();
    const model = await akanCodeModel(session.modelRuntime, ref);
    if (!model) throw new Error(`Unknown model: ${ref.provider}/${ref.id}`);
    await session.setModel(model);
    for (const message of this.autoCompact.fit()) this.#host.onWarning(message);
    this.#host.onChange();
  }

  setAutoCompactAt(percent: number | undefined, tokens?: number) {
    this.autoCompact.set(percent, tokens);
    this.#host.onChange();
  }
}
