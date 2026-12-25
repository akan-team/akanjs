// XCFrameworks inside a ZIP: which parts are for iPhones and for the simulator on Apple silicon, and whether they are
// linked into the app or travel beside it.

import { readZip } from "./apk.ts";
import { isLicenseFile, licenseName } from "./license-file.ts";
import { CliError } from "./log.ts";
import { contentOf } from "./maven.ts";
import { parsePlist, type PlistValue } from "./plist.ts";

export interface FrameworkSlice {
  /** Its folder in the ZIP, "Sdk.xcframework/ios-arm64". */
  folder: string;
  /** "Sdk.framework" or "libSdk.a", in that folder. */
  library: string;
  /** For a plain library: the folder of its headers and module map. */
  headers?: string;
}

export interface Xcframework {
  /** "Sdk" of Sdk.xcframework. */
  name: string;
  linkage: "static" | "dynamic";
  device: FrameworkSlice;
  /** None: the vendor has no build for the simulator on Apple silicon. */
  simulator?: FrameworkSlice;
}

const asDict = (value: PlistValue | undefined) => (value ?? {}) as Record<string, PlistValue | undefined>;
const asText = (value: PlistValue | undefined) => (typeof value === "string" ? value : "");

/** Reads either kind of property list; the binary one by the tool that Macs have, where iOS apps are built. */
export function readPlist(bytes: Uint8Array): Record<string, PlistValue | undefined> {
  if (!Buffer.from(bytes.subarray(0, 6)).equals(Buffer.from("bplist")))
    return asDict(parsePlist(new TextDecoder().decode(bytes)));
  const { stdout, success } = Bun.spawnSync(["/usr/bin/plutil", "-convert", "xml1", "-o", "-", "-"], { stdin: bytes });
  if (!success) throw new CliError("a property list could not be read");
  return asDict(parsePlist(stdout.toString()));
}

const MH_DYLIB = 6;

/** A framework's binary is an archive of objects, or a Mach-O library with one part for each processor. */
export function isDynamicLibrary(bytes: Uint8Array): boolean {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.length < 32) return false;
  const at = view.readUInt32BE(0) === 0xcafebabe ? view.readUInt32BE(16) : 0;
  return at + 16 <= view.length && view.readUInt32LE(at) === 0xfeedfacf && view.readUInt32LE(at + 12) === MH_DYLIB;
}

export const PART_NAME = /^\w[\w.+ -]*$/;

function slicesOf(root: string, info: Record<string, PlistValue | undefined>, label: string) {
  return ((info.AvailableLibraries ?? []) as PlistValue[]).flatMap((library) => {
    const about = asDict(library);
    const variant = asText(about.SupportedPlatformVariant);
    const processors = (about.SupportedArchitectures ?? []) as PlistValue[];
    if (about.SupportedPlatform !== "ios" || !processors.includes("arm64") || !["", "simulator"].includes(variant))
      return [];
    const [identifier, path] = [asText(about.LibraryIdentifier), asText(about.LibraryPath)];
    const headers = asText(about.HeadersPath);
    if (![identifier, path, headers || "none"].every((name) => PART_NAME.test(name)) || !/\.(framework|a)$/.test(path))
      throw new CliError(
        `${label}: ${root} holds ${JSON.stringify(path)}, and only a .framework or an .a library can be linked`,
      );
    const slice: FrameworkSlice = { folder: `${root}/${identifier}`, library: path, ...(headers ? { headers } : {}) };
    return [{ slice, simulator: variant === "simulator" }];
  });
}

/** The file with the code: "Sdk.framework/Sdk", or the library itself. */
export const codeOf = ({ library }: FrameworkSlice) =>
  library.endsWith(".framework") ? `${library}/${library.slice(0, -".framework".length)}` : library;

export function xcframeworksIn(archive: Uint8Array, label: string): Xcframework[] {
  const entries = new Map(readZip(archive).map((entry) => [entry.name.replace(/^\.\//, ""), entry]));
  const roots = [...entries.keys()].flatMap(
    (name) => /^((?:[^/]+\/)*[^/]+\.xcframework)\/Info\.plist$/.exec(name)?.[1] ?? [],
  );
  if (!roots.length) throw new CliError(`${label} holds no XCFramework`);
  return roots.sort().map((root) => {
    const name = root.slice(root.lastIndexOf("/") + 1, -".xcframework".length);
    if (!PART_NAME.test(name)) throw new CliError(`${label}: ${JSON.stringify(root)} is no name for a framework`);
    const info = entries.get(`${root}/Info.plist`);
    const slices = slicesOf(root, info ? readPlist(contentOf(info)) : {}, label);
    const device = slices.find(({ simulator }) => !simulator)?.slice;
    const simulator = slices.find((slice) => slice.simulator)?.slice;
    const code = device && entries.get(`${device.folder}/${codeOf(device)}`);
    if (!device || !code) throw new CliError(`${label}: ${root} has no part for iPhones (arm64)`);
    const linkage = isDynamicLibrary(contentOf(code)) ? "dynamic" : "static";
    return { name, linkage, device, ...(simulator ? { simulator } : {}) };
  });
}

/** Its folder in the ZIP. */
export const rootOf = ({ device }: Xcframework) => device.folder.slice(0, device.folder.lastIndexOf("/"));

/** The licence file nearest to the top of the ZIP. */
export function zipLicense(archive: Uint8Array): string | null {
  const depth = (name: string) => name.split("/").length;
  const [file] = readZip(archive)
    .filter(({ name }) => isLicenseFile(name.split("/").at(-1) ?? ""))
    .sort((a, b) => depth(a.name) - depth(b.name) || (a.name < b.name ? -1 : 1));
  return file ? licenseName(new TextDecoder().decode(contentOf(file))) : null;
}

/** The files of one part, by their path below its folder. */
export function filesOf(archive: Uint8Array, slice: FrameworkSlice, label: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const entry of readZip(archive)) {
    const name = entry.name.replace(/^\.\//, "");
    if (!name.startsWith(`${slice.folder}/`) || name.endsWith("/")) continue;
    if ((entry.mode & 0o170000) === 0o120000)
      throw new CliError(`${label}: ${name} is a symbolic link, which a framework for iOS cannot hold`);
    files.set(name.slice(slice.folder.length + 1), contentOf(entry));
  }
  return files;
}
