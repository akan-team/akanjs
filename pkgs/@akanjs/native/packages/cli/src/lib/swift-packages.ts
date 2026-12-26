// Swift packages at `akan lock-native`: Xcode's own package manager finds what each one needs in turn, and reads the
// packages' manifests in its sandbox. A build does not come here; it reads the lock.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atMost } from "./at-most.ts";
import { exec, execOrThrow } from "./exec.ts";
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

export interface ResolvedPackages {
  /** By the address of the Git repository. */
  packages: Record<string, LockedPackage>;
  /** By productKey; its sources are only the targets with code of their own. */
  products: Map<string, LinkedProduct>;
  /** Where the package manager keeps a binary it downloaded. */
  downloaded: (url: string) => string;
}

const identityOf = (url: string) => packageAddress(url).split("/").at(-1)?.toLowerCase() ?? "";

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
function oneVersionEach(needs: SwiftPackageNeed[]): SwiftPackageNeed[] {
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

function wrapperManifest(needs: SwiftPackageNeed[]): string {
  const packages = needs.map(({ url, version }) => `    .package(url: "${url}", exact: "${version}"),`);
  const products = needs.flatMap(({ url, products }) =>
    products.map((name) => `      .product(name: "${name}", package: "${identityOf(url)}"),`),
  );
  return `// swift-tools-version: 5.9
import PackageDescription

let package = Package(
  name: "AkanOutside",
  platforms: [.iOS("${IOS_MIN}")],
  products: [.library(name: "AkanOutside", type: .static, targets: ["AkanOutside"])],
  dependencies: [
${packages.join("\n")}
  ],
  targets: [
    .target(name: "AkanOutside", dependencies: [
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

/** A package of binaries still needs a target with a file, which then holds nothing or imports alone. */
export function hasOwnCode(packageDir: string, { name, path, sources, resources }: SwiftTarget): boolean {
  if (resources?.length) return true;
  const usual = ["Sources", "Source", "src", "srcs"].map((folder) => join(packageDir, folder, name));
  const dir = path ? join(packageDir, path) : (usual.find((folder) => existsSync(folder)) ?? packageDir);
  const files = (sources?.length ? sources.map((source) => join(dir, source)) : [dir]).flatMap((place) =>
    /\.\w+$/.test(place)
      ? [place]
      : readdirSync(place, { recursive: true, withFileTypes: true }).flatMap((entry) =>
          entry.isFile() ? join(entry.parentPath, entry.name) : [],
        ),
  );
  return files
    .filter((file) => /\.(swift|m|mm|c|cc|cpp|cxx|S)$/.test(file))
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
    const pathOf = new Map(checkouts.map(({ identity, path }) => [identity, path]));
    const products = needs.flatMap((need) =>
      need.products.map((name): [string, LinkedProduct] => {
        const linked = graph.product(identityOf(need.url), name);
        const sources = linked.sources.filter(({ from, target }) =>
          hasOwnCode(pathOf.get(from.identity) ?? "", target),
        );
        return [productKey(need, name), { ...linked, sources }];
      }),
    );
    const reached = new Set(products.flatMap(([, { packages }]) => packages));
    const packages = pins
      .filter(({ location }) => reached.has(location))
      .sort((a, b) => (a.location < b.location ? -1 : 1))
      .map(({ identity, location, state: { version, revision } }): [string, LockedPackage] => {
        if (!version) throw new CliError(`${location} is asked for by a branch or a commit, and needs a version`);
        const license = licenseIn(pathOf.get(identity) ?? "", location, revision);
        return [location, { version, revision, ...(license ? { licenses: [license] } : {}) }];
      });
    return {
      packages: Object.fromEntries(packages),
      products: new Map(products),
      downloaded: (url) => join(home, "cache", "artifacts", url.replace(/[^A-Za-z0-9]/g, "_")),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface Pin {
  identity: string;
  location: string;
  state: { version?: string; revision: string };
}

async function checkOut(needs: SwiftPackageNeed[], locked: Record<string, LockedPackage>, dir: string, home: string) {
  mkdirSync(join(dir, "Sources", "AkanOutside"), { recursive: true });
  writeFileSync(join(dir, "Sources", "AkanOutside", "AkanOutside.swift"), "");
  writeFileSync(join(dir, "Package.swift"), wrapperManifest(needs));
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

async function manifestsOf(checkouts: Checkout[]): Promise<SwiftPackage[]> {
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
