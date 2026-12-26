// What a product of a Swift package links, read from what `swift package dump-package` says of each package.

import { IOS_MIN } from "./ios-min.ts";
import { CliError } from "./log.ts";
import { compareVersions } from "./maven-version.ts";

type Condition = { platformNames?: string[] } | null | undefined;
type Reference = [name: string, ...rest: unknown[]];

interface SwiftDependency {
  byName?: Reference;
  target?: Reference;
  product?: Reference;
}

export interface SwiftTarget {
  name: string;
  type: string;
  path?: string;
  url?: string;
  checksum?: string;
  sources?: string[];
  resources?: { path: string }[];
  /** Of a target in C, C++ or Objective-C, "include" when it names none. */
  publicHeadersPath?: string;
  pluginUsages?: unknown[] | null;
  dependencies?: SwiftDependency[];
  settings?: { tool: string; kind: Record<string, { _0?: string }>; condition?: Condition }[];
}

export interface SwiftManifest {
  name: string;
  platforms?: { platformName: string; version: string }[];
  products: { name: string; targets: string[]; type?: { library?: string[] } }[];
  targets: SwiftTarget[];
  dependencies?: {
    sourceControl?: {
      identity: string;
      nameForTargetDependencyResolutionOnly?: string;
      location?: { remote?: { urlString: string }[] };
    }[];
  }[];
}

export interface SwiftPackage {
  identity: string;
  url: string;
  manifest: SwiftManifest;
}

interface Reached {
  from: SwiftPackage;
  target: SwiftTarget;
}

/** What one product brings into the app. */
export interface LinkedProduct {
  /** Addresses of the packages it is made of, its own first. */
  packages: string[];
  binaries: { url: string; sha256: string }[];
  /** Its targets that are no binaries. */
  sources: Reached[];
  /** What keeps its sources from being built for an app. */
  problems: string[];
  /** System frameworks and libraries the package's targets ask the linker for. */
  frameworks: string[];
  libraries: string[];
}

function targetProblems({ from, target: { name, type, pluginUsages } }: Reached): string[] {
  const of = `${name} of ${from.url}`;
  return [
    ...(type === "macro" || pluginUsages?.length ? [`${of} runs a program of its own while it is built`] : []),
    ...(["regular", "macro"].includes(type) ? [] : [`${of} is of the kind "${type}"`]),
  ];
}

const onIos = (condition: unknown) => {
  const { platformNames = [] } = (condition as Condition) ?? {};
  return !platformNames.length || platformNames.includes("ios");
};

export class SwiftGraph {
  readonly #packages: Map<string, SwiftPackage>;
  /** Products that were reached and are built as a library of their own beside the program. */
  readonly #dynamic = new Set<string>();

  constructor(packages: SwiftPackage[]) {
    this.#packages = new Map(packages.map((one) => [one.identity, one]));
  }

  product(identity: string, name: string): LinkedProduct {
    const found = new Map<string, Reached>();
    this.#dynamic.clear();
    const from = this.#packages.get(identity);
    if (!from) throw new CliError(`the Swift package ${identity} was not resolved`);
    this.#visitProduct(from, name, found);
    const reached = [...found.values()];
    const linker = reached.flatMap(({ target }) =>
      (target.settings ?? []).filter(({ tool, condition }) => tool === "linker" && onIos(condition)),
    );
    const packages = [...new Set(reached.map((one) => one.from))];
    for (const { url, manifest } of packages) {
      const { version } = manifest.platforms?.find(({ platformName }) => platformName === "ios") ?? { version: "0" };
      if (compareVersions(version, IOS_MIN) > 0)
        throw new CliError(`${url} needs iOS ${version}, and an app runs from iOS ${IOS_MIN} on`);
    }
    const sources = reached.filter(({ target }) => target.type !== "binary");
    const named = (kind: string) => [...new Set(linker.flatMap((setting) => setting.kind[kind]?._0 ?? []))].sort();
    return {
      packages: packages.map(({ url }) => url),
      binaries: reached.flatMap(({ target }) => this.#binary(target)),
      sources,
      problems: [...this.#dynamic, ...sources.flatMap(targetProblems)],
      frameworks: named("linkedFramework"),
      libraries: named("linkedLibrary"),
    };
  }

  #binary({ type, name, url, checksum }: SwiftTarget): LinkedProduct["binaries"] {
    if (type !== "binary") return [];
    if (!url || !checksum)
      throw new CliError(
        `${name} keeps its binary in the package's repository, and only a downloaded one can be locked`,
      );
    return [{ url, sha256: checksum }];
  }

  #visitProduct(from: SwiftPackage, name: string, found: Map<string, Reached>) {
    const product = from.manifest.products.find((one) => one.name === name);
    if (!product) {
      const all = from.manifest.products.map((one) => one.name).join(", ");
      throw new CliError(`${from.url} has no product ${name}; it has ${all}`);
    }
    if (product.type?.library?.includes("dynamic"))
      this.#dynamic.add(`${name} of ${from.url} is a dynamic library, and what is built from source is linked in`);
    for (const target of product.targets) this.#visitTarget(from, target, found);
  }

  #visitTarget(from: SwiftPackage, name: string, found: Map<string, Reached>) {
    const key = `${from.identity} ${name}`;
    if (found.has(key)) return;
    const target = from.manifest.targets.find((one) => one.name === name);
    if (!target) throw new CliError(`${from.url} has no target ${name}`);
    found.set(key, { from, target });
    for (const { byName, target: own, product } of target.dependencies ?? []) {
      if (own && onIos(own[1])) this.#visitTarget(from, own[0], found);
      if (product && onIos(product[3]))
        this.#visitProduct(this.#dependency(from, String(product[1])), product[0], found);
      if (byName && onIos(byName[1])) this.#visitName(from, byName[0], found);
    }
  }

  #visitName(from: SwiftPackage, name: string, found: Map<string, Reached>) {
    if (from.manifest.targets.some((one) => one.name === name)) return this.#visitTarget(from, name, found);
    const owner = this.#dependenciesOf(from).find(({ manifest }) => manifest.products.some((one) => one.name === name));
    if (!owner) throw new CliError(`${from.url} asks for ${name}, which none of its packages has`);
    this.#visitProduct(owner, name, found);
  }

  #dependenciesOf(from: SwiftPackage): SwiftPackage[] {
    return (from.manifest.dependencies ?? []).flatMap(({ sourceControl = [] }) =>
      sourceControl.flatMap(({ identity }) => this.#packages.get(identity) ?? []),
    );
  }

  /** A target names a package by its identity, by the name it was given in the list, or by the package's own. */
  #dependency(from: SwiftPackage, name: string): SwiftPackage {
    const listed = (from.manifest.dependencies ?? []).flatMap(({ sourceControl = [] }) => sourceControl);
    const identity =
      listed.find((one) => one.identity === name.toLowerCase() || one.nameForTargetDependencyResolutionOnly === name)
        ?.identity ?? this.#dependenciesOf(from).find(({ manifest }) => manifest.name === name)?.identity;
    const found = identity === undefined ? undefined : this.#packages.get(identity);
    if (!found) throw new CliError(`${from.url} asks for the package ${name}, which was not resolved`);
    return found;
  }
}
