// `akan lock-native`: resolves what the app's plugins declare, pins every file by its SHA-256 and says what the app
// takes on. A hash that is pinned already, here or by akanjs, stays: a server that now gives another file stops it.

import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { MIN_SDK } from "../platforms/android.ts";
import { atMost } from "./at-most.ts";
import { exposedBy, featuresNeededBy } from "./library-exposes.ts";
import { abiProblem } from "./library-files.ts";
import { type IosLockReport, iosReport, lockIos, publicPackages } from "./lock-ios.ts";
import { CliError, log, printable } from "./log.ts";
import { mergeRepositories } from "./maven-manifest.ts";
import { MavenMetadata, PUBLIC_REPOSITORIES } from "./maven-metadata.ts";
import { type ResolvedLibrary, resolveMaven } from "./maven-resolve.ts";
import { compareVersions } from "./maven-version.ts";
import { contentOf, iosCache, libraryEntries, loadMavenLock, mavenCache, type MavenLock, pinned } from "./maven.ts";
import {
  keyOf,
  loadNativeLock,
  type LockedArtifact,
  type NativeLock,
  nativeLockPath,
  nativeLockText,
  pinnedByFramework,
  rootKey,
  versionOf,
} from "./native-lock.ts";
import { type KnownProblem, knownProblems } from "./osv.ts";
import { confirmedFile, pinFile, pinnedFile } from "./pinned-files.ts";
import type { AndroidManifest, ResolvedPlugin } from "./project.ts";
import { hasSwift } from "./swift-packages.ts";
import { TOOLCHAIN } from "./toolchains.ts";
import { attr, parseXml } from "./xml.ts";

/** @internal */
export interface LockReport {
  path: string;
  /** "outdated" only when asked to check: the file does not say what the plugins need. */
  state: "unneeded" | "current" | "written" | "removed" | "outdated";
  libraries: number;
  bytes: number;
  /** Where files come from besides Google's repository and Maven Central. */
  hosts: { host: string; libraries: number }[];
  /** Coordinates, against the lock there was. */
  added: string[];
  removed: string[];
  changed: string[];
  /** Permissions that neither the lock there was nor akanjs's own libraries asked for. */
  permissions: { name: string; libraries: string[] }[];
  /** New in the same way: components other apps can call, and providers with a name that no other app may have. */
  exposes: { name: string; libraries: string[] }[];
  /** New in the same way: what a phone must have for Google Play to offer it the app. */
  features: { name: string; libraries: string[] }[];
  /** Libraries akanjs pins for its own plugins, which the app now uses in a newer version. */
  raised: { library: string; from: string; to: string }[];
  licenses: { name: string; libraries: number }[];
  unlicensed: string[];
  /** What osv.dev lists for the public ones; null when it did not answer, none when it was not asked. */
  vulnerabilities?: KnownProblem[] | null;
  /** null: no plugin brings anything for iOS. The counts above are Android's. */
  ios: IosLockReport | null;
}

export interface LockOptions {
  appDir: string;
  /** The plugins of each target of the app. */
  targets: ResolvedPlugin[][];
  /** Of each iOS build, where it ships others. */
  iosTargets?: ResolvedPlugin[][];
  check?: boolean;
  /** Ask osv.dev, which is sent names and versions. Never with `check`. */
  audit?: boolean;
  framework?: MavenLock;
  cache?: string;
  iosCache?: string;
  fetcher?: typeof fetch;
  /** Takes an iOS binary that somebody else signed than the locked one of that name. */
  acceptSigner?: boolean;
  /** Whether this computer can resolve what iOS needs: a Mac with Xcode. */
  canLockIos?: () => Promise<boolean>;
}

const androidOf = ({ manifest }: ResolvedPlugin): Partial<AndroidManifest> =>
  manifest.android && typeof manifest.android === "object" ? manifest.android : {};

interface KnownPin {
  sha256: string;
  pomSha256?: string;
  /** akanjs's own lock names it, not the app's. */
  shipped?: boolean;
}

class LibraryPins {
  readonly #pins = new Map<string, Promise<LockedArtifact>>();
  readonly #inTurn = atMost(8);

  constructor(
    readonly known: (coordinate: string) => KnownPin | undefined,
    readonly cache: string,
    readonly fetcher: typeof fetch,
  ) {}

  of(library: ResolvedLibrary): Promise<LockedArtifact> {
    const pin = this.#pins.get(library.coordinate) ?? this.#inTurn(() => this.#pin(library));
    this.#pins.set(library.coordinate, pin);
    return pin;
  }

  async #pin({ coordinate, file, pom, licenses, licensesFrom }: ResolvedLibrary): Promise<LockedArtifact> {
    const known = this.known(coordinate);
    if (known?.pomSha256 && known.pomSha256 !== pom.sha256)
      throw new CliError(
        `${pom.url} is not the file that was locked for ${coordinate}\n  locked ${known.pomSha256}\n  now    ${pom.sha256}`,
      );
    if (known && file.sha256 && known.sha256 !== file.sha256)
      throw new CliError(
        `${file.url} is not the file that was locked for ${coordinate}\n  locked ${known.sha256}\n  now    ${file.sha256}`,
      );
    const wanted = pinned({ ...file, coordinate, sha256: known?.sha256 ?? file.sha256 ?? "" });
    const take = known && !known.shipped ? confirmedFile : pinnedFile;
    const { path, sha256 } = wanted.sha256
      ? { path: await take(wanted, this.cache, this.fetcher), sha256: wanted.sha256 }
      : await pinFile(wanted, this.cache, this.fetcher);
    return {
      url: file.url,
      sha256,
      size: statSync(path).size,
      packaging: file.packaging,
      pomSha256: pom.sha256,
      licenses,
      ...(licensesFrom ? { licensesFrom } : {}),
      ...(file.packaging === "aar" ? readAar(coordinate, new Uint8Array(readFileSync(path))) : {}),
    };
  }
}

type AarNeeds = Pick<LockedArtifact, "permissions" | "exposes" | "features" | "abis">;

/** What an AAR asks of the app, and whether akanjs can build with it. */
function readAar(coordinate: string, archive: Uint8Array): AarNeeds {
  const entries = libraryEntries(coordinate, archive);
  const text = (name: string) => {
    const entry = entries.find((e) => e.name === name);
    return entry ? new TextDecoder().decode(contentOf(entry)) : "";
  };
  const source = text("AndroidManifest.xml");
  const manifest = source ? parseXml(source) : NOTHING;
  const elements = manifest.children;
  const minSdk = Number(attr(elements.find((e) => e.name === "uses-sdk") ?? NOTHING, "android:minSdkVersion") ?? 1);
  const compileSdk = Number(
    /^minCompileSdk=(\d+)/m.exec(text("META-INF/com/android/build/gradle/aar-metadata.properties"))?.[1] ?? 1,
  );
  if (minSdk > MIN_SDK)
    throw new CliError(`${coordinate} needs Android API ${minSdk}, and an akanjs app runs from API ${MIN_SDK}`);
  if (compileSdk > TOOLCHAIN.android.compileSdk)
    throw new CliError(
      `${coordinate} is built for apps compiled with Android API ${compileSdk}, and akanjs compiles with ${TOOLCHAIN.android.compileSdk}; use an older version of it or a newer akanjs`,
    );
  const permissions = elements
    .filter((e) => e.name === "uses-permission" || e.name === "uses-permission-sdk-23")
    .flatMap((e) => attr(e, "android:name") ?? [])
    .filter((name) => !/^\$\{applicationId\}/.test(name));
  const abis = [...new Set(entries.flatMap((e) => /^jni\/([^/]+)\/[^/]+\.so$/.exec(e.name)?.[1] ?? []))].sort();
  const lacking = abiProblem(coordinate, abis);
  if (lacking) throw new CliError(lacking);
  const [exposes, features] = [exposedBy(manifest), featuresNeededBy(manifest)].map((names) => names.map(printable));
  return {
    ...(permissions.length ? { permissions: [...new Set(permissions.map(printable))].sort() } : {}),
    ...(exposes?.length ? { exposes } : {}),
    ...(features?.length ? { features } : {}),
    ...(abis.length ? { abis } : {}),
  };
}

type AndroidLock = NonNullable<NativeLock["android"]>;

const NOTHING = { name: "", attrs: [], children: [] };

async function resolveTargets(
  targets: ResolvedPlugin[][],
  framework: MavenLock,
  pins: LibraryPins,
  fetcher: typeof fetch,
): Promise<NativeLock["android"]> {
  const shipped = new Set(framework.closures.map((closure) => rootKey(closure.roots)));
  const entries = targets.map((plugins) => plugins.map(androidOf));
  const sets = new Set(entries.map((target) => rootKey(target.flatMap((entry) => entry.maven ?? []))));
  const missing = [...sets].filter((set) => set && !shipped.has(set)).sort();
  if (!missing.length) return undefined;
  const repositories = mergeRepositories(entries.flat().map((entry) => entry.mavenRepositories ?? []));
  const metadata = new MavenMetadata(repositories, fetcher);
  const artifacts = new Map<string, LockedArtifact>();
  const closures: AndroidLock["closures"] = [];
  for (const set of missing) {
    const roots = set.split("\n");
    const { libraries } = await resolveMaven(roots, metadata, {
      floor: pinnedByFramework(roots, framework),
      kotlin: TOOLCHAIN.kotlin.version,
    });
    const locked = await Promise.all(libraries.map((library) => pins.of(library)));
    for (const [i, artifact] of locked.entries()) artifacts.set(libraries[i]?.coordinate ?? "", artifact);
    closures.push({ roots, artifacts: libraries.map((library) => library.coordinate) });
  }
  const sorted = [...artifacts].sort(([a], [b]) => (a < b ? -1 : 1));
  return { closures, artifacts: Object.fromEntries(sorted) };
}

const isPublic = ({ url }: LockedArtifact) => PUBLIC_REPOSITORIES.some((repository) => url.startsWith(repository.url));

function reportOf(
  lock: NativeLock["android"],
  previous: NativeLock["android"],
  framework: MavenLock,
): Omit<LockReport, "path" | "state" | "vulnerabilities" | "ios"> {
  const now = lock?.artifacts ?? {};
  const old = previous?.artifacts ?? {};
  const all = Object.entries(now);
  const count = (names: string[]) =>
    [...Map.groupBy(names, (name) => name)].map(([name, { length }]) => ({ name, libraries: length }));
  const closures = lock?.closures ?? [];
  const shipped = new Set(closures.flatMap(({ roots }) => pinnedByFramework(roots, framework).map(keyOf)));
  const before = [...Object.values(old), ...all.flatMap(([c, a]) => (shipped.has(keyOf(c)) ? a : []))];
  const news = (part: "permissions" | "exposes" | "features") => {
    const known = new Set(before.flatMap((a) => a[part] ?? []));
    const asked = all.flatMap(([coordinate, a]) => (a[part] ?? []).map((name) => ({ name, coordinate })));
    return [...Map.groupBy(asked, ({ name }) => name)]
      .filter(([name]) => !known.has(name))
      .map(([name, by]) => ({ name, libraries: by.map(({ coordinate }) => coordinate) }));
  };
  const raised = closures.flatMap(({ roots, artifacts }) => {
    const versions = new Map(artifacts.map((coordinate) => [keyOf(coordinate), versionOf(coordinate)]));
    return pinnedByFramework(roots, framework).flatMap((coordinate) => {
      const [library, from] = [keyOf(coordinate), versionOf(coordinate)];
      const to = versions.get(library);
      return to && compareVersions(to, from) > 0 ? [{ library, from, to }] : [];
    });
  });
  return {
    libraries: all.length,
    bytes: all.reduce((sum, [, a]) => sum + a.size, 0),
    hosts: count(all.flatMap(([, artifact]) => (isPublic(artifact) ? [] : new URL(artifact.url).host))).map(
      ({ name, libraries }) => ({ host: name, libraries }),
    ),
    added: Object.keys(now).filter((coordinate) => !old[coordinate]),
    removed: Object.keys(old).filter((coordinate) => !now[coordinate]),
    changed: Object.keys(now).filter((c) => old[c] && JSON.stringify(old[c]) !== JSON.stringify(now[c])),
    permissions: news("permissions"),
    exposes: news("exposes"),
    features: news("features"),
    raised: [...new Map(raised.map((r) => [`${r.library} ${r.from} ${r.to}`, r])).values()],
    licenses: count(all.flatMap(([, a]) => (a.licenses ?? []).map((l) => l.name))),
    unlicensed: all.filter(([, a]) => !a.licenses?.length).map(([coordinate]) => coordinate),
  };
}

async function auditOf(
  android: NativeLock["android"],
  ios: NativeLock["ios"],
  fetcher: typeof fetch,
): Promise<Pick<LockReport, "vulnerabilities">> {
  //? A name from a company's own repository may be private, so only what the public ones serve is asked about.
  const maven = Object.entries(android?.artifacts ?? {}).flatMap(([library, artifact]) =>
    isPublic(artifact)
      ? { library, ecosystem: "Maven" as const, name: keyOf(library), version: versionOf(library) }
      : [],
  );
  const asked = [...maven, ...(await publicPackages(ios, fetcher))];
  if (!asked.length) return {};
  log.info(
    `asking osv.dev about known vulnerabilities of ${asked.length} libraries, by name and version (--no-audit or native.audit: false leaves it out)`,
  );
  return { vulnerabilities: await knownProblems(asked, fetcher) };
}

export async function lockNativeLibraries({
  appDir,
  targets,
  iosTargets = targets,
  check = false,
  audit = true,
  framework = loadMavenLock(),
  cache = mavenCache(),
  iosCache: iosFiles = iosCache(),
  fetcher = fetch,
  acceptSigner = false,
  canLockIos = hasSwift,
}: LockOptions): Promise<LockReport> {
  const path = nativeLockPath(appDir);
  const before = loadNativeLock(appDir);
  const pins = new LibraryPins(
    (coordinate) => {
      const own = framework.artifacts[coordinate];
      return own ? { ...own, pomSha256: own.pom?.sha256, shipped: true } : before?.android?.artifacts[coordinate];
    },
    cache,
    fetcher,
  );
  const android = await resolveTargets(targets, framework, pins, fetcher);
  const options = { targets: iosTargets, before: before?.ios, cache: iosFiles, fetcher, acceptSigner, canLockIos };
  const { lock: ios, open } = await lockIos(options);
  const lock: NativeLock | null =
    android || ios ? { format: "akan-native-lock/1", ...(android ? { android } : {}), ...(ios ? { ios } : {}) } : null;
  const report = {
    path,
    ...reportOf(android, before?.android, framework),
    ...(audit && !check ? await auditOf(android, ios, fetcher) : {}),
    ios: iosReport(ios, before?.ios, open),
  };
  if (JSON.stringify(lock) === JSON.stringify(before))
    return { ...report, state: open.length ? "outdated" : lock ? "current" : "unneeded" };
  if (check) return { ...report, state: "outdated" };
  if (!lock) {
    if (existsSync(path)) unlinkSync(path);
    return { ...report, state: "removed" };
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, nativeLockText(lock));
  return { ...report, state: "written" };
}
