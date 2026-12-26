// Which libraries a set of Maven roots brings, by Gradle's rule: the highest version anybody reachable asks for, asked
// again from the top until nothing changes. Two resolved sets merged by "the highest wins" are wrong in half of the
// cases (kotlinx-coroutines-android stays behind coroutines-core), so an app is always resolved as a whole.

import { hasLogin, loginAdvice } from "./https.ts";
import { CliError } from "./log.ts";
import {
  KOTLIN_STDLIB,
  type MavenEdge,
  type MavenMetadata,
  type MavenModule,
  PUBLIC_REPOSITORIES,
} from "./maven-metadata.ts";
import { highest, isRejected, isWithin } from "./maven-version.ts";

const MAX_ROUNDS = 60;

interface Ask {
  by: string;
  edge: MavenEdge;
}

interface Step extends Ask {
  /** What the libraries on the way here leave out. */
  without: MavenEdge["excludes"];
}

class Round {
  readonly modules = new Map<string, MavenModule>();
  readonly asks: Ask[] = [];
  readonly #constraints: Ask[] = [];
  readonly #reached = new Set<string>();
  readonly #walked = new Map<string, string[][]>();

  constructor(
    readonly metadata: MavenMetadata,
    readonly chosen: ReadonlyMap<string, string>,
  ) {}

  async walk(roots: MavenEdge[], floor: MavenEdge[]): Promise<Map<string, string>> {
    this.#constraints.push(...floor.map((edge) => ({ by: "akanjs", edge })));
    let level: Step[] = roots.map((edge) => ({ by: "the app", edge, without: [] }));
    while (level.length) {
      //? All read at once, then taken in order: the result must not depend on which answer comes first.
      await Promise.allSettled(level.map((step) => this.#read(step)));
      const next: Step[] = [];
      for (const step of level) next.push(...(await this.#visit(step)));
      level = next;
    }
    for (const ask of this.#constraints) if (this.#reached.has(ask.edge.key)) this.asks.push(ask);
    const versions = [...Map.groupBy(this.asks, ({ edge }) => edge.key)].flatMap(([key, asks]): [string, string][] => {
      const named = (of: "version" | "prefers") => asks.flatMap(({ edge }) => edge[of] ?? []);
      const [needed, preferred] = [named("version"), named("prefers")];
      const candidates = needed.length ? needed : preferred;
      return candidates.length ? [[key, highest(candidates)]] : [];
    });
    return new Map(versions);
  }

  #versionOf({ key, version }: MavenEdge): string | undefined {
    const wanted = [this.chosen.get(key), version].filter((v) => v !== undefined);
    return wanted.length ? highest(wanted) : undefined;
  }

  async #read({ by, edge }: Step): Promise<void> {
    const version = this.#versionOf(edge);
    if (edge.platform && edge.version) await this.metadata.platform(edge.key, edge.version, by);
    else if (version) await this.metadata.module(edge.key, version, by);
  }

  async #visit({ by, edge, without }: Step): Promise<Step[]> {
    const { key } = edge;
    if (edge.platform) {
      const named = edge.version ? await this.metadata.platform(key, edge.version) : null;
      if (!named) throw notFound(this.metadata, `${key}:${edge.version ?? "?"}`, by);
      this.#constraints.push(...named.map((managed) => ({ by: `${key}:${edge.version}`, edge: managed })));
      return [];
    }
    this.#reached.add(key);
    this.asks.push({ by, edge });
    const version = this.#versionOf(edge);
    if (!version) return [];
    const module = await this.metadata.module(key, version);
    if (!module) throw notFound(this.metadata, `${key}:${version}`, by);
    const aar = edge.aar || this.modules.get(key)?.file?.packaging === "aar";
    this.modules.set(key, aar && module.file ? { ...module, file: asAar(module.file) } : module);
    if (!this.#isWider(key, without)) return [];
    const self = `${key}:${module.version}`;
    this.#constraints.push(...module.constraints.map((constraint) => ({ by: self, edge: constraint })));
    return module.edges
      .filter((next) => !leavesOut(without, next.key))
      .map((next) => ({ by: self, edge: next, without: [...without, ...next.excludes] }));
  }

  /** A library reached again counts only when this way there leaves out less than every way before. */
  #isWider(key: string, without: Step["without"]): boolean {
    const names = without.map((e) => e.join(":"));
    const before = this.#walked.get(key) ?? [];
    if (before.some((ways) => ways.every((e) => names.includes(e)))) return false;
    this.#walked.set(key, [...before, names]);
    return true;
  }
}

const leavesOut = (without: Step["without"], key: string) => {
  const [group, artifact] = key.split(":");
  return without.some(([g, a]) => (g === "*" || g === group) && (a === "*" || a === artifact));
};

const asAar = (file: NonNullable<MavenModule["file"]>) =>
  ({ ...file, url: file.url.replace(/\.jar$/, ".aar"), packaging: "aar" }) as const;

function notFound(metadata: MavenMetadata, coordinate: string, by: string): CliError {
  const repositories = metadata.repositoriesFor(coordinate);
  const isOwn = (url: string) => !PUBLIC_REPOSITORIES.some((repository) => repository.url === url);
  //? Many a server says "not found" to whoever has not signed in, so as not to tell that the file is there.
  const closed = repositories.filter((url) => isOwn(url) && !hasLogin(url)).map(loginAdvice);
  const advice = closed.length ? `\nIf it is shown only after a login, ${closed.join(", or ")}.` : "";
  return new CliError(`${coordinate}, which ${by} asks for, is not in ${repositories.join(" or ")}${advice}`);
}

function assertFits(asks: Ask[], chosen: ReadonlyMap<string, string>, roots: MavenEdge[]): void {
  const problems = new Set<string>();
  for (const { by, edge } of asks) {
    const version = chosen.get(edge.key);
    if (!version) {
      problems.add(
        edge.within ? `${by} accepts only ${edge.key} ${edge.within}` : `${by} asks for ${edge.key} without a version`,
      );
      continue;
    }
    if (roots.some((root) => root.key === edge.key && root.version === version)) continue;
    const other = asks.find((ask) => ask.edge.key === edge.key && ask.edge.version === version)?.by ?? "another";
    if (edge.within && !isWithin(version, edge.within))
      problems.add(`${by} accepts only ${edge.key} ${edge.within}, and ${other} asks for ${version}`);
    if (isRejected(version, edge)) problems.add(`${by} rejects ${edge.key} ${version}, and ${other} asks for it`);
  }
  if (problems.size)
    throw new CliError(
      `${[...problems].join("\n")}\nDecide it by naming the library with an exact version in the "maven" list of a plugin.`,
    );
}

export interface ResolvedLibrary extends MavenModule {
  /** The name others ask for: okio's, though the file is okio-jvm's. */
  coordinate: string;
  file: NonNullable<MavenModule["file"]>;
}

export interface Resolution {
  libraries: ResolvedLibrary[];
  /** Who asked for a library, by "group:artifact". */
  askers: (key: string, version: string) => string[];
}

function librariesOf(modules: MavenModule[]): ResolvedLibrary[] {
  return modules
    .flatMap((module) => {
      const { file, key, version } = module;
      if (!file || KOTLIN_STDLIB.test(key)) return [];
      const name = modules.find((other) => other.movedTo === key && other.version === version)?.key ?? key;
      return [{ ...module, file, coordinate: `${name}:${version}` }];
    })
    .sort((a, b) => (a.coordinate < b.coordinate ? -1 : 1));
}

export async function resolveMaven(
  roots: string[],
  metadata: MavenMetadata,
  { floor = [], kotlin }: { floor?: string[]; kotlin: string },
): Promise<Resolution> {
  const edgeOf = (coordinate: string): MavenEdge => {
    const [group, artifact, version] = coordinate.split(":");
    return { key: `${group}:${artifact}`, version, excludes: [] };
  };
  const asked = [...new Set(roots)].sort().map(edgeOf);
  const least = floor.map(edgeOf);
  let chosen: ReadonlyMap<string, string> = new Map();
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const round = new Round(metadata, chosen);
    const next = await round.walk(asked, least);
    const settled = next.size === chosen.size && [...next].every(([key, version]) => chosen.get(key) === version);
    chosen = next;
    if (!settled) continue;
    assertFits(round.asks, chosen, asked);
    const askers = (key: string, version: string) => [
      ...new Set(round.asks.filter((a) => a.edge.key === key && a.edge.version === version).map((a) => a.by)),
    ];
    for (const [key, version] of chosen)
      if (KOTLIN_STDLIB.test(key) && highest([version, kotlin]) !== kotlin)
        throw new CliError(
          `${askers(key, version).join(" and ")} needs Kotlin ${version}, and akanjs builds with ${kotlin}; use an older version of it or a newer akanjs`,
        );
    return { libraries: librariesOf([...round.modules.values()]), askers };
  }
  throw new CliError(
    `the libraries of ${roots.join(", ")} ask for each other's versions in a circle\nName one of them with an exact version in the "maven" list of a plugin.`,
  );
}
