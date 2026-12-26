import type { CodeAgentChanges } from "../agent/CodeAgentChanges";
import type { OsSandboxOptions } from "../agent/OsSandbox";
import type { AkanEditScopeResult } from "../tools/AkanEditScope";
import { AkanVerifier } from "../tools/AkanVerifier";
import type { TurnFeedbackSource } from "./TurnFeedback";

export interface VerifyFeedbackOptions {
  cwd: string;
  /** A read-only profile reports what is stale instead of running a chain that would write generated files. */
  readOnly?: boolean;
  sandbox?: OsSandboxOptions;
  changes?: CodeAgentChanges;
}

// A hook, not a reliance on the akan_verify tool: the observed failure is a model finishing without calling it.
export class VerifyFeedback implements TurnFeedbackSource {
  readonly key = "verify";
  readonly #options: VerifyFeedbackOptions;
  readonly #verifier: AkanVerifier;

  constructor(options: VerifyFeedbackOptions) {
    this.#options = options;
    this.#verifier = new AkanVerifier(options.cwd, options.sandbox);
  }

  begin() {}

  async observe(scope: AkanEditScopeResult) {
    if (!scope.apps.length && !scope.libs.length && !scope.pkgs.length) return undefined;
    if (this.#options.readOnly) return VerifyFeedback.#readOnlyNotice(scope.needsSync, [...scope.apps, ...scope.libs]);
    const verify = async () => await this.#verifier.verify(scope.paths);
    const report = await (this.#options.changes?.duringCheck(verify) ?? verify());
    return report.ok ? undefined : report.text;
  }

  static #readOnlyNotice(needsSync: boolean, targets: string[]) {
    if (!needsSync) return undefined;
    return `Files were added or removed under ${targets.join(", ")}, so the generated barrels are stale. This profile does not write, so run \`akan sync ${targets.join(" ")}\` yourself before trusting a typecheck.`;
  }
}
