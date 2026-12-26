import { modulePathOf } from "akanjs/common/moduleConvention.ts";
import { ApiPrefixes } from "./apiPrefixes";
import { type CalledEndpointChange, CalledEndpoints } from "./calledEndpoints";
import type { ChangedSources, VerifiedApp } from "./changedSources";
import { RenamedClasses } from "./renamedClasses";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

interface BrokenCall extends Omit<CalledEndpointChange, "name"> {
  /** One endpoint, or all a file lost at once. */
  names: string[];
  apps: Set<string>;
}

/** Names the endpoints a change takes from the builds of a native app that are installed already. */
export class VerifyOldBuilds {
  static readonly code = "akan.endpoint.old-build";

  /** `apps` are those that declare `native`: a page of the web is loaded anew with the server it calls. */
  static async found(sources: ChangedSources, apps: VerifiedApp[]): Promise<VerifyDiagnostic[]> {
    const moved = await Promise.all(apps.map(({ name }) => VerifyOldBuilds.#movedServer(sources, name)));
    return [...moved.flat(), ...(await VerifyOldBuilds.#brokenCalls(sources, apps))];
  }

  static async #movedServer(sources: ChangedSources, app: string): Promise<VerifyDiagnostic[]> {
    const file = `apps/${app}/akan.config.ts`;
    const texts = await sources.textsOf(file);
    if (!texts) return [];
    const now = new ApiPrefixes(texts.working);
    const change = now.problemSince(new ApiPrefixes(texts.base));
    if (!change) return [];
    const message = `installed builds of ${app} ${change.problem}`;
    const fix = `keep \`${change.option}\` as it was: each build took it along`;
    return [VerifyOldBuilds.#warning({ file, line: now.line, message, fix })];
  }

  static async #brokenCalls(sources: ChangedSources, apps: VerifiedApp[]): Promise<VerifyDiagnostic[]> {
    const sides = await sources.sidesOf("signal", apps);
    if (!sides) return [];
    const named = await sources.sidesOf("constant", apps);
    const renamed = named ? new RenamedClasses(named.base, named.working) : undefined;
    const before = new CalledEndpoints(sides.base);
    const after = new CalledEndpoints(sides.working, before);
    const broken = new Map<string, BrokenCall>();
    for (const app of sides.apps)
      for (const { name, ...change } of CalledEndpoints.changesBetween(before, after, app.owners, renamed)) {
        const { kind, file, problem } = change;
        const key = [file, kind, kind === "gone" || kind === "covered" ? problem : name].join("\n");
        const entry = broken.get(key) ?? { ...change, names: [], apps: new Set() };
        if (!entry.names.includes(name)) entry.names.push(name);
        entry.apps.add(app.name);
        broken.set(key, entry);
      }
    return [...broken.values()].map(VerifyOldBuilds.#diagnosticOf);
  }

  static #diagnosticOf(broken: BrokenCall): VerifyDiagnostic {
    const { names, problem, file, line, apps } = broken;
    const calls = names.map((name) => `fetch.${name}`);
    const listed = calls.length > 4 ? `${calls.slice(0, 3).join(", ")} and ${calls.length - 3} more` : calls.join(", ");
    const message = `installed builds of ${[...apps].join(", ")} may still call ${listed}, which ${problem ?? (calls.length > 1 ? "are gone" : "is gone")}`;
    return VerifyOldBuilds.#warning({ file, line, message, fix: VerifyOldBuilds.#fixOf(broken) });
  }

  static #fixOf({ kind, file }: BrokenCall): string {
    if (kind === "gone")
      return "keep it beside the new one, marked `@deprecated`, until the request log shows no call of it";
    if (kind === "covered") {
      const module = modulePathOf(file);
      const lists = module?.kind === "service" ? ["endpoints"] : ["endpoints", "slices"];
      const spreads = lists.map((list) => `\`...${module?.name}.${list}\``).join(", ");
      return `spread the library's own into its classes: ${spreads}`;
    }
    if (kind === "moved")
      return "keep the old address with the options `name`, `path`, `prefix`, `globalPrefix` or `method`";
    return "keep it as it was and give the new shape an endpoint of its own";
  }

  static #warning(told: Pick<VerifyDiagnostic, "file" | "line" | "message" | "fix">): VerifyDiagnostic {
    return { step: "lint", col: 0, code: VerifyOldBuilds.code, severity: "warning", ...told };
  }
}
