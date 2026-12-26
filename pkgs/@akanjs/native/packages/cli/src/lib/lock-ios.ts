// The iOS half of `akan lock-native`. Only a Mac with Xcode can resolve Swift packages; elsewhere the half stays as it
// is, and the report says what it lacks.

import { readFileSync, statSync } from "node:fs";
import type { IosLock, LockedBinary, LockedFramework, LockedPackage, LockedProduct } from "./ios-lock.ts";
import { isHttps, unlockedForIos } from "./ios-lock.ts";
import { CliError } from "./log.ts";
import type { PublicLibrary } from "./osv.ts";
import { pinnedFile, type RemoteFile } from "./pinned-files.ts";
import type { ResolvedPlugin } from "./project.ts";
import { signerId, signersOf } from "./signer.ts";
import { packageAddress, packagesOf, xcframeworksOf } from "./swift-needs.ts";
import { type ResolvedPackages, resolveSwiftPackages } from "./swift-packages.ts";
import { rootOf, xcframeworksIn, zipLicense } from "./xcframework.ts";

export interface IosLockReport {
  packages: { url: string; version: string; isSource: boolean }[];
  binaries: ({ url: string } & Pick<LockedBinary, "size" | "frameworks">)[];
  /** Addresses, with the version of a package, against the lock there was. */
  added: string[];
  removed: string[];
  /** What this computer could not lock, since it is no Mac with Xcode. */
  open: string[];
}

export interface IosLockOptions {
  targets: ResolvedPlugin[][];
  before: IosLock | undefined;
  cache: string;
  fetcher: typeof fetch;
  /** Takes a binary that somebody else signed than the locked one of that name. */
  acceptSigner: boolean;
  canLockIos: () => Promise<boolean>;
}

export const binaryFile = (url: string): RemoteFile => ({
  label: url,
  fileName: `${new URL(url).pathname.split("/").at(-1)}`.replace(/[^\w.-]/g, "_") || "binary.zip",
  url,
});

export async function lockIos(options: IosLockOptions): Promise<{ lock: IosLock | undefined; open: string[] }> {
  const { targets, before, cache } = options;
  const plugins = targets.flat();
  const [needs, direct] = [packagesOf(plugins), xcframeworksOf(plugins)];
  if (!needs.length && !direct.length) return { lock: undefined, open: [] };
  if (!(await options.canLockIos())) return { lock: before, open: [...new Set(unlockedForIos(plugins, before))] };
  const resolved: ResolvedPackages = needs.length
    ? await resolveSwiftPackages(needs, before?.packages ?? {}, cache)
    : { packages: {}, products: new Map(), downloaded: () => "" };
  sameCommits(resolved.packages, before?.packages ?? {});
  const unsafe = Object.keys(resolved.packages).filter((url) => !isHttps(url));
  if (unsafe.length) throw new CliError(`${unsafe.join(", ")}: a Swift package is taken from an https address only`);
  const wanted = new Map<string, string>();
  for (const { url, sha256 } of [...direct, ...[...resolved.products.values()].flatMap(({ binaries }) => binaries)]) {
    if ((wanted.get(url) ?? sha256) !== sha256)
      throw new CliError(`${url} is asked for with two hashes, ${wanted.get(url)} and ${sha256}`);
    wanted.set(url, sha256);
  }
  const binaries: [string, LockedBinary][] = [];
  const own = new Set(direct.map(({ url }) => url));
  for (const [url, sha256] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1)))
    binaries.push([
      url,
      await lockBinary({ url, sha256, own: own.has(url), earlier: resolved.downloaded(url) }, options),
    ]);

  const products = [...resolved.products]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, linked]): [string, LockedProduct] => {
      const { packages, sources, frameworks, libraries } = linked;
      const urls = linked.binaries.map(({ url }) => url);
      return [
        key,
        {
          packages,
          binaries: urls,
          ...(sources.length ? { sources } : {}),
          ...(frameworks.length ? { frameworks } : {}),
          ...(libraries.length ? { libraries } : {}),
        },
      ];
    });
  const lock = {
    packages: resolved.packages,
    products: Object.fromEntries(products),
    binaries: Object.fromEntries(binaries),
  };
  return { lock, open: [] };
}

function sameCommits(now: Record<string, LockedPackage>, before: Record<string, LockedPackage>): void {
  for (const [url, { version, revision, sha256 }] of Object.entries(now)) {
    const locked = before[url];
    if (locked?.version !== version) continue;
    if (locked.revision !== revision)
      throw new CliError(
        `${url} ${version} is not the commit that was locked\n  locked ${locked.revision}\n  now    ${revision}`,
      );
    if (locked.sha256 && sha256 && locked.sha256 !== sha256)
      throw new CliError(
        `${url} ${version} has other files than were locked\n  locked ${locked.sha256}\n  now    ${sha256}`,
      );
  }
}

interface WantedBinary {
  url: string;
  sha256: string;
  /** Named by a plugin itself; the licence of any other is its package's. */
  own: boolean;
  /** Where the package manager may have put it already. */
  earlier: string;
}

async function lockBinary(
  { url, sha256, own, earlier }: WantedBinary,
  { before, cache, fetcher, acceptSigner }: IosLockOptions,
): Promise<LockedBinary> {
  const known = before?.binaries[url];
  if (known && known.sha256 !== sha256)
    throw new CliError(
      `${url} is not the file that was locked\n  locked ${known.sha256}\n  now    ${sha256}\nIf the vendor changed it on purpose, take it out of the lock and lock again.`,
    );
  const path = await pinnedFile({ ...binaryFile(url), sha256, earlier }, cache, fetcher);
  const archive = new Uint8Array(readFileSync(path));
  const inside = xcframeworksIn(archive, url);
  const signers = await signersOf(path, inside.map(rootOf), url, cache);
  const frameworks = inside.map((one): LockedFramework => {
    const signedBy = signers.get(rootOf(one));
    return {
      name: one.name,
      linkage: one.linkage,
      ...(signedBy ? { signedBy } : {}),
      ...(one.simulator ? {} : { simulator: false as const }),
    };
  });
  if (!acceptSigner) for (const framework of frameworks) sameSigner(url, framework, before);
  const license = own ? zipLicense(archive) : null;
  return { sha256, size: statSync(path).size, frameworks, ...(license ? { licenses: [{ name: license }] } : {}) };
}

function sameSigner(url: string, { name, signedBy }: LockedFramework, before: IosLock | undefined): void {
  const old = Object.values(before?.binaries ?? {}).flatMap(({ frameworks }) =>
    frameworks.filter((one) => one.name === name),
  );
  const signed = old.find((one) => one.signedBy)?.signedBy;
  if (!signed || signerId(signed) === signerId(signedBy)) return;
  throw new CliError(
    `${name} from ${url} is ${signedBy ? `signed by ${signedBy}` : "not signed"}, and the locked one was signed by ${signed}\nIf the vendor says so too, run the command again with --accept-signer.`,
  );
}

/** The packages GitHub shows to anybody: it hides a private one from who is not signed in, and so does the lock. */
export async function publicPackages(lock: IosLock | undefined, fetcher: typeof fetch): Promise<PublicLibrary[]> {
  const listed = Object.entries(lock?.packages ?? {}).filter(([url]) => url.startsWith("https://github.com/"));
  const asked = await Promise.all(
    listed.map(async ([url, { version }]): Promise<PublicLibrary[]> => {
      const address = packageAddress(url);
      const shown = await fetcher(address, { method: "HEAD", signal: AbortSignal.timeout(20_000) }).then(
        ({ ok }) => ok,
        () => false,
      );
      const name = address.slice("https://".length);
      return shown ? [{ library: `${address} ${version}`, ecosystem: "SwiftURL", name, version }] : [];
    }),
  );
  return asked.flat();
}

export function iosReport(
  lock: IosLock | undefined,
  before: IosLock | undefined,
  open: string[],
): IosLockReport | null {
  const names = (of: IosLock | undefined) => [
    ...Object.entries(of?.packages ?? {}).map(([url, { version }]) => `${url} ${version}`),
    ...Object.entries(of?.binaries ?? {}).map(([url]) => url),
  ];
  const [now, old] = [names(lock), names(before)];
  if (!now.length && !old.length && !open.length) return null;
  return {
    packages: Object.entries(lock?.packages ?? {}).map(([url, { version, sha256 }]) => ({
      url,
      version,
      isSource: sha256 !== undefined,
    })),
    binaries: Object.entries(lock?.binaries ?? {}).map(([url, { size, frameworks }]) => ({ url, size, frameworks })),
    added: now.filter((name) => !old.includes(name)),
    removed: old.filter((name) => !now.includes(name)),
    open,
  };
}
