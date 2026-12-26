import { readFileSync } from "node:fs";
import { loadAlignment } from "./elf.ts";
import { CliError, log } from "./log.ts";
import type { Library } from "./maven.ts";

export interface PackagedFile {
  /** Its path in the APK. */
  name: string;
  bytes: Uint8Array;
}

/** Google Play takes an app only with 64-bit code, and phones run ARM. */
export const REQUIRED_ABI = "arm64-v8a";
const PAGE = 16 * 1024;

export const abiProblem = (coordinate: string, abis: string[]) =>
  abis.length && !abis.includes(REQUIRED_ABI)
    ? `${coordinate} has native code for ${abis.join(", ")} only, not for ${REQUIRED_ABI} phones`
    : null;

/** Android takes one ABI for the whole app: one that a library lacks would start and then crash in it. */
function sharedAbis(libraries: Library[]): Set<string> {
  const sets = libraries
    .filter(({ nativeLibs }) => nativeLibs.length)
    .map(({ coordinate, nativeLibs }) => ({ coordinate, abis: [...new Set(nativeLibs.map(({ abi }) => abi))] }));
  const problems = sets.flatMap(({ coordinate, abis }) => abiProblem(coordinate, abis) ?? []);
  if (problems.length) throw new CliError(problems.join("\n"));
  const all = [...new Set(sets.flatMap(({ abis }) => abis))].sort();
  const lacking = (abi: string) => sets.find(({ abis }) => !abis.includes(abi))?.coordinate;
  for (const abi of all)
    if (lacking(abi)) log.warn(`the app has no native code for ${abi}: ${lacking(abi)} brings none`);
  return new Set(all.filter((abi) => !lacking(abi)));
}

/** What libraries put into the app beside code and resources. A name in `own` is the app's file, which wins. */
export function libraryFiles(libraries: Library[], own: Set<string>, release: boolean): PackagedFile[] {
  const abis = sharedAbis(libraries);
  const files = new Map<string, { bytes: Uint8Array; from: string }>();
  const problems: string[] = [];
  const small: string[] = [];
  for (const { coordinate, assets, plainFiles, nativeLibs } of libraries) {
    const brought = [
      ...assets.map(({ name, path }) => ({ name: `assets/${name}`, path })),
      ...plainFiles,
      ...nativeLibs.flatMap(({ abi, name, path }) => (abis.has(abi) ? { name: `lib/${abi}/${name}`, path } : [])),
    ];
    for (const { name, path } of brought) {
      if (/^assets\/(app|akan-native)\//.test(name)) {
        problems.push(`${coordinate} brings ${name}, and that folder holds the app's own pages`);
        continue;
      }
      if (own.has(name)) continue;
      const bytes = new Uint8Array(readFileSync(path));
      const first = files.get(name);
      if (first) {
        if (Buffer.compare(first.bytes, bytes) !== 0)
          problems.push(`${first.from} and ${coordinate} bring different files as ${name}${wayOut(name)}`);
        continue;
      }
      files.set(name, { bytes, from: coordinate });
      if (name.startsWith("lib/") && (loadAlignment(bytes) ?? PAGE) < PAGE) small.push(`${name} of ${coordinate}`);
    }
  }
  if (problems.length) throw new CliError(problems.join("\n"));
  if (small.length) {
    const text = `not built for 16 KB memory pages, without which Google Play takes no update from 1 February 2027: ${small.join(", ")}. Use a newer version of the library.`;
    if (release) throw new CliError(text);
    log.warn(text);
  }
  return [...files].map(([name, { bytes }]) => ({ name, bytes }));
}

const wayOut = (name: string) =>
  name.startsWith("assets/")
    ? `; the app decides with a file of its own there (native.resources, android/${name})`
    : "";
