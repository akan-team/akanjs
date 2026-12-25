// Pinned Maven libraries for the opt-in Android modules (akanjs readiness O8): Firebase Messaging for
// the push plugin, Play Billing for iap. No Gradle and no resolver at build time: the closures are
// resolved once and written to native/android/maven.lock.json (docs/research/android-aar-closure.md);
// a build downloads what its closure lists, checks every file's SHA-256 at each use (pinned-files.ts),
// and unpacks the AARs into a cache the Android builder links from (android.ts).
// A plugin asks for a library with android.maven (root coordinates); this lock holds one closure per
// root set of akanjs's own (FCM, Billing, both, FCM with an app plugin's ML Kit document scanner), so
// versions never depend on the order of plugins. Any other set is in the app's own lock (native-lock.ts).

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { readZip } from "./apk.ts";
import { atMost } from "./at-most.ts";
import { CliError, dim, log } from "./log.ts";
import { type PinnedFile, pinnedFile, pinnedPath, syncUnpacked } from "./pinned-files.ts";
import { PACKAGE_ROOT } from "./root.ts";

export const MAVEN_LOCK = join(PACKAGE_ROOT, "native", "android", "maven.lock.json");

export interface License {
  name: string;
  url?: string;
}

export interface MavenArtifact {
  coordinate: string;
  url: string;
  sha256: string;
  size: number;
  packaging: "aar" | "jar";
  /** The artifact's POM, pinned for its licenses (scripts/maven-licenses.ts). */
  pom?: { url: string; sha256: string; size: number };
  /** What the POM (or, see licensesFrom, its parent) declares. */
  licenses?: License[];
  licensesFrom?: string;
}

export interface MavenLock {
  format: string;
  closures: { name: string; roots: string[]; artifacts: string[] }[];
  artifacts: Record<string, Omit<MavenArtifact, "coordinate">>;
}

export function loadMavenLock(path = MAVEN_LOCK): MavenLock {
  const lock = JSON.parse(readFileSync(path, "utf8")) as MavenLock;
  if (lock.format !== "akan-native-maven-lock/1") throw new CliError(`${path}: unknown format ${lock.format}`);
  return lock;
}

/** The locked closure whose roots are exactly `roots` (in any order); null for no roots. */
export function closureFor(lock: MavenLock, roots: string[]): { name: string; artifacts: MavenArtifact[] } | null {
  const wanted = [...new Set(roots)].sort();
  if (!wanted.length) return null;
  const closure = lock.closures.find((c) => [...c.roots].sort().join("\n") === wanted.join("\n"));
  if (!closure) {
    throw new CliError(
      `no locked Maven closure for ${wanted.join(" + ")} (native/android/maven.lock.json has ${lock.closures.map((c) => c.roots.join(" + ")).join("; ")})`,
    );
  }
  return {
    name: closure.name,
    artifacts: closure.artifacts.map((coordinate) => {
      const a = lock.artifacts[coordinate];
      if (!a)
        throw new CliError(`maven.lock.json: closure ${closure.name} lists ${coordinate}, which has no artifact entry`);
      return { coordinate, ...a };
    }),
  };
}

const cacheOf = (kind: string, env: Record<string, string | undefined>) =>
  join(env.AKAN_NATIVE_HOME || join(homedir(), ".akan", "native"), kind);
export const mavenCache = (env: Record<string, string | undefined> = process.env) => cacheOf("maven", env);
export const iosCache = (env: Record<string, string | undefined> = process.env) => cacheOf("ios", env);

export const pinned = (a: Pick<MavenArtifact, "coordinate" | "url" | "sha256" | "packaging">): PinnedFile => {
  const [group = "", name = "", version = ""] = a.coordinate.split(":");
  const fileName = `${name}-${version}.${a.packaging}`;
  const earlier = join(...group.split("."), name, version, fileName);
  return { label: a.coordinate, fileName, url: a.url, sha256: a.sha256, earlier };
};

/** The artifact's file in the cache, downloaded when it is missing and checked either way. */
export async function fetchArtifact(
  a: MavenArtifact,
  cache = mavenCache(),
  fetcher: typeof fetch = fetch,
): Promise<string> {
  return await pinnedFile(pinned(a), cache, fetcher);
}

export interface Library {
  coordinate: string;
  /** The AAR manifest's package (its R class package); none for plain jars. */
  package?: string;
  /** Compile classpath and dex input: an AAR's classes.jar, then the jars in its libs/ (emoji2's flatbuffers). */
  jars: string[];
  manifest?: string;
  res?: string;
  /** R.txt, when it has an entry: the resources the library's code names, for which it needs an R class. */
  symbols?: string;
  proguard?: string;
  /** jni/<abi>/<lib>.so of an AAR, lib/<abi>/<lib>.so of a jar. */
  nativeLibs: { abi: string; name: string; path: string }[];
  /** By their path under assets/. */
  assets: { name: string; path: string }[];
  /** Files its code reads as Java resources (okhttp's list of public suffixes), by their path in the jar. */
  plainFiles: { name: string; path: string }[];
  /** META-INF/services/* of its jars (ServiceLoader: kotlinx-coroutines' main dispatcher). */
  services: { name: string; path: string }[];
  /** The licenses its POM declares (from the lock). */
  licenses: License[];
  /** Notices of code built into it (an AAR's third_party_licenses.json and .txt: Play services, Billing). */
  notices: { name: string; text: string }[];
}

const AAR_PARTS = /^(classes\.jar|AndroidManifest\.xml|R\.txt|proguard\.txt|(res|jni|assets)\/.+|libs\/[^/]+\.jar)$/;

/** Names for compilers, build tools and licence texts, which no code asks for at run time. */
const BUILD_ONLY =
  /^META-INF\/((MANIFEST\.MF|INDEX\.LIST|DEPENDENCIES|AL2\.0|LGPL2\.1|[^/]+\.(SF|RSA|DSA|EC|version|kotlin_module))$|(maven|proguard|com\.android\.tools|versions|gradle|native-image)\/)|^(META-INF\/)?(LICENSE|NOTICE)[^/]*$/;

/** Where a jar's file goes in the unpacked folder: the package's own names stay the app's. */
function jarPart(coordinate: string, name: string): string | null {
  if (/[/]$|\.class$/.test(name) || BUILD_ONLY.test(name)) return null;
  const service = /^META-INF\/services\/([^/]+)$/.exec(name)?.[1];
  if (service) return `services/${service}`;
  if (name.startsWith("assets/")) return name;
  if (/^lib\/[^/]+\/[^/]+\.so$/.test(name)) return `jni/${name.slice("lib/".length)}`;
  if (/^(lib\/|classes\d*\.dex$)/.test(name))
    throw new CliError(`${coordinate} holds ${name}, a name an Android app keeps for its own code`);
  return `files/${name}`;
}

const JAR = /^(classes|libs\/[^/]+)\.jar$/;

export const contentOf = (e: ReturnType<typeof readZip>[number]) =>
  e.method === 8 ? new Uint8Array(inflateRawSync(e.data)) : e.data;

const RULES = /^(proguard\.txt|META-INF\/(proguard|com\.android\.tools)\/.+)$/;
const WRITING_RULE = /^(?!\s*#).*-(print\w+)/m;

/** The files of a library's archive. No name in it, and no R8 rule, may lead to a place of the library's choice. */
export function libraryEntries(coordinate: string, archive: Uint8Array): ReturnType<typeof readZip> {
  const entries = readZip(archive);
  for (const e of entries) {
    if (e.name.split(/[\\/]/).includes(".."))
      throw new CliError(`${coordinate} holds ${JSON.stringify(e.name)}, a name that leads out of it`);
    const rule = RULES.test(e.name) && WRITING_RULE.exec(new TextDecoder().decode(contentOf(e)))?.[1];
    if (rule) throw new CliError(`${coordinate}: ${e.name} has -${rule}, with which R8 writes where the library says`);
  }
  return entries;
}

/** Unpacks an AAR (or indexes a jar) into the cache; returns where its parts are. What is there already must match `file`. */
export function unpackLibrary(a: MavenArtifact, file: string, cache = mavenCache()): Library {
  //? A folder per list of parts: a version with another list would empty and refill the same one while this one builds.
  const dir = join(cache, "unpacked", "2", a.sha256);
  const archive = new Uint8Array(readFileSync(file));
  const parts = new Map<string, Uint8Array>();
  if (a.packaging === "aar")
    for (const e of libraryEntries(a.coordinate, archive))
      if (!e.name.endsWith("/") && AAR_PARTS.test(e.name)) parts.set(e.name, contentOf(e));
  const jars =
    a.packaging === "aar" ? [...parts].flatMap(([name, bytes]) => (JAR.test(name) ? [bytes] : [])) : [archive];
  for (const e of jars.flatMap((jar) => libraryEntries(a.coordinate, jar))) {
    const part = jarPart(a.coordinate, e.name);
    if (!part) continue;
    const [first, bytes] = [parts.get(part), contentOf(e)];
    if (first && part.startsWith("services/")) parts.set(part, Buffer.concat([first, Buffer.from("\n"), bytes]));
    else if (first && Buffer.compare(first, bytes) !== 0)
      throw new CliError(`${a.coordinate} holds two different files named ${e.name}`);
    else parts.set(part, bytes);
  }
  syncUnpacked(dir, parts, a.coordinate, cache);

  const names = [...parts.keys()].sort();
  const text = (name: string) => {
    const bytes = parts.get(name);
    return bytes && new TextDecoder().decode(bytes);
  };
  const at = (name: string) => (parts.has(name) ? join(dir, name) : undefined);
  const under = (folder: string) => names.filter((name) => name.startsWith(`${folder}/`));
  const filesOf = (folder: string) =>
    under(folder).map((name) => ({ name: name.slice(folder.length + 1), path: join(dir, name) }));
  return {
    coordinate: a.coordinate,
    package: /\bpackage\s*=\s*"([^"]+)"/.exec(text("AndroidManifest.xml") ?? "")?.[1],
    jars: a.packaging === "aar" ? ["classes.jar", ...under("libs")].map((name) => join(dir, name)) : [file],
    manifest: at("AndroidManifest.xml"),
    res: under("res").length ? join(dir, "res") : undefined,
    symbols: text("R.txt")?.trim() ? at("R.txt") : undefined,
    proguard: at("proguard.txt"),
    nativeLibs: under("jni").flatMap((path) => {
      const [, abi, name, ...deeper] = path.split("/");
      return abi && name?.endsWith(".so") && !deeper.length ? [{ abi, name, path: join(dir, path) }] : [];
    }),
    assets: filesOf("assets"),
    plainFiles: filesOf("files"),
    services: filesOf("services"),
    licenses: a.licenses ?? [],
    notices: a.packaging === "aar" ? embeddedNotices(archive) : [],
  };
}

/**
 * Google's AARs carry notices for code built into them: third_party_licenses.json maps each name to
 * {start, length}, byte offsets into third_party_licenses.txt (the format the oss-licenses plugin reads).
 */
export function embeddedNotices(aar: Uint8Array): { name: string; text: string }[] {
  const entries = readZip(aar);
  const read = (name: string) => {
    const e = entries.find((x) => x.name === name);
    return e ? contentOf(e) : null;
  };
  const index = read("third_party_licenses.json");
  const text = read("third_party_licenses.txt");
  if (!index || !text) return [];
  const map = JSON.parse(new TextDecoder().decode(index)) as Record<string, { start: number; length: number }>;
  const decoder = new TextDecoder();
  return Object.entries(map).map(([name, { start, length }]) => ({
    name,
    text: decoder.decode(text.subarray(start, start + length)).trim(),
  }));
}

/** akan-native-licenses.json: what an Android build with pinned Maven libraries puts into the app (user decision 2026-09-27). */
export interface LicenseNotices {
  about: string;
  /** Every pinned library: its coordinate and the licenses its POM declares. */
  libraries: { name: string; version: string; licenses: License[] }[];
  /** Code built into those libraries, with its notice text; one entry per name. */
  notices: { name: string; text: string }[];
}

export function licenseNotices(libraries: Library[]): LicenseNotices {
  const notices = new Map<string, string>();
  for (const lib of libraries) for (const n of lib.notices) if (!notices.has(n.name)) notices.set(n.name, n.text);
  return {
    about:
      "Third-party software in this app's Android build: the Maven libraries akan-native pins for its plugins (licenses from their POMs) and the code built into them (their own notices). Show it on an open-source licenses screen.",
    libraries: libraries
      .map((lib) => {
        const [group, name, version] = lib.coordinate.split(":");
        return { name: `${group}:${name}`, version: version!, licenses: lib.licenses };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    notices: [...notices].sort(([a], [b]) => a.localeCompare(b)).map(([name, text]) => ({ name, text })),
  };
}

/** Downloads (once) and unpacks a closure; logs what it fetched. */
export async function prepareLibraries(
  artifacts: MavenArtifact[],
  cache = mavenCache(),
  fetcher: typeof fetch = fetch,
): Promise<Library[]> {
  const fetched = artifacts.filter((a) => !existsSync(pinnedPath(pinned(a), cache))).length;
  const inTurn = atMost(8);
  const files = await Promise.all(artifacts.map((a) => inTurn(() => fetchArtifact(a, cache, fetcher))));
  const libraries = artifacts.map((a, i) => unpackLibrary(a, files[i] ?? "", cache));
  if (fetched)
    log.info(dim(`maven: ${fetched} of ${artifacts.length} pinned libraries are new in the cache (SHA-256 checked)`));
  return libraries;
}
