import type { BuilderReq } from "akanjs/server/buildContract";
import { resolveSsrPageEntriesForApp } from "../artifact/implicitRootLayout";
import { computeRouteSeedIndex } from "../artifact/routeSeedIndex";
import type { App } from "../command";
import { BuildTarget } from "../frontendBuild/buildTarget";
import type { ClientEntryDiscovery } from "../frontendBuild/clientBuildTypes";
import { GraphClientEntryDiscovery } from "../frontendBuild/clientEntryDiscovery";
import { RouteClientBuilder, type RouteClientBuildResult } from "../frontendBuild/routeClientBuilder";

interface FoundEntries {
  discovery: ClientEntryDiscovery;
  seeds: string[];
  entries: string[];
}

//* Every route's client bundle, built in the resident builder while the boot build runs in its worker, where the first
//* page waited for it after the server was ready. It answers only what the sources it read still answer: the builder
//* drops it at the first save, and whatever it cannot answer is built, and its failure reported, by an ordinary build.
export class BootRouteBuild {
  readonly discovery: Promise<ClientEntryDiscovery | null>;
  /** Every client entry the routes reach. */
  readonly entries: Promise<string[] | null>;
  /** Never rejects. */
  readonly settled: Promise<void>;
  readonly #found: Promise<FoundEntries | null>;
  readonly #built: Promise<RouteClientBuildResult | null>;

  constructor(app: App) {
    this.discovery = GraphClientEntryDiscovery.create(app).catch(() => null);
    this.#found = this.#find(app).catch(() => null);
    this.entries = this.#found.then((found) => found?.entries ?? null);
    this.#built = this.#found
      .then(async (found) =>
        found
          ? await new RouteClientBuilder({
              app,
              seeds: found.seeds,
              entries: found.entries,
              browser: "registry",
              buildTarget: BuildTarget.dev(app),
            }).build()
          : null,
      )
      .catch(() => null);
    this.settled = this.#built.then(() => undefined);
  }

  async #find(app: App): Promise<FoundEntries | null> {
    const discovery = await this.discovery;
    if (!discovery) return null;
    const { globalLayoutFiles, entries } = computeRouteSeedIndex(
      await resolveSsrPageEntriesForApp(app, await app.getPageKeys()),
    );
    const seeds = [...new Set([...globalLayoutFiles, ...entries.flatMap((entry) => entry.seeds)])].sort();
    return { discovery, seeds, entries: await discovery.discover(seeds) };
  }

  async answer({
    seeds,
    graphSeeds = [],
    knownEntries,
  }: Pick<BuilderReq, "seeds" | "graphSeeds" | "knownEntries">): Promise<RouteClientBuildResult | null> {
    if (knownEntries.length > 0) return null;
    const found = await this.#found;
    if (!found || JSON.stringify([...graphSeeds].sort()) !== JSON.stringify(found.seeds)) return null;
    const built = await this.#built;
    const discovered = await found.discovery.discover(seeds);
    if (!built || !discovered.every((entry) => found.entries.includes(entry))) return null;
    const clientDeps = new Set(discovered.flatMap((entry) => built.clientDepsByEntry?.[entry] ?? []));
    return { ...built, discoveredEntries: discovered, clientDeps: [...clientDeps].sort() };
  }
}
