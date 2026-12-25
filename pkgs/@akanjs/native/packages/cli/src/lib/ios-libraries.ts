// The outside libraries of an iOS app: what the lock names is checked by its SHA-256, the part for the iPhone or the
// simulator is unpacked, and the compiler, the app's folder and its signature get what they need of it.

import { chmodSync, cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { atMost } from "./at-most.ts";
import { execOrThrow } from "./exec.ts";
import { type LockedBinary, type LockedPackage, unlockedForIos } from "./ios-lock.ts";
import { binaryFile } from "./lock-ios.ts";
import { CliError, dim, log } from "./log.ts";
import { iosCache, type LicenseNotices } from "./maven.ts";
import { loadNativeLock, lockRefusal } from "./native-lock.ts";
import { pinnedFile, syncUnpacked } from "./pinned-files.ts";
import type { PlistValue } from "./plist.ts";
import type { ResolvedPlugin } from "./project.ts";
import { buildSwiftPackages, type SourceNeeds } from "./swift-build.ts";
import { packagesOf, productKey, xcframeworksOf } from "./swift-needs.ts";
import { filesOf, readPlist, xcframeworksIn } from "./xcframework.ts";

/** What `plugins` bring into an iOS app, as the lock names it. */
export interface LockedForIos {
  packages: ({ url: string } & LockedPackage)[];
  binaries: ({ url: string } & LockedBinary)[];
  /** Those of the binaries a plugin names itself, without a package. */
  direct: string[];
  /** Of the system, which a package's targets ask the linker for. */
  frameworks: string[];
  libraries: string[];
  source: SourceNeeds;
}

export function lockedForIos(appDir: string, plugins: ResolvedPlugin[]): LockedForIos {
  const [packages, xcframeworks] = [packagesOf(plugins), xcframeworksOf(plugins)];
  if (!packages.length && !xcframeworks.length)
    return {
      packages: [],
      binaries: [],
      direct: [],
      frameworks: [],
      libraries: [],
      source: { needs: [], commits: [] },
    };
  const lock = loadNativeLock(appDir)?.ios;
  const missing = unlockedForIos(plugins, lock);
  if (!lock || missing.length)
    throw lockRefusal(appDir, `the plugins bring iOS libraries that are not locked: ${missing.join(", ")}`);
  const products = packages.flatMap((need) =>
    need.products.flatMap((name) => lock.products[productKey(need, name)] ?? []),
  );
  const direct = xcframeworks.map(({ url }) => url);
  const each = <Entry>(record: Record<string, Entry>, urls: string[]) =>
    [...new Set(urls)].sort().flatMap((url) => {
      const entry = record[url];
      return entry ? [{ url, ...entry }] : [];
    });
  const needs = packages.flatMap((need) => {
    const built = need.products.filter((name) => lock.products[productKey(need, name)]?.sources?.length);
    return built.length ? [{ ...need, products: built }] : [];
  });
  const sources = each(
    lock.packages,
    products.flatMap((product) => product.sources ?? []),
  );
  const systems = (key: "frameworks" | "libraries") => [...new Set(products.flatMap((one) => one[key] ?? []))].sort();
  return {
    packages: each(
      lock.packages,
      products.flatMap((product) => product.packages),
    ),
    binaries: each(lock.binaries, [...products.flatMap((product) => product.binaries), ...direct]),
    direct,
    frameworks: systems("frameworks"),
    libraries: systems("libraries"),
    source: { needs, commits: sources.map(({ sha256 = "", ...rest }) => ({ ...rest, sha256 })) },
  };
}

/** The lines of bundle.json's `libraries`, one version after the last colon each. */
export const iosLibraryNames = (appDir: string, plugins: ResolvedPlugin[]) => {
  const { packages, binaries, direct } = lockedForIos(appDir, plugins);
  return [
    ...packages.map(({ url, version }) => `${url}:${version}`),
    ...binaries.filter(({ url }) => direct.includes(url)).map(({ url, sha256 }) => `${url}:${sha256.slice(0, 12)}`),
  ];
};

export function iosLicenseNotices(appDir: string, plugins: ResolvedPlugin[]): LicenseNotices | null {
  const { packages, binaries, direct } = lockedForIos(appDir, plugins);
  const own = binaries.filter(({ url }) => direct.includes(url));
  if (!packages.length && !own.length) return null;
  return {
    about:
      "Third-party software in this app's iOS build: the Swift packages and frameworks its plugins bring, with the licenses their files name. Show it on an open-source licenses screen.",
    libraries: [
      ...packages.map(({ url, version, licenses = [] }) => ({ name: url, version, licenses })),
      ...own.map(({ url, sha256, licenses = [] }) => ({ name: url, version: sha256.slice(0, 12), licenses })),
    ],
    notices: [],
  };
}

/** The plugins whose libraries have no part for the simulator on Apple silicon. */
export const lackingSimulator = (appDir: string, plugins: ResolvedPlugin[]) =>
  plugins.filter((plugin) =>
    lockedForIos(appDir, [plugin]).binaries.some(({ frameworks }) => frameworks.some((one) => one.simulator === false)),
  );

export interface IosLibraries {
  names: string[];
  /** swiftc: where `import` finds them. */
  search: string[];
  /** swiftc: what goes into the app's program. */
  link: string[];
  /** Frameworks that travel beside the program. */
  dynamic: string[];
  /** Resource bundles of what is linked in, which looks for them beside the program. */
  bundles: string[];
  /** Privacy manifests of what is linked in, which has no folder of its own in the app. */
  privacy: Record<string, PlistValue | undefined>[];
}

/** The checked and unpacked libraries of `plugins`, for an iPhone or for the simulator. */
export async function prepareIosLibraries(
  appDir: string,
  plugins: ResolvedPlugin[],
  device: boolean,
  cache = iosCache(),
  fetcher: typeof fetch = fetch,
): Promise<IosLibraries> {
  const { binaries, frameworks, libraries, source } = lockedForIos(appDir, plugins);
  const built = await buildSwiftPackages(source, device, cache, fetcher);
  const inTurn = atMost(4);
  const files = await Promise.all(
    binaries.map(({ url, sha256 }) => inTurn(() => pinnedFile({ ...binaryFile(url), sha256 }, cache, fetcher))),
  );
  const taken = new Set(built.names.map((name) => name.toLowerCase()));
  const out: IosLibraries = { ...built, dynamic: [], privacy: [] };
  for (const [i, { url, sha256 }] of binaries.entries()) {
    const archive = new Uint8Array(readFileSync(files[i] ?? ""));
    for (const framework of xcframeworksIn(archive, url)) {
      const slice = device ? framework.device : framework.simulator;
      if (!slice) throw new CliError(`${framework.name} from ${url} has no part for the simulator on Apple silicon`);
      const name = basename(slice.library, ".framework");
      const names = [framework.name, name].map((one) => one.toLowerCase());
      if (names.some((one) => taken.has(one)))
        throw new CliError(
          `two of the app's iOS libraries bring a framework named ${framework.name}, one of them ${url}`,
        );
      for (const one of names) taken.add(one);
      const dir = join(cache, "unpacked", sha256, device ? "device" : "simulator", framework.name);
      syncUnpacked(dir, filesOf(archive, slice, url), url, cache);
      out.names.push(framework.name);
      const isFramework = slice.library.endsWith(".framework");
      out.search.push(...(isFramework ? ["-F", dir] : ["-I", dir]));
      if (slice.headers) out.search.push("-I", join(dir, slice.headers));
      out.link.push(...(isFramework ? ["-framework", name] : [join(dir, slice.library)]));
      const root = join(dir, slice.library);
      if (framework.linkage === "dynamic") out.dynamic.push(root);
      else if (isFramework) linkedIn(root, out);
      if (framework.linkage === "static" && !out.link.includes("-ObjC")) out.link.push("-Xlinker", "-ObjC");
    }
  }
  if (out.dynamic.length) out.link.push("-Xlinker", "-rpath", "-Xlinker", "@executable_path/Frameworks");
  out.link.push(...frameworks.flatMap((name) => ["-framework", name]), ...libraries.map((name) => `-l${name}`));
  if (binaries.length) log.info(dim(`ios: ${out.names.length} pinned frameworks (SHA-256 checked)`));
  return out;
}

function linkedIn(framework: string, out: IosLibraries): void {
  for (const name of readdirSync(framework).sort())
    if (name.endsWith(".bundle")) out.bundles.push(join(framework, name));
    else if (name === "PrivacyInfo.xcprivacy")
      out.privacy.push(readPlist(new Uint8Array(readFileSync(join(framework, name)))));
}

const FOR_COMPILERS = ["Headers", "PrivateHeaders", "Modules", "_CodeSignature"];

/** Puts what travels beside the program into the app. */
export function embedIosLibraries(appPath: string, { dynamic, bundles }: IosLibraries): void {
  for (const bundle of bundles) {
    const target = join(appPath, basename(bundle));
    if (existsSync(target))
      throw new CliError(`the app has two files named ${basename(bundle)}, one of them from ${bundle}`);
    cpSync(bundle, target, { recursive: true });
  }
  for (const framework of dynamic) {
    const target = join(appPath, "Frameworks", basename(framework));
    cpSync(framework, target, {
      recursive: true,
      filter: (path) => !FOR_COMPILERS.some((name) => path === join(framework, name)),
    });
    chmodSync(join(target, basename(framework, ".framework")), 0o755);
  }
}

/** Signs the frameworks of an app, which has to happen before the app itself is signed. */
export async function signFrameworks(appPath: string, identity: string, timestamp: boolean): Promise<void> {
  const dir = join(appPath, "Frameworks");
  if (!existsSync(dir)) return;
  const frameworks = readdirSync(dir)
    .sort()
    .map((name) => join(dir, name));
  const command = ["/usr/bin/codesign", "--force", "--sign", identity, ...(timestamp ? [] : ["--timestamp=none"])];
  await execOrThrow([...command, ...frameworks], { echo: false });
}
