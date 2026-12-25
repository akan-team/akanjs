// Swift packages at `akan lock-native`: Xcode's own package manager finds what each one needs in turn, and reads the
// packages' manifests in its sandbox. A build does not come here; it reads the lock.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atMost } from "./at-most.ts";
import { exec, execOrThrow } from "./exec.ts";
import { keepTree, packTree, type PinnedCommit, readCommit } from "./git-tree.ts";
import type { LockedPackage } from "./ios-lock.ts";
import { IOS_MIN } from "./ios-min.ts";
import { licenseIn } from "./license-file.ts";
import { CliError, log } from "./log.ts";
import {
  type LinkedProduct,
  SwiftGraph,
  type SwiftManifest,
  type SwiftPackage,
  type SwiftTarget,
} from "./swift-graph.ts";
import { packageAddress, productKey, type SwiftPackageNeed } from "./swift-needs.ts";

export interface ResolvedProduct extends Pick<LinkedProduct, "packages" | "binaries" | "frameworks" | "libraries"> {
  /** Addresses of every package Xcode reads to build it; none when binaries are all it is. */
  sources: string[];
}

export interface ResolvedPackages {
  /** By the address of the Git repository. */
  packages: Record<string, LockedPackage>;
  /** By productKey. */
  products: Map<string, ResolvedProduct>;
  /** Where the package manager keeps a binary it downloaded. */
  downloaded: (url: string) => string;
}

export const identityOf = (url: string) => packageAddress(url).split("/").at(-1)?.toLowerCase() ?? "";

export const WRAPPER = "AkanOutside";

export const hasSwift = async () =>
  process.platform === "darwin" && (await exec(["xcrun", "--find", "swift"], { echo: false })).code === 0;

const TOOL_NAMES = /^(PATH|HOME|USER|LOGNAME|TMPDIR|LANG|LC_\w+|DEVELOPER_DIR|TOOLCHAINS)$/;
const NETWORK_NAMES = /^(GIT_\w+|SSH_\w+|XDG_CONFIG_HOME|(https?|all|no)_proxy)$/i;

/** For a command that runs other companies' `Package.swift`, which can read its environment: only what the tools need. */
export const toolEnv = (withNetwork = false) =>
  Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => !TOOL_NAMES.test(name) && !(withNetwork && NETWORK_NAMES.test(name)))
      .map((name) => [name, undefined]),
  );

/** One package asked for in two versions would give the app one of them and break the plugin that wanted the other. */
export function oneVersionEach(needs: SwiftPackageNeed[]): SwiftPackageNeed[] {
  return [...Map.groupBy(needs, ({ url }) => packageAddress(url))].map(([address, asked]) => {
    const versions = [...new Set(asked.map(({ version }) => version))].sort();
    if (versions.length > 1)
      throw new CliError(`${address} is asked for as ${versions.join(" and ")}, and an app can have one version of it`);
    return {
      url: asked[0]?.url ?? address,
      version: versions[0] ?? "",
      products: [...new Set(asked.flatMap(({ products }) => products))].sort(),
    };
  });
}

/** The package whose one target needs what the plugins need. */
export function writeWrapper(dir: string, needs: SwiftPackageNeed[]): void {
  mkdirSync(join(dir, "Sources", WRAPPER), { recursive: true });
  writeFileSync(join(dir, "Sources", WRAPPER, `${WRAPPER}.swift`), "");
  writeFileSync(join(dir, "Package.swift"), wrapperManifest(needs));
}

function wrapperManifest(needs: SwiftPackageNeed[]): string {
  const packages = needs.map(({ url, version }) => `    .package(url: "${url}", exact: "${version}"),`);
  const products = needs.flatMap(({ url, products }) =>
    products.map((name) => `      .product(name: "${name}", package: "${identityOf(url)}"),`),
  );
  return `// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "${WRAPPER}",
  platforms: [.iOS("${IOS_MIN}")],
  products: [.library(name: "${WRAPPER}", type: .static, targets: ["${WRAPPER}"])],
  dependencies: [
${packages.join("\n")}
  ],
  targets: [
    .target(name: "${WRAPPER}", dependencies: [
${products.join("\n")}
    ])
  ]
)
`;
}

interface Checkout {
  identity: string;
  url: string;
  path: string;
  dependencies: Checkout[];
}

const flatten = (one: Checkout): Checkout[] => [one, ...one.dependencies.flatMap(flatten)];

const IMPORT = /^[ \t]*(?:@_exported[ \t]+)?(?:import|#[ \t]*(?:import|include)|@import)\b.*$/gm;

/** Where a target keeps its files, by the package manager's own rules. */
export function folderOf(packageDir: string, { name, path }: SwiftTarget): string {
  const usual = ["Sources", "Source", "src", "srcs"].map((folder) => join(packageDir, folder, name));
  return path ? join(packageDir, path) : (usual.find((folder) => existsSync(folder)) ?? packageDir);
}

export function codeFiles(packageDir: string, target: SwiftTarget): string[] {
  const dir = folderOf(packageDir, target);
  const places = target.sources?.length ? target.sources.map((source) => join(dir, source)) : [dir];
  return places
    .flatMap((place) =>
      /\.\w+$/.test(place)
        ? [place]
        : readdirSync(place, { recursive: true, withFileTypes: true }).flatMap((entry) =>
            entry.isFile() ? join(entry.parentPath, entry.name) : [],
          ),
    )
    .filter((file) => /\.(swift|m|mm|c|cc|cpp|cxx|S)$/.test(file));
}

/** A package of binaries still needs a target with a file, which then holds nothing or imports alone. */
export function hasOwnCode(packageDir: string, target: SwiftTarget): boolean {
  if (target.resources?.length) return true;
  return codeFiles(packageDir, target)
    .map((file) => readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""))
    .some((code) => code.replace(IMPORT, "").trim() !== "");
}

export async function resolveSwiftPackages(
  asked: SwiftPackageNeed[],
  locked: Record<string, LockedPackage>,
  cache: string,
): Promise<ResolvedPackages> {
  const needs = oneVersionEach(asked);
  const home = join(cache, "swiftpm");
  mkdirSync(home, { recursive: true });
  const dir = mkdtempSync(join(home, "resolve-"));
  try {
    const { pins, checkouts } = await checkOut(needs, locked, dir, home);
    const graph = new SwiftGraph(await manifestsOf(checkouts));
    const found = new Map(checkouts.map((one) => [one.identity, one]));
    const products = needs.flatMap((need) =>
      need.products.map((name): [string, ResolvedProduct] => {
        const linked = graph.product(identityOf(need.url), name);
        return [productKey(need, name), withSources(linked, found, need, name)];
      }),
    );
    const reached = new Set(products.flatMap(([, { packages, sources }]) => [...packages, ...sources]));
    const built = new Set(products.flatMap(([, { sources }]) => sources));
    const packages: Record<string, LockedPackage> = {};
    for (const { identity, location, state } of pins.sort((a, b) => (a.location < b.location ? -1 : 1))) {
      if (!reached.has(location)) continue;
      const { version, revision } = state;
      if (!version) throw new CliError(`${location} is asked for by a branch or a commit, and needs a version`);
      const checkout = found.get(identity)?.path ?? "";
      const license = licenseIn(checkout, location, revision);
      packages[location] = {
        version,
        revision,
        ...(built.has(location)
          ? { sha256: await keepSource(checkout, { url: location, version, revision }, cache) }
          : {}),
        ...(license ? { licenses: [license] } : {}),
      };
    }
    return {
      packages,
      products: new Map(products),
      downloaded: (url) => join(home, "cache", ...artifactPlace(url)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Where Xcode's package manager keeps a binary, below the folder of its cache. */
export const artifactPlace = (url: string) => ["artifacts", url.replace(/[^A-Za-z0-9]/g, "_")];

/** What has code of its own is built by Xcode, which then needs every package below it, those it only reads too. */
function withSources(
  { packages, binaries, sources, frameworks, libraries, problems }: LinkedProduct,
  found: Map<string, Checkout>,
  need: SwiftPackageNeed,
  name: string,
): ResolvedProduct {
  const dirOf = (identity: string) => found.get(identity)?.path ?? "";
  const own = sources.filter(({ from, target }) => hasOwnCode(dirOf(from.identity), target));
  if (!own.length) return { packages, binaries, sources: [], frameworks, libraries };
  if (problems.length)
    throw new CliError(`${productKey(need, name)} cannot be built for an app: ${problems.join("; ")}`);
  const isCpp = own.some(({ from, target }) =>
    codeFiles(dirOf(from.identity), target).some((file) => /\.(mm|cc|cpp|cxx)$/.test(file)),
  );
  const root = found.get(identityOf(need.url));
  return {
    packages,
    binaries,
    sources: [...new Set(root ? flatten(root).map(({ url }) => url) : [])].sort(),
    frameworks,
    libraries: isCpp ? [...new Set([...libraries, "c++"])].sort() : libraries,
  };
}

async function keepSource(checkout: string, commit: Omit<PinnedCommit, "sha256">, cache: string): Promise<string> {
  const label = `${commit.url} ${commit.version}`;
  const { files, submodules } = await readCommit(join(checkout, ".git"), commit.revision, label);
  if (submodules.length)
    throw new CliError(`${label} keeps ${submodules.join(", ")} in another repository, which the lock cannot name`);
  const packed = packTree(files);
  const sha256 = createHash("sha256").update(packed).digest("hex");
  await keepTree({ ...commit, sha256 }, packed, cache);
  return sha256;
}

interface Pin {
  identity: string;
  location: string;
  state: { version?: string; revision: string };
}

async function checkOut(needs: SwiftPackageNeed[], locked: Record<string, LockedPackage>, dir: string, home: string) {
  writeWrapper(dir, needs);
  //? What a package needs in turn is a range, and the pins keep a second run from quietly taking newer versions.
  const before = Object.entries(locked).map(([location, { version, revision }]) => ({
    identity: identityOf(location),
    kind: "remoteSourceControl",
    location,
    state: { revision, version },
  }));
  const pinFile = join(dir, "Package.resolved");
  if (before.length) writeFileSync(pinFile, JSON.stringify({ pins: before, version: 2 }, null, 2));
  const swift = async (...args: string[]) => {
    const places = ["--package-path", dir, "--scratch-path", join(dir, ".build"), "--cache-path", join(home, "cache")];
    const command = ["xcrun", "swift", "package", ...places, "--security-path", join(home, "security"), ...args];
    return (await execOrThrow(command, { echo: false, explain: resolveFailure, env: toolEnv(true) })).stdout;
  };
  const wanted = needs.map(({ url, version }) => `${packageAddress(url)} ${version}`).join(", ");
  log.info(`Xcode's package manager reads ${wanted}; a new package comes with its whole repository`);
  await swift("resolve");
  const { pins } = JSON.parse(readFileSync(pinFile, "utf8")) as { pins: Pin[] };
  const tree = JSON.parse(await swift("show-dependencies", "--format", "json")) as Checkout;
  const checkouts = [...new Map(tree.dependencies.flatMap(flatten).map((one) => [one.identity, one])).values()];
  return { pins, checkouts };
}

export async function manifestsOf(checkouts: Pick<Checkout, "identity" | "url" | "path">[]): Promise<SwiftPackage[]> {
  const inTurn = atMost(4);
  return await Promise.all(
    checkouts.map(({ identity, url, path }) =>
      inTurn(async () => {
        const command = ["xcrun", "swift", "package", "--package-path", path, "dump-package"];
        const { stdout } = await execOrThrow(command, { echo: false, env: toolEnv() });
        return { identity, url, manifest: JSON.parse(stdout) as SwiftManifest };
      }),
    ),
  );
}

function resolveFailure(output: string): string | null {
  const said = output.split("\n").flatMap((line) => /^error: (.+)/.exec(line)?.[1] ?? []);
  return said.length ? `the Swift packages could not be resolved: ${said.join("; ")}` : null;
}
