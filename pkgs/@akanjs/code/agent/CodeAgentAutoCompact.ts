import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { type AkanCodeCompactAt, AkanCodeCompaction } from "./AkanCodeCompaction";

// Where this session compacts, as the person or the host chose it: a share of the window, or a token count.
export class CodeAgentAutoCompact {
  readonly #session: () => AgentSession;
  readonly #contextCap: number;
  #percent: number | undefined;
  #tokens: number | undefined;

  constructor(session: () => AgentSession, contextCap = 0) {
    this.#session = session;
    this.#contextCap = contextCap > 0 ? Math.floor(contextCap) : 0;
  }

  get at(): AkanCodeCompactAt {
    return { percent: this.#percent, tokens: this.#tokens };
  }

  /** A token count wins over a percent; neither restores the default. Throws when the model cannot hold the choice. */
  set(percent: number | undefined, tokens?: number) {
    const wantedTokens = AkanCodeCompaction.normalizeTokens(tokens);
    const wanted = { percent: wantedTokens ? undefined : AkanCodeCompaction.normalize(percent), tokens: wantedTokens };
    const problem = this.#problem(wanted);
    if (problem) throw new Error(problem);
    this.#percent = wanted.percent;
    this.#tokens = wanted.tokens;
    this.#apply();
  }

  // A share that fit one window can fall under the kept turns of a smaller one, and would compact every turn.
  /** Takes the choice if the current model can hold it, and returns what to warn about when it cannot. */
  fit(at: AkanCodeCompactAt = this.at) {
    const problem = this.#problem(at);
    this.#percent = problem ? undefined : at.percent;
    this.#tokens = problem ? undefined : at.tokens;
    this.#apply();
    return problem ? [`${problem} Autocompact is back to the default.`] : [];
  }

  #effective(): AkanCodeCompactAt {
    const session = this.#session();
    const model = session.model;
    if (!this.#contextCap || !model || this.#contextCap >= model.contextWindow) return this.at;
    const chosen = AkanCodeCompaction.thresholdOf(model.contextWindow, this.at);
    if (this.#contextCap < chosen) {
      const { keepRecentTokens } = session.settingsManager.getCompactionSettings(model);
      if (!AkanCodeCompaction.problemOf(model, { tokens: this.#contextCap }, keepRecentTokens))
        return { tokens: this.#contextCap };
    }
    return this.at;
  }

  #problem(at: AkanCodeCompactAt) {
    const session = this.#session();
    const model = session.model;
    if (!model || (!at.percent && !at.tokens)) return undefined;
    const { keepRecentTokens } = session.settingsManager.getCompactionSettings(model);
    return AkanCodeCompaction.problemOf(model, at, keepRecentTokens);
  }

  // Never before the session is built: `settingsManager.reload()` drops whatever `applyOverrides` set.
  #apply() {
    const session = this.#session();
    if (session.model) AkanCodeCompaction.apply(session.settingsManager, session.model, this.#effective());
  }
}
