import path from "node:path";
import { isRecord, toError } from "akanjs/common";
import { FontPruner } from "../frontendBuild/fontPruner";
import { servedBrotliBytesOf } from "../frontendBuild/precompressArtifacts";
import { JsonFormatter } from "../util/jsonFormatter";

export interface RouteJsSize {
  routeId: string;
  files: number;
  rawBytes: number;
  brotliBytes: number;
  /** What the route opens by itself once it has started (`StartOpenings`), which `files` and the bytes leave out. */
  opened: { files: number; brotliBytes: number };
}

export type RouteJsFileSizes = Map<string, { raw: number; brotli: number }>;

export interface RouteJsOverage {
  routeId: string;
  /** Which of the route's two numbers is over: its first files, or the ones it opens by itself after them. */
  of: "loads" | "opens";
  brotliBytes: number;
  budgetKB: number;
  limitBytes: number;
}

export type RouteJsBudgetMode = "enforce" | "update" | "raise" | "report" | "off";

export interface RouteJsBudgetWarning {
  file: string;
  message: string;
  fix: string;
}

export interface RouteJsBudgetStatus {
  summary: string;
  warnings?: RouteJsBudgetWarning[];
}

export interface RouteJsBudgetFlags {
  checkBudget?: boolean;
  updateBudget?: boolean;
  raiseBudget?: boolean;
}

interface BudgetTarget {
  app: string;
  source: string;
}

export interface RouteJsBudgetCheck {
  mode: Exclude<RouteJsBudgetMode, "off">;
  app: string;
  budgetPath: string;
  source: string;
  environment: string;
}

export class RouteJsBudget {
  static readonly fileName = "akan.budget.json";
  static readonly section = "routeJsBrotliKB";
  //? Apart from the first: a file recorded before it has none, and then nothing is checked against it.
  static readonly openedSection = "routeOpenedJsBrotliKB";
  static readonly tableRows = 10;
  //? BundleSizeGate's slack: bundles inline `AKAN_PUBLIC_*`, so a local build measures over 1KB off a `--env main` one.
  static readonly #relativeSlack = 0.01;
  static readonly #absoluteSlack = 4096;

  //? A file brotli does not shrink has no `.br` sidecar (precompressArtifacts writes none), so it is served, and counted, raw.
  static async fileSizes(
    artifactDir: string,
    modulesByRoute: Record<string, string[]>,
    { precompressed = true }: { precompressed?: boolean } = {},
  ): Promise<RouteJsFileSizes> {
    const sizeByUrl: RouteJsFileSizes = new Map();
    const sizeOf = async (url: string) => {
      const file = path.join(artifactDir, url.replace(/^\/_akan\//, ""));
      const raw = Bun.file(file).size;
      if (!precompressed) return { raw, brotli: await servedBrotliBytesOf(artifactDir, file) };
      const sidecar = Bun.file(`${file}.br`);
      return { raw, brotli: (await sidecar.exists()) ? sidecar.size : raw };
    };
    for (const url of new Set(Object.values(modulesByRoute).flat())) sizeByUrl.set(url, await sizeOf(url));
    return sizeByUrl;
  }

  static sizesOf(
    modulesByRoute: Record<string, string[]>,
    sizeByUrl: RouteJsFileSizes,
    openedByRoute: Record<string, string[]> = {},
  ): RouteJsSize[] {
    const bytesOf = (urls: string[], kind: "raw" | "brotli") =>
      urls.reduce((total, url) => total + (sizeByUrl.get(url)?.[kind] ?? 0), 0);
    return Object.entries(modulesByRoute)
      .map(([routeId, urls]) => {
        const opened = openedByRoute[routeId] ?? [];
        return {
          routeId,
          files: urls.length,
          rawBytes: bytesOf(urls, "raw"),
          brotliBytes: bytesOf(urls, "brotli"),
          opened: { files: opened.length, brotliBytes: bytesOf(opened, "brotli") },
        };
      })
      .sort((a, b) => b.brotliBytes - a.brotliBytes || RouteJsBudget.#byCodeUnit(a.routeId, b.routeId));
  }

  static async measure(
    artifactDir: string,
    modulesByRoute: Record<string, string[]>,
    options: { precompressed?: boolean } = {},
  ): Promise<RouteJsSize[]> {
    return RouteJsBudget.sizesOf(modulesByRoute, await RouteJsBudget.fileSizes(artifactDir, modulesByRoute, options));
  }

  static modeOf({ checkBudget = false, updateBudget = false, raiseBudget = false }: RouteJsBudgetFlags) {
    if ([checkBudget, updateBudget, raiseBudget].filter(Boolean).length > 1)
      throw new Error("Pass at most one of --check-budget, --update-budget and --raise-budget.");
    return checkBudget ? "enforce" : updateBudget ? "update" : raiseBudget ? "raise" : "report";
  }

  static async load(filePath: string, source = filePath): Promise<RouteJsBudget | null> {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return null;
    return RouteJsBudget.parse(await file.text(), source);
  }

  //? A deploy build and `akan verify`'s edit loop only report: `enforce` (`--check-budget`, run by CI) is the gate.
  static async check(sizes: RouteJsSize[], check: RouteJsBudgetCheck): Promise<RouteJsBudgetStatus> {
    const { mode, app, budgetPath, source, environment } = check;
    const { committed, unreadable } = await RouteJsBudget.#loadFor(mode, budgetPath, source);
    if (mode === "enforce" && !committed)
      throw new Error(`--check-budget found no ${source}: record one with \`akan build ${app} --update-budget\`.`);
    const budget =
      mode === "raise"
        ? new RouteJsBudget().tightenedBy(sizes, environment)
        : mode === "update"
          ? (committed ?? new RouteJsBudget()).tightenedBy(sizes, environment)
          : committed;
    if ((mode === "update" || mode === "raise") && budget) await Bun.write(budgetPath, budget.stringify());
    const overages = budget?.overages(sizes) ?? [];
    const unbudgeted = budget?.unbudgeted(sizes) ?? [];
    const envNote = committed?.envNote(environment) ?? "";
    const target = { app, source };
    const failures = [
      ...(overages.length && mode !== "report" ? [RouteJsBudget.formatOverages(overages, target, envNote)] : []),
      ...(unbudgeted.length && mode === "enforce" ? [RouteJsBudget.formatUnbudgeted(unbudgeted, target)] : []),
    ];
    if (failures.length) throw new Error(failures.join("\n"));
    if (mode === "update" || mode === "raise")
      return { summary: RouteJsBudget.#writtenSummary(check, unreadable, committed, budget) };
    if (unreadable)
      return {
        summary: `${unreadable}, not checked`,
        warnings: [
          {
            file: source,
            message: `${unreadable}; akan build --check-budget fails on it`,
            fix: `correct it, or rewrite it with akan build ${app} --update-budget`,
          },
        ],
      };
    if (!budget) return { summary: `no ${RouteJsBudget.fileName}` };
    const warnings = [
      ...overages.map(({ routeId, of, brotliBytes, limitBytes }) => ({
        file: source,
        message: `${routeId} ${of} ${RouteJsBudget.#bytes(brotliBytes)} bytes brotli${of === "opens" ? " by itself as it starts" : ""}, over its limit of ${RouteJsBudget.#bytes(limitBytes)}${envNote}; akan build --check-budget fails on it`,
        fix: `shrink what the route ${of}, or raise its entry with akan build ${app} --raise-budget`,
      })),
      ...unbudgeted.map((routeId) => ({
        file: source,
        message: `${routeId} has no entry; akan build --check-budget fails on it`,
        fix: `record it with akan build ${app} --update-budget`,
      })),
    ];
    const over = [...new Set(overages.map(({ routeId }) => routeId))];
    const verdict = over.length
      ? `${over.length} route(s) over ${source}${envNote}, reported only: ${over.join(", ")}`
      : `within ${source}${envNote}`;
    const unbudgetedNote = unbudgeted.length ? `; ${unbudgeted.length} route(s) without an entry` : "";
    const unopenedNote = budget.openedKbByRoute
      ? ""
      : `; no "${RouteJsBudget.openedSection}", which --update-budget adds`;
    return { summary: `${verdict}${unbudgetedNote}${unopenedNote}`, ...(warnings.length ? { warnings } : {}) };
  }

  static #writtenSummary(
    { mode, source }: RouteJsBudgetCheck,
    unreadable: string | null,
    committed: RouteJsBudget | null,
    written: RouteJsBudget | null,
  ) {
    if (unreadable) return `${source} rewritten (${unreadable})`;
    if (mode === "update") return `${source} updated`;
    const opened = committed?.openedKbByRoute;
    const raised = new Set([
      ...[...(written?.kbByRoute ?? [])].filter(([routeId, kb]) => kb > (committed?.kbByRoute.get(routeId) ?? kb)),
      ...[...(written?.openedKbByRoute ?? [])].filter(([routeId, kb]) => opened && kb > (opened.get(routeId) ?? 0)),
    ]);
    const names = [...new Set([...raised].map(([routeId]) => routeId))];
    return `${source} re-recorded at each route's measured size${names.length ? `, raised: ${names.join(", ")}` : ""}`;
  }

  static async #loadFor(mode: RouteJsBudgetCheck["mode"], budgetPath: string, source: string) {
    try {
      return { committed: await RouteJsBudget.load(budgetPath, source), unreadable: null };
    } catch (error) {
      if (mode === "enforce") throw error;
      return { committed: null, unreadable: toError(error).message.replace(/\.$/, "") };
    }
  }

  static parse(text: string, source = RouteJsBudget.fileName): RouteJsBudget {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`${source} is not valid JSON.`);
    }
    const record = isRecord(json) ? json : {};
    const entriesOf = (name: string) => {
      const section = record[name];
      if (!isRecord(section) || !Object.values(section).every((kb) => Number.isInteger(kb) && Number(kb) > 0))
        throw new Error(`${source}: "${name}" maps each route id to a whole number of KB.`);
      return new Map(Object.entries(section as Record<string, number>));
    };
    const kbByRoute = entriesOf(RouteJsBudget.section);
    const opened = record[RouteJsBudget.openedSection] === undefined ? null : entriesOf(RouteJsBudget.openedSection);
    if (record.env !== undefined && typeof record.env !== "string")
      throw new Error(`${source}: "env" names the environment the entries were measured for.`);
    return new RouteJsBudget(kbByRoute, record.env, opened);
  }

  static kbOf(bytes: number) {
    return Math.ceil(bytes / 1024);
  }

  static limitOf(budgetKB: number) {
    const bytes = budgetKB * 1024;
    return bytes + Math.max(Math.ceil(bytes * RouteJsBudget.#relativeSlack), RouteJsBudget.#absoluteSlack);
  }

  static formatTable(sizes: RouteJsSize[]): string[] {
    const shown = sizes.slice(0, RouteJsBudget.tableRows);
    const width = Math.max(...shown.map(({ routeId }) => routeId.length));
    const { formatBytes } = FontPruner;
    return [
      "Route JS, largest first (brotli / raw / files / opened by itself as it starts):",
      ...shown.map(
        ({ routeId, brotliBytes, rawBytes, files, opened }) =>
          `  ${routeId.padEnd(width)}  ${formatBytes(brotliBytes).padStart(8)}  ${formatBytes(rawBytes).padStart(8)}  ${String(files).padStart(4)}  ${opened.files ? `+${formatBytes(opened.brotliBytes)} in ${opened.files}` : "-"}`,
      ),
      ...(sizes.length > shown.length ? [`  …and ${sizes.length - shown.length} more`] : []),
    ];
  }

  static formatOverages(overages: RouteJsOverage[], target: BudgetTarget, envNote = ""): string {
    const bytes = RouteJsBudget.#bytes;
    const { source } = target;
    const count = new Set(overages.map(({ routeId }) => routeId)).size;
    return [
      `${count} route${count === 1 ? "" : "s"} over the JS budget in ${source}${envNote}:`,
      ...overages.map(
        ({ routeId, of, brotliBytes, budgetKB, limitBytes }) =>
          `  ${routeId}: ${bytes(brotliBytes)} bytes brotli${of === "opens" ? " opened by itself as it starts" : ""}, over its limit of ${bytes(limitBytes)} (${budgetKB}KB + the larger of 1% and 4KB)`,
      ),
      RouteJsBudget.#overageFix(target),
    ].join("\n");
  }

  static formatUnbudgeted(routeIds: string[], { app, source }: BudgetTarget): string {
    return [
      `${routeIds.length} route${routeIds.length === 1 ? "" : "s"} with no entry in ${source}, which --check-budget checks every route against:`,
      ...routeIds.map((routeId) => `  ${routeId}`),
      `Record ${routeIds.length === 1 ? "it" : "them"} in the same change: \`akan build ${app} --update-budget\` adds each new route at its measured size.`,
    ].join("\n");
  }

  static #overageFix({ app, source }: BudgetTarget) {
    return `Shrink what the route loads. If the growth is intended, record it in the same change: \`akan build ${app} --raise-budget\` re-records every route at its measured size, or raise the route's entry in ${source} by hand.`;
  }

  static #bytes(value: number) {
    return value.toLocaleString("en-US");
  }

  static #byCodeUnit(a: string, b: string) {
    return a < b ? -1 : a > b ? 1 : 0;
  }

  constructor(
    readonly kbByRoute: ReadonlyMap<string, number> = new Map(),
    readonly env?: string,
    /** Null for a file recorded before the section: a route left out of one that is there opens nothing. */
    readonly openedKbByRoute: ReadonlyMap<string, number> | null = null,
  ) {}

  overages(sizes: RouteJsSize[]): RouteJsOverage[] {
    return sizes.flatMap(({ routeId, brotliBytes, opened }) => {
      const budgetKB = this.kbByRoute.get(routeId);
      if (budgetKB === undefined) return [];
      return [
        ...RouteJsBudget.#overageOf(routeId, "loads", brotliBytes, budgetKB),
        ...(this.openedKbByRoute
          ? RouteJsBudget.#overageOf(routeId, "opens", opened.brotliBytes, this.openedKbByRoute.get(routeId) ?? 0)
          : []),
      ];
    });
  }

  static #overageOf(routeId: string, of: RouteJsOverage["of"], brotliBytes: number, budgetKB: number) {
    const limitBytes = RouteJsBudget.limitOf(budgetKB);
    return brotliBytes > limitBytes ? [{ routeId, of, brotliBytes, budgetKB, limitBytes }] : [];
  }

  envNote(environment: string) {
    return this.env && this.env !== environment ? ` (recorded for ${this.env}, built for ${environment})` : "";
  }

  unbudgeted(sizes: RouteJsSize[]): string[] {
    return sizes.filter(({ routeId }) => !this.kbByRoute.has(routeId)).map(({ routeId }) => routeId);
  }

  tightenedBy(sizes: RouteJsSize[], env?: string): RouteJsBudget {
    return new RouteJsBudget(
      new Map(
        sizes.map(({ routeId, brotliBytes }) => {
          const measured = RouteJsBudget.kbOf(brotliBytes);
          return [routeId, Math.min(this.kbByRoute.get(routeId) ?? measured, measured)];
        }),
      ),
      env ?? this.env,
      new Map(
        sizes.flatMap(({ routeId, opened }) => {
          const measured = RouteJsBudget.kbOf(opened.brotliBytes);
          const isRecorded = this.openedKbByRoute !== null && this.kbByRoute.has(routeId);
          const kb = isRecorded ? Math.min(this.openedKbByRoute?.get(routeId) ?? 0, measured) : measured;
          return kb > 0 ? [[routeId, kb] as const] : [];
        }),
      ),
    );
  }

  stringify(): string {
    const sorted = (entries: ReadonlyMap<string, number>) =>
      Object.fromEntries([...entries].sort(([a], [b]) => RouteJsBudget.#byCodeUnit(a, b)));
    return JsonFormatter.stringify(
      {
        ...(this.env ? { env: this.env } : {}),
        [RouteJsBudget.section]: sorted(this.kbByRoute),
        ...(this.openedKbByRoute ? { [RouteJsBudget.openedSection]: sorted(this.openedKbByRoute) } : {}),
      },
      RouteJsBudget.fileName,
    );
  }
}
