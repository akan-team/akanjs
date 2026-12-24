import { rm } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import type { RouteRuntime, RouteRuntimeAssumptions } from "../transforms/routeRuntime";
import { RouteRuntimeCosts } from "../transforms/routeRuntimeCosts";
import type { RouteRuntimeBundle } from "../transforms/routeRuntimeGraph";
import type { RouteRuntimeBuildReport } from "../transforms/routeRuntimeReport";
import type { ClientEntriesBundler } from "./clientEntriesBundler";
import { type RoutePaysVerdict, RouteRuntimePays } from "./routeRuntimePays";

export interface NarrowedBuild<Entries> {
  entries: Entries;
  kept: ReadonlySet<string>;
  bundle: Awaited<ReturnType<ClientEntriesBundler["bundle"]>>;
  runtime: RouteRuntime;
  report?: RouteRuntimeBuildReport;
}

export interface RouteRuntimeTrialsInput<Entries> {
  app: App;
  artifactDir: string;
  planned: RouteRuntimeBundle;
  routes: ReadonlyMap<string, readonly string[]>;
  bundleOf: (
    runtime: RouteRuntime,
    kept: ReadonlySet<string>,
    outputSubdir?: string,
  ) => Promise<NarrowedBuild<Entries>>;
  readRuntime: () => Promise<RouteRuntime | null>;
  sizedEntries: (entries: Entries) => ReadonlyMap<string, readonly string[]>;
}

interface Measured<Entries> {
  build: NarrowedBuild<Entries>;
  weights: ReadonlyMap<string, number>;
  verdicts: RoutePaysVerdict[];
}

const referenceSubdir = "client-whole";
const writtenSubdir = "client-written";
//? Each trial bundles the whole app again, and the entries left to try shrink slowly where pages share most of them.
const measuredTrials = 6;

//* The build a plan names, judged by the bytes and files each page loads first against the builds the same pages could have had.
export class RouteRuntimeTrials<Entries> {
  readonly #input: RouteRuntimeTrialsInput<Entries>;
  readonly #pays = new RouteRuntimePays();
  #assumed: RouteRuntimeAssumptions = {};

  constructor(input: RouteRuntimeTrialsInput<Entries>) {
    this.#input = input;
  }

  async run(runtime: RouteRuntime): Promise<NarrowedBuild<Entries>> {
    const { app, routes, planned, bundleOf } = this.#input;
    const first = await this.#sharedApart(await bundleOf(runtime, runtime.plan(planned)));
    const analysed = this.#perModuleIn(first);
    const { built, refused } =
      analysed.length > 0 ? await this.#keptWhereNotSmaller(first) : { built: first, refused: [] };
    const perModule = this.#perModuleIn(built);
    const causes = built.runtime.decided?.causes() ?? [];
    const costs = perModule.length < routes.size ? await this.#costsOf(built) : [];
    const { unreadSignals } = built.runtime.table;
    return {
      ...built,
      report: {
        app: app.name,
        routes: routes.size,
        perModule,
        notSmaller: analysed.filter((route) => !perModule.includes(route)),
        refused,
        causes,
        ...(costs.length ? { costs } : {}),
        ...(unreadSignals.length ? { unread: unreadSignals } : {}),
      },
    };
  }

  static async removeChunks(replaced: NarrowedBuild<unknown>["bundle"], served: NarrowedBuild<unknown>["bundle"]) {
    for (const chunk of replaced.graph.importsByChunk.keys())
      if (!served.graph.importsByChunk.has(chunk)) await rm(chunk, { force: true });
  }

  #perModuleIn({ kept }: NarrowedBuild<Entries>) {
    return [...this.#input.routes].filter(([, held]) => !held.some((entry) => kept.has(entry))).map(([route]) => route);
  }

  #sizesOf({ bundle, entries }: NarrowedBuild<Entries>) {
    return this.#pays.sizesOf(bundle, this.#input.sizedEntries(entries));
  }

  #weightsOf({ bundle, entries }: NarrowedBuild<Entries>) {
    const { requestBytes } = RouteRuntimePays;
    return this.#pays.sizesOf(bundle, this.#input.sizedEntries(entries), { requestBytes });
  }

  //? One entry shared by many pages, a layout's say, follows the pages keeping the whole runtime once they outnumber
  //? the rest, and the rest lose their split by it. Where that happens both builds are measured, and the smaller stays.
  async #sharedApart(guessed: NarrowedBuild<Entries>): Promise<NarrowedBuild<Entries>> {
    if (!guessed.runtime.decided?.guessed) return guessed;
    const { planned, bundleOf, readRuntime } = this.#input;
    const runtime = await readRuntime();
    if (!runtime) return guessed;
    const apart = await bundleOf(runtime, runtime.plan(planned, { guess: false }));
    const totals = await Promise.all(
      [guessed, apart].map(async (build) =>
        [...(await this.#weightsOf(build)).values()].reduce((sum, size) => sum + size, 0),
      ),
    );
    const [guessedTotal = 0, apartTotal = 0] = totals;
    const [served, replaced] = apartTotal < guessedTotal ? [apart, guessed] : [guessed, apart];
    if (served === apart) this.#assumed = { guess: false };
    await RouteRuntimeTrials.removeChunks(replaced.bundle, served.bundle);
    return served;
  }

  //? What the lines the analysis could not read cost: the same pages, built as if each had written its names out.
  async #costsOf(built: NarrowedBuild<Entries>) {
    const { app, artifactDir, routes, planned, bundleOf, readRuntime } = this.#input;
    const { decided } = built.runtime;
    if (!decided || !RouteRuntimeCosts.mayLose(decided.causes())) return [];
    const runtime = await readRuntime();
    if (!runtime) return [];
    const kept = runtime.plan(planned, { guess: false, written: true });
    const left = runtime.decided?.causes() ?? [];
    if (RouteRuntimeCosts.readable(decided.causes(), left).length === 0) return [];
    try {
      const written = await bundleOf(runtime, kept, writtenSubdir);
      return RouteRuntimeCosts.of({
        causes: decided.causes(),
        left,
        routes: [...routes.keys()],
        sizes: await this.#sizesOf(built),
        written: await this.#sizesOf(written),
      });
    } catch (error) {
      app.verbose(`[client-runtime] the cost of what the build cannot read was not measured: ${String(error)}`);
      return [];
    } finally {
      await rm(path.join(artifactDir, writtenSubdir), { recursive: true, force: true });
    }
  }

  //? A pass either keeps entries or refuses some for good, and neither set ever loses one, so the passes end.
  async #keptWhereNotSmaller(
    first: NarrowedBuild<Entries>,
  ): Promise<{ built: NarrowedBuild<Entries>; refused: string[] }> {
    const { artifactDir, routes, planned, bundleOf, readRuntime } = this.#input;
    //? A keep is never taken back, so a build that did not pay is replaced from a runtime read again.
    const bundleWith = async (
      verdicts: readonly RoutePaysVerdict[],
      last: NarrowedBuild<Entries> | null,
      subdir?: string,
    ) => {
      const runtime = await readRuntime();
      if (!runtime) return null;
      let kept = runtime.plan(planned, this.#assumed);
      for (const { entry, ...measured } of verdicts) kept = runtime.keep([entry], { rule: "not-smaller", ...measured });
      const build = await bundleOf(runtime, subdir ? runtime.keepAll() : kept, subdir);
      if (last) await RouteRuntimeTrials.removeChunks(last.bundle, build.bundle);
      return build;
    };
    const reference = await bundleWith([], null, referenceSubdir);
    if (!reference) return { built: first, refused: [] };
    const whole = await this.#weightsOf(reference);
    await rm(path.join(artifactDir, referenceSubdir), { recursive: true, force: true });
    let current: Measured<Entries> = { build: first, weights: await this.#weightsOf(first), verdicts: [] };
    let onDisk = first;
    const refused = new Set<string>();
    const refusedRoutes = new Set<string>();
    for (let trial = 0; trial < measuredTrials; trial++) {
      const verdicts = RouteRuntimePays.decide({
        entriesByRoute: routes,
        isKept: (entry) => current.build.kept.has(entry),
        isRefused: (entry) => refused.has(entry),
        whole,
        measured: current.weights,
      });
      if (verdicts.length === 0) break;
      const tried = await bundleWith([...current.verdicts, ...verdicts], onDisk);
      if (!tried) break;
      onDisk = tried;
      const weights = await this.#weightsOf(tried);
      const larger = RouteRuntimePays.larger({
        entriesByRoute: routes,
        wasKept: (entry) => current.build.kept.has(entry),
        isKept: (entry) => tried.kept.has(entry),
        before: current.weights,
        after: weights,
      });
      if (larger.length === 0) {
        current = { build: tried, weights, verdicts: [...current.verdicts, ...verdicts] };
        continue;
      }
      for (const route of larger) {
        refusedRoutes.add(route);
        for (const entry of routes.get(route) ?? []) refused.add(entry);
      }
      if (!verdicts.some(({ entry }) => refused.has(entry))) for (const { entry } of verdicts) refused.add(entry);
    }
    const built = onDisk === current.build ? onDisk : ((await bundleWith(current.verdicts, onDisk)) ?? onDisk);
    return { built, refused: [...refusedRoutes] };
  }
}
