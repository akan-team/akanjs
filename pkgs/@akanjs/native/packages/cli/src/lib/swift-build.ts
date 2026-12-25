// Swift packages that come as source: Xcode builds them once for a lock, an Xcode and a kind of device, from the kept
// files alone, and the app's own build links what came out.

import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { atMost } from "./at-most.ts";
import { exec, execOrThrow } from "./exec.ts";
import { makeRepository, type PinnedCommit, pinnedCommit, unpackTree } from "./git-tree.ts";
import { IOS_MIN } from "./ios-min.ts";
import { binaryFile } from "./lock-ios.ts";
import { CliError, log } from "./log.ts";
import { pinnedFile } from "./pinned-files.ts";
import { SwiftGraph, type SwiftPackage } from "./swift-graph.ts";
import { packageAddress, type SwiftPackageNeed } from "./swift-needs.ts";
import {
  artifactPlace,
  codeFiles,
  folderOf,
  identityOf,
  manifestsOf,
  oneVersionEach,
  toolEnv,
  WRAPPER,
  writeWrapper,
} from "./swift-packages.ts";

export interface SourceNeeds {
  /** What the plugins ask for that has code of its own. */
  needs: SwiftPackageNeed[];
  /** Every package Xcode reads for it. */
  commits: PinnedCommit[];
}

export interface BuiltPackages {
  /** Names a plugin can import. */
  names: string[];
  /** swiftc: where `import` finds them. */
  search: string[];
  /** swiftc: what goes into the app's program. */
  link: string[];
  /** Resource bundles, which their code looks for beside the program. */
  bundles: string[];
}

/** Raised when what the folder of a build holds changes. */
const FORMAT = 1;
const CONTENTS = "contents.json";

const sha256 = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? [] : relative(dir, join(entry.parentPath, entry.name))))
    .filter((name) => name !== CONTENTS)
    .sort();

const hashesOf = (dir: string) =>
  Object.fromEntries(filesIn(dir).map((name) => [name, sha256(new Uint8Array(readFileSync(join(dir, name))))]));

/** Whether a kept build is whole: one that was changed or cut short is made again from the kept files. */
function isWhole(dir: string): boolean {
  const contents = join(dir, CONTENTS);
  return existsSync(contents) && readFileSync(contents, "utf8") === JSON.stringify(hashesOf(dir));
}

export async function buildSwiftPackages(
  { needs: asked, commits }: SourceNeeds,
  device: boolean,
  cache: string,
  fetcher: typeof fetch = fetch,
): Promise<BuiltPackages> {
  const needs = oneVersionEach(asked);
  if (!needs.length) return { names: [], search: [], link: [], bundles: [] };
  const inTurn = atMost(4);
  const trees = await Promise.all(
    commits.map((commit) => inTurn(async () => ({ commit, path: await pinnedCommit(commit, cache) }))),
  );
  const xcode = (await execOrThrow(["xcodebuild", "-version"], { echo: false })).stdout;
  const platform = device ? "iphoneos" : "iphonesimulator";
  const wanted = needs
    .map(({ url, version, products }) => `${packageAddress(url)} ${version} ${products.join()}`)
    .sort();
  const files = commits.map((commit) => `${commit.url} ${commit.sha256}`).sort();
  const key = sha256(JSON.stringify([FORMAT, xcode, platform, IOS_MIN, wanted, files]));
  const dir = join(cache, "built", key);
  if (!isWhole(dir)) {
    log.step(`xcodebuild: ${needs.map(({ url }) => identityOf(url)).join(", ")}, once for this lock and this Xcode`);
    for (const folder of ["built", "partial"]) mkdirSync(join(cache, folder), { recursive: true });
    const work = mkdtempSync(join(cache, "partial", "xcode-"));
    try {
      const packages = await layOut(trees, needs, work, cache, fetcher);
      await runXcode(work, platform, needs);
      const out = join(work, "out");
      collect(work, out, platform, packages, needs);
      writeFileSync(join(out, CONTENTS), JSON.stringify(hashesOf(out)));
      //? Another build may have put the same one there in the meantime and be reading it.
      if (!isWhole(dir)) {
        rmSync(dir, { recursive: true, force: true });
        renameSync(out, dir);
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  return builtIn(dir);
}

interface LaidOut extends SwiftPackage {
  path: string;
}

/** A package may name another one by its product alone, which is then the end of the address as it is spelled. */
function nameOf(url: string): string {
  const name = packageAddress(url).split("/").at(-1) ?? "";
  if (/^\.{0,2}$/.test(name)) throw new CliError(`${url} does not end with the name of a repository`);
  return name;
}

/** Puts every package where its address leads to on this computer: a repository with the one locked version. */
async function layOut(
  trees: { commit: PinnedCommit; path: string }[],
  needs: SwiftPackageNeed[],
  work: string,
  cache: string,
  fetcher: typeof fetch,
): Promise<LaidOut[]> {
  const checkouts = await Promise.all(
    trees.map(async ({ commit: { url, version }, path: tree }) => {
      const [git, path] = [join(work, "git", nameOf(url)), join(work, "read", nameOf(url))];
      mkdirSync(path, { recursive: true });
      await makeRepository(git, version, unpackTree(new Uint8Array(readFileSync(tree)), `${url} ${version}`));
      await execOrThrow(["git", `--git-dir=${git}`, `--work-tree=${path}`, "checkout", "--quiet", "-f", "main"], {
        echo: false,
      });
      return { identity: identityOf(url), url, path };
    }),
  );
  const pathOf = new Map(checkouts.map(({ identity, path }) => [identity, path]));
  const packages = (await manifestsOf(checkouts)).map((one) => ({ ...one, path: pathOf.get(one.identity) ?? "" }));
  const listed = packages.flatMap(({ manifest }) => manifest.dependencies ?? []);
  const named = listed.flatMap(({ sourceControl = [] }) =>
    sourceControl.flatMap(({ identity, location }) =>
      (location?.remote ?? []).map(({ urlString }): [string, string] => [urlString, identity]),
    ),
  );
  const mirrors = [...new Map([...needs.map(({ url }): [string, string] => [url, identityOf(url)]), ...named])]
    .filter(([, identity]) => pathOf.has(identity))
    .map(([original, identity]) => {
      const place = join(work, "git", nameOf(original));
      if (!existsSync(place)) symlinkSync(basename(pathOf.get(identity) ?? ""), place);
      return { original, mirror: pathToFileURL(place).href };
    });
  const settings = join(work, "app", ".swiftpm", "configuration");
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, "mirrors.json"), JSON.stringify({ object: mirrors, version: 1 }));
  writeWrapper(join(work, "app"), needs);
  await keepBinaries(packages, work, cache, fetcher);
  return packages;
}

/** Xcode takes every binary a package names, also one that the app has no use for, and finds it in its cache. */
async function keepBinaries(packages: SwiftPackage[], work: string, cache: string, fetcher: typeof fetch) {
  const binaries = packages.flatMap(({ manifest }) =>
    manifest.targets.flatMap(({ type, url, checksum }) =>
      type === "binary" && url && checksum ? { url, checksum } : [],
    ),
  );
  for (const { url, checksum } of binaries) {
    const place = join(work, "cache", ...artifactPlace(url));
    mkdirSync(dirname(place), { recursive: true });
    cpSync(await pinnedFile({ ...binaryFile(url), sha256: checksum }, cache, fetcher), place);
  }
}

/** "error: … :" at the end of a line means that the reasons follow, indented. */
const isReason = (said: string[], i: number): boolean =>
  /^\s+\S/.test(said[i] ?? "") && (/\berror: .*:\s*$/.test(said[i - 1] ?? "") || isReason(said, i - 1));

async function runXcode(work: string, platform: string, needs: SwiftPackageNeed[]): Promise<void> {
  const destination = `generic/platform=${platform === "iphoneos" ? "iOS" : "iOS Simulator"}`;
  const command = [
    ...["xcodebuild", "build", "-quiet", "-scheme", WRAPPER, "-configuration", "Release"],
    ...["-destination", destination, "-derivedDataPath", join(work, "derived")],
    ...["-clonedSourcePackagesDirPath", join(work, "packages"), "-packageCachePath", join(work, "cache")],
    ...["-scmProvider", "system", "ARCHS=arm64", "ONLY_ACTIVE_ARCH=NO", "CODE_SIGNING_ALLOWED=NO"],
    ...["COMPILER_INDEX_STORE_ENABLE=NO", "DEBUG_INFORMATION_FORMAT=dwarf"],
    //? Without a place of its own, a failed build leaves this file in the system's temporary folder.
    ...["-resultBundlePath", join(work, "result.xcresult")],
  ];
  //? Git refuses every address that is not a file, so what the lock does not name cannot be fetched behind its back.
  const env = { ...toolEnv(), GIT_ALLOW_PROTOCOL: "file", GIT_TERMINAL_PROMPT: "0" };
  const { code, stdout, stderr } = await exec(command, { cwd: join(work, "app"), echo: false, env });
  if (code === 0) return;
  const said = `${stdout}\n${stderr}`.replaceAll(`${work}/`, "").split("\n");
  const errors = [...new Set(said.filter((line, i) => /\berror: /.test(line) || isReason(said, i)))].slice(0, 10);
  const names = needs.map(({ url, version }) => `${packageAddress(url)} ${version}`).join(", ");
  throw new CliError(
    `Xcode could not build ${names}:\n${(errors.length ? errors : said.slice(-10)).map((line) => `  ${line}`).join("\n")}`,
  );
}

/** Keeps what a compiler and a linker need: objects, Swift modules, module maps with their headers, and resources. */
function collect(work: string, out: string, platform: string, packages: LaidOut[], needs: SwiftPackageNeed[]): void {
  const products = join(work, "derived", "Build", "Products", `Release-${platform}`);
  for (const folder of ["objects", "modules", "maps", "headers", "bundles"])
    mkdirSync(join(out, folder), { recursive: true });
  for (const name of readdirSync(products).sort()) {
    if (name.startsWith(`${WRAPPER}.`)) continue;
    const folder = { ".o": "objects", ".swiftmodule": "modules", ".bundle": "bundles" }[/\.\w+$/.exec(name)?.[0] ?? ""];
    if (folder) cpSync(join(products, name), join(out, folder, name), { recursive: true });
  }
  const headers = headerFolders(packages, needs);
  //? The folder of public headers often holds nothing but links to where they are.
  for (const [name, from] of headers) cpSync(from, join(out, "headers", name), { recursive: true, dereference: true });
  const maps = join(work, "derived", "Build", "Intermediates.noindex", `GeneratedModuleMaps-${platform}`);
  for (const name of existsSync(maps) ? readdirSync(maps).sort() : []) {
    if (name.startsWith(`${WRAPPER}.`) || name.startsWith(`${WRAPPER}-`)) continue;
    const text = moved(readFileSync(join(maps, name), "utf8"), join(work, "read"), headers);
    if (text !== null) writeFileSync(join(out, "maps", name), text);
  }
}

/** By the name of the target: the headers other code may read of what is in C, C++ or Objective-C. */
function headerFolders(packages: LaidOut[], needs: SwiftPackageNeed[]): Map<string, string> {
  const graph = new SwiftGraph(packages);
  const pathOf = new Map(packages.map(({ identity, path }) => [identity, path]));
  const reached = needs.flatMap(({ url, products }) =>
    products.flatMap((name) => graph.product(identityOf(url), name).sources),
  );
  return new Map(
    reached.flatMap(({ from, target }): [string, string][] => {
      const root = pathOf.get(from.identity) ?? "";
      const folder = join(folderOf(root, target), target.publicHeadersPath ?? "include");
      const isSwift = codeFiles(root, target).some((file) => file.endsWith(".swift"));
      return !isSwift && existsSync(folder) ? [[target.name, folder]] : [];
    }),
  );
}

/** Xcode's module map names checked-out headers by their whole path, the kept one those beside it; null: none is kept. */
function moved(text: string, read: string, headers: Map<string, string>): string | null {
  let isKept = true;
  //? Xcode names a checkout as the address it met first spells it, which need not be the one in the lock.
  const alike = (place: string) => place.replace(/^[^/]+/, (name) => name.toLowerCase());
  const kept = text.replace(/"\/[^"]*\/packages\/checkouts\/([^"]+)"/g, (whole, place: string) => {
    const [found] = [...headers]
      .map(([name, from]) => ({ name, folder: relative(read, from) }))
      .filter(({ folder }) => `${alike(place)}/`.startsWith(`${alike(folder)}/`))
      .sort((a, b) => b.folder.length - a.folder.length);
    isKept &&= !!found;
    return found ? `"../headers/${found.name}${place.slice(found.folder.length)}"` : whole;
  });
  return isKept ? kept : null;
}

function builtIn(dir: string): BuiltPackages {
  const inside = (folder: string) => readdirSync(join(dir, folder)).sort();
  const maps = inside("maps").filter((name) => name.endsWith(".modulemap"));
  const forClang = [
    ...maps.map((name) => `-fmodule-map-file=${join(dir, "maps", name)}`),
    ...inside("headers").map((name) => `-I${join(dir, "headers", name)}`),
  ];
  return {
    names: [...new Set([...inside("modules"), ...maps].map((name) => name.replace(/\.\w+$/, "")))],
    search: ["-I", join(dir, "modules"), ...forClang.flatMap((flag) => ["-Xcc", flag])],
    link: inside("objects").map((name) => join(dir, "objects", name)),
    bundles: inside("bundles").map((name) => join(dir, "bundles", name)),
  };
}
