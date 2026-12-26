// The app's own lock, apps/<app>/native/native.lock.json: every library its plugins bring beyond the sets akanjs pins
// itself. `akan lock-native` writes it (lock-libraries.ts); a build only reads it and stops when it does not fit.

import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { errorMessage } from "../../../core/src/errors.ts";
import { type IosLock, iosLockProblems } from "./ios-lock.ts";
import { CliError } from "./log.ts";
import { COORDINATE } from "./maven-manifest.ts";
import { compareVersions, highest } from "./maven-version.ts";
import { closureFor, loadMavenLock, type MavenArtifact, type MavenLock } from "./maven.ts";

export interface LockedArtifact extends Omit<MavenArtifact, "coordinate" | "pom"> {
  /** Of the POM its dependencies and licences were read from. */
  pomSha256?: string;
  /** What the library's own manifest asks for. */
  permissions?: string[];
  /** Its components that other apps can call, and its providers with a name of their own. */
  exposes?: string[];
  /** Without these, Google Play does not offer the app to a phone. */
  features?: string[];
  /** The ABIs it ships .so files for. */
  abis?: string[];
}

export interface NativeLock {
  format: "akan-native-lock/1";
  android?: {
    /** One for each set of libraries a target of the app declares. */
    closures: { roots: string[]; artifacts: string[] }[];
    artifacts: Record<string, LockedArtifact>;
  };
  ios?: IosLock;
}

export const nativeLockPath = (appDir: string) => join(appDir, "native", "native.lock.json");
export const lockCommand = (appDir: string) => `akan lock-native ${basename(appDir)}`;
export const lockRefusal = (appDir: string, reason: string) =>
  new CliError(`${reason}\nRun \`${lockCommand(appDir)}\` and commit ${nativeLockPath(appDir)}.`);
export const rootKey = (roots: Iterable<string>) => [...new Set(roots)].sort().join("\n");

function artifactProblem(coordinate: string, a: Partial<LockedArtifact> | undefined): string | null {
  if (!COORDINATE.test(coordinate)) return `${JSON.stringify(coordinate)} is not "group:artifact:version"`;
  if (!a) return `${coordinate} is listed without its file`;
  if (typeof a.url !== "string" || !URL.canParse(a.url) || new URL(a.url).protocol !== "https:")
    return `${coordinate} has no https address`;
  if (!/^[0-9a-f]{64}$/.test(String(a.sha256))) return `${coordinate} has no SHA-256`;
  if (a.packaging !== "aar" && a.packaging !== "jar") return `${coordinate} is neither an AAR nor a JAR`;
  return null;
}

export function parseNativeLock(text: string, path: string): NativeLock {
  const refuse = (reason: string) => new CliError(`${path}: ${reason}`);
  let lock: NativeLock;
  try {
    lock = JSON.parse(text) as NativeLock;
  } catch (error) {
    throw refuse(`${errorMessage(error)}. After a merge, take either side and write it again with akan lock-native.`);
  }
  if (lock?.format !== "akan-native-lock/1") throw refuse(`unknown format ${JSON.stringify(lock?.format)}`);
  if (!lock.android && !lock.ios) throw refuse("it has neither an Android nor an iOS part");
  const { closures, artifacts } = lock.android ?? { closures: [], artifacts: {} };
  if (!Array.isArray(closures) || !artifacts || typeof artifacts !== "object")
    throw refuse("its Android part lacks closures or artifacts");
  const names = new Set([...closures.flatMap((c) => c.artifacts), ...Object.keys(artifacts)]);
  const problems = [
    ...[...names].flatMap((name) => artifactProblem(name, artifacts[name]) ?? []),
    ...(lock.ios ? iosLockProblems(lock.ios) : []),
  ];
  if (problems.length) throw refuse(problems.join("; "));
  return lock;
}

/** As `bun fmt` leaves it, which formats the JSON files of a workspace: a list on one line when it fits. */
export function nativeLockText(lock: NativeLock): string {
  const list = /^( *)("[^"\n]+": )\[\n((?: *"[^"\n]*",?\n)+) *\](,?)$/gm;
  const text = JSON.stringify(lock, null, 2).replace(list, (whole, indent, name, items: string, comma) => {
    const line = `${indent}${name}[${items.trim().split(/\n\s*/).join(" ")}]${comma}`;
    return line.length > 120 ? whole : line;
  });
  return `${text}\n`;
}

export function loadNativeLock(appDir: string): NativeLock | null {
  const path = nativeLockPath(appDir);
  return existsSync(path) ? parseNativeLock(readFileSync(path, "utf8"), path) : null;
}

export const keyOf = (coordinate: string) => coordinate.slice(0, coordinate.lastIndexOf(":"));
export const versionOf = (coordinate: string) => coordinate.slice(coordinate.lastIndexOf(":") + 1);

/** The highest versions in those of akanjs's own sets that `roots` contain: an app may go above them, not below. */
export function pinnedByFramework(roots: string[], framework: MavenLock): string[] {
  const wanted = new Set(roots);
  const sets = framework.closures.filter((closure) => closure.roots.every((root) => wanted.has(root)));
  const versions = Map.groupBy(new Set(sets.flatMap((closure) => closure.artifacts)), keyOf);
  return [...versions].map(([key, coordinates]) => `${key}:${highest(coordinates.map(versionOf))}`);
}

/** Where a locked set is behind akanjs's own, or holds another file for the same library. */
function frameworkProblems(artifacts: MavenArtifact[], roots: string[], framework: MavenLock): string[] {
  const locked = new Map(artifacts.map(({ coordinate }) => [keyOf(coordinate), versionOf(coordinate)]));
  return [
    ...pinnedByFramework(roots, framework).flatMap((pinned) => {
      const version = locked.get(keyOf(pinned));
      return version && compareVersions(version, versionOf(pinned)) < 0
        ? [`${keyOf(pinned)}:${version} is older than akanjs's own ${versionOf(pinned)}`]
        : [];
    }),
    ...artifacts.flatMap((a) => {
      const own = framework.artifacts[a.coordinate];
      return own && own.sha256 !== a.sha256 ? [`${a.coordinate} is not the file akanjs pins`] : [];
    }),
  ];
}

/** The files the build uses for `roots`: from the app's lock, or from akanjs's own when the app adds nothing to it. */
export function lockedLibraries(
  appDir: string,
  roots: string[],
  framework: MavenLock = loadMavenLock(),
): MavenArtifact[] {
  if (!roots.length) return [];
  const wanted = rootKey(roots);
  const lock = loadNativeLock(appDir)?.android;
  const own = lock?.closures.find((closure) => rootKey(closure.roots) === wanted);
  if (lock && own) {
    const artifacts = own.artifacts.flatMap((coordinate) => {
      const artifact = lock.artifacts[coordinate];
      return artifact ? [{ coordinate, ...artifact }] : [];
    });
    const problems = frameworkProblems(artifacts, roots, framework);
    if (problems.length)
      throw lockRefusal(appDir, `the locked Android libraries do not fit this akanjs: ${problems.join("; ")}`);
    return artifacts;
  }
  if (framework.closures.some((closure) => rootKey(closure.roots) === wanted))
    return closureFor(framework, roots)?.artifacts ?? [];
  const locked = new Set(lock?.closures.flatMap((closure) => closure.roots));
  const missing = [...new Set(roots)].filter((root) => !locked.has(root)).sort();
  throw lockRefusal(
    appDir,
    lock
      ? `the plugins' Android libraries differ from the locked ones${missing.length ? `; not locked: ${missing.join(", ")}` : ""}`
      : `the plugins bring Android libraries that are not locked: ${wanted.replaceAll("\n", ", ")}`,
  );
}
