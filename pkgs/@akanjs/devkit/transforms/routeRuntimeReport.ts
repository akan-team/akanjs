import path from "node:path";
import type { RouteRuntimeCost, RouteRuntimeWarning } from "./routeRuntimeCosts";
import type { RouteRuntimeCause } from "./routeRuntimePlan";

export interface RouteRuntimeBuildReport {
  app: string;
  routes: number;
  perModule: string[];
  //? Routes the analysis could load per module, kept whole because the build measured them no smaller that way.
  notSmaller: string[];
  //? Routes no smaller per module than where every page keeps the whole runtime, which came out larger still when the
  //? build kept it for them among this app's other pages: they load per module.
  refused?: string[];
  causes: RouteRuntimeCause[];
  //? Only the lines the build measured to cost their pages something, the dearest first.
  costs?: RouteRuntimeCost[];
  dictionary?: RouteRuntimeDictionaryFallback[];
  //? Signal files whose slices or endpoints no page can be told the names of.
  unread?: RouteRuntimeWarning[];
}

export interface RouteRuntimeDictionaryFallback {
  file: string;
  line?: number;
  why: string;
  routes: string[];
  //? The file those routes open by `import()`: they load every text once it opens, not before.
  late?: string;
}

const count = (items: readonly unknown[], one: string, many = `${one}s`) =>
  `${items.length} ${items.length === 1 ? one : many}`;

export class RouteRuntimeReport {
  //? Under `.akan/cache`: the development server clears the rest of `.akan` when it starts.
  static readonly file = ".akan/cache/route-runtime.json";
  static readonly shown = 6;

  static summary({ perModule, notSmaller, routes }: RouteRuntimeBuildReport): string {
    const named = routes - perModule.length - notSmaller.length;
    const verb = (many: number, word: string) => (many === 1 ? `${word}s` : word);
    return [
      `${count(perModule, "route")} ${verb(perModule.length, "load")} per module`,
      `${notSmaller.length} ${verb(notSmaller.length, "keep")} the whole runtime because per module would not be smaller`,
      ...(named > 0 ? [`${named} ${verb(named, "keep")} it for a reason \`akan quality runtime\` names`] : []),
    ].join(", ");
  }

  static format(reports: readonly RouteRuntimeBuildReport[]): string {
    return reports
      .map((report) =>
        [
          `Last build of apps/${report.app}: ${RouteRuntimeReport.summary(report)}.`,
          ...RouteRuntimeReport.#perModuleLines(report.perModule),
          ...(report.unread ?? []).map(
            ({ file, line, message, fix }) => `  [signal] ${file}:${line} ${message} (${fix})`,
          ),
          ...(report.costs ?? []).map((cost) => RouteRuntimeReport.#costLine(cost)),
          ...report.causes.flatMap((cause) => RouteRuntimeReport.#causeLines(cause)),
          ...RouteRuntimeReport.#refusedLines(report.refused ?? []),
          ...(report.dictionary ?? []).flatMap((fallback) => RouteRuntimeReport.#dictionaryLines(fallback)),
        ].join("\n"),
      )
      .join("\n\n");
  }

  static #perModuleLines(routes: readonly string[]): string[] {
    if (routes.length === 0) return [];
    const more =
      routes.length > RouteRuntimeReport.shown ? `, and ${routes.length - RouteRuntimeReport.shown} more` : "";
    return [`  per module: ${routes.slice(0, RouteRuntimeReport.shown).join(", ")}${more}`];
  }

  static #costLine({ file, line, routes, bytes }: RouteRuntimeCost): string {
    return `  costs ${count(routes, "route")} ${Math.round(bytes / 1024)} KB each: ${file}${line ? `:${line}` : ""}`;
  }

  static #causeLines({ rule, file, line, message, entries, routes, chains }: RouteRuntimeCause): string[] {
    const where = file ? `${file}${line ? `:${line}` : ""} ` : "";
    const listed = routes.slice(0, RouteRuntimeReport.shown).join(", ");
    const more =
      routes.length > RouteRuntimeReport.shown ? `, and ${routes.length - RouteRuntimeReport.shown} more` : "";
    return [
      `  [${rule}] ${where}${message}`,
      `    ${count(entries, "entry", "entries")} on ${count(routes, "route")}${routes.length ? `: ${listed}${more}` : ""}`,
      ...chains.map((chain) => `    reached as ${RouteRuntimeReport.#chain(chain)}`),
    ];
  }

  static #refusedLines(routes: readonly string[]): string[] {
    if (routes.length === 0) return [];
    const more =
      routes.length > RouteRuntimeReport.shown ? `, and ${routes.length - RouteRuntimeReport.shown} more` : "";
    return [
      `  ${count(routes, "route")} measured no smaller per module than where every page keeps the whole runtime, and larger still keeping it here, so ${routes.length === 1 ? "it loads" : "they load"} per module: ${routes.slice(0, RouteRuntimeReport.shown).join(", ")}${more}`,
    ];
  }

  static #dictionaryLines({ file, line, why, routes, late }: RouteRuntimeDictionaryFallback): string[] {
    const more =
      routes.length > RouteRuntimeReport.shown ? `, and ${routes.length - RouteRuntimeReport.shown} more` : "";
    return [
      `  [dictionary] ${file}${line ? `:${line}` : ""} ${why}`,
      `    ${count(routes, "route")} ${routes.length === 1 ? "loads" : "load"} every text of the page dictionary${late ? ` once ${late} opens` : ""}: ${routes.slice(0, RouteRuntimeReport.shown).join(", ")}${more}`,
    ];
  }

  static #chain(chain: readonly string[]) {
    return chain.length > 6
      ? `${chain.slice(0, 2).join(" → ")} → … → ${chain.slice(-3).join(" → ")}`
      : chain.join(" → ");
  }

  static async write(appDir: string, report: RouteRuntimeBuildReport) {
    await Bun.write(path.join(appDir, RouteRuntimeReport.file), `${JSON.stringify(report, null, 1)}\n`);
  }

  static async addDictionary(appDir: string, dictionary: RouteRuntimeDictionaryFallback[]) {
    const report: RouteRuntimeBuildReport | null = await Bun.file(path.join(appDir, RouteRuntimeReport.file))
      .json()
      .catch(() => null);
    if (report) await RouteRuntimeReport.write(appDir, { ...report, dictionary });
  }

  static async read(workspaceRoot: string): Promise<RouteRuntimeBuildReport[]> {
    const files = [...new Bun.Glob(`apps/*/${RouteRuntimeReport.file}`).scanSync({ cwd: workspaceRoot, dot: true })];
    const reports = await Promise.all(
      files.sort().map((file) =>
        Bun.file(path.join(workspaceRoot, file))
          .json()
          .catch(() => null),
      ),
    );
    return reports.filter((report): report is RouteRuntimeBuildReport => !!report && Array.isArray(report.causes));
  }
}
