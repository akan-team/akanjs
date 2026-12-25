import { CalledEndpoints } from "./calledEndpoints";
import type { ChangedSources, VerifiedApp } from "./changedSources";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

interface BrokenCall {
  /** One endpoint, or all a file lost at once. */
  names: string[];
  problem: string | null;
  file: string;
  line: number;
  apps: Set<string>;
}

/** Names the endpoints a change takes from the builds of a native app that are installed already. */
export class VerifyOldBuilds {
  static readonly code = "akan.endpoint.old-build";

  /** `apps` are those that declare `native`: a page of the web is loaded anew with the server it calls. */
  static async found(sources: ChangedSources, apps: VerifiedApp[]): Promise<VerifyDiagnostic[]> {
    const sides = await sources.sidesOf("signal", apps);
    if (!sides) return [];
    const before = new CalledEndpoints(sides.base);
    const after = new CalledEndpoints(sides.working, before);
    const broken = new Map<string, BrokenCall>();
    for (const app of sides.apps)
      for (const { name, problem, file, line } of CalledEndpoints.changesBetween(before, after, app.owners)) {
        const key = [file, problem === null ? "" : name].join("\n");
        const entry = broken.get(key) ?? { names: [], problem, file, line, apps: new Set() };
        if (!entry.names.includes(name)) entry.names.push(name);
        entry.apps.add(app.name);
        broken.set(key, entry);
      }
    return [...broken.values()].map(VerifyOldBuilds.#diagnosticOf);
  }

  static #diagnosticOf({ names, problem, file, line, apps }: BrokenCall): VerifyDiagnostic {
    const calls = names.map((name) => `fetch.${name}`);
    const listed = calls.length > 4 ? `${calls.slice(0, 3).join(", ")} and ${calls.length - 3} more` : calls.join(", ");
    return {
      step: "lint",
      file,
      line,
      col: 0,
      code: VerifyOldBuilds.code,
      severity: "warning",
      message: `installed builds of ${[...apps].join(", ")} may still call ${listed}, which ${problem ?? (calls.length > 1 ? "are gone" : "is gone")}`,
      fix:
        problem === null
          ? "keep it beside the new one, marked `@deprecated`, until the request log shows no call of it"
          : "keep it as it was and give the new shape an endpoint of its own",
    };
  }
}
