// What a product of a Swift package links, read from what `swift package dump-package` says of each package.

import { CliError } from "./log.ts";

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
  dependencies?: SwiftDependency[];
  settings?: { tool: string; kind: Record<string, { _0?: string }>; condition?: Condition }[];
}

export interface SwiftManifest {
  name: string;
  products: { name: string; targets: string[] }[];
  targets: SwiftTarget[];
  dependencies?: { sourceControl?: { identity: string; nameForTargetDependencyResolutionOnly?: string }[] }[];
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
  /** System frameworks and libraries the package's targets ask the linker for. */
  frameworks: string[];
  libraries: string[];
}

const onIos = (condition: unknown) => {
  const { platformNames = [] } = (condition as Condition) ?? {};
  return !platformNames.length || platformNames.includes("ios");
};

export class SwiftGraph {
  readonly #packages: Map<string, SwiftPackage>;

  constructor(packages: SwiftPackage[]) {
    this.#packages = new Map(packages.map((one) => [one.identity, one]));
  }

  product(identity: string, name: string): LinkedProduct {
    const found = new Map<string, Reached>();
    const from = this.#packages.get(identity);
    if (!from) throw new CliError(`the Swift package ${identity} was not resolved`);
    this.#visitProduct(from, name, found);
    const reached = [...found.values()];
    const linker = reached.flatMap(({ target }) =>
      (target.settings ?? []).filter(({ tool, condition }) => tool === "linker" && onIos(condition)),
    );
    const named = (kind: string) => [...new Set(linker.flatMap((setting) => setting.kind[kind]?._0 ?? []))].sort();
    return {
      packages: [...new Set(reached.map((one) => one.from.url))],
      binaries: reached.flatMap(({ target }) => this.#binary(target)),
      sources: reached.filter(({ target }) => target.type !== "binary"),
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
