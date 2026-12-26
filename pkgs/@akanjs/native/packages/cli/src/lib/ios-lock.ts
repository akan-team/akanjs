// The iOS part of an app's lock: which commit of each Swift package, and which file each binary is.

import type { License } from "./maven.ts";
import type { ResolvedPlugin } from "./project.ts";
import { packagesOf, productKey, VERSION, xcframeworksOf } from "./swift-needs.ts";
import { PART_NAME } from "./xcframework.ts";

export interface LockedPackage {
  version: string;
  /** The commit the version's tag named when it was locked. */
  revision: string;
  /** Of all its files as git-tree.ts packs them, where Xcode builds the package from source. */
  sha256?: string;
  licenses?: License[];
}

export interface LockedProduct {
  /** The packages it is made of, its own first, by address. */
  packages: string[];
  /** Addresses of the binaries it links. */
  binaries: string[];
  /** Every package Xcode reads to build it, by address; none when binaries are all it is. */
  sources?: string[];
  /** Of the system. */
  frameworks?: string[];
  libraries?: string[];
}

export interface LockedFramework {
  name: string;
  linkage: "static" | "dynamic";
  /** Who signed it, "Company (TEAMID)", or the certificate's hash when Apple did not issue it. */
  signedBy?: string;
  /** Without a part for the simulator on Apple silicon, its plugin is left out there. */
  simulator?: false;
}

export interface LockedBinary {
  sha256: string;
  size: number;
  frameworks: LockedFramework[];
  licenses?: License[];
}

export interface IosLock {
  /** By the address of the Git repository. */
  packages: Record<string, LockedPackage>;
  /** By "address version product". */
  products: Record<string, LockedProduct>;
  /** By the address of the ZIP. */
  binaries: Record<string, LockedBinary>;
}

export const isHttps = (url: string) => /^https:\/\/[!-~]+$/.test(url) && URL.canParse(url);

function binaryProblem(url: string, binary: Partial<LockedBinary> | undefined): string | null {
  if (!binary) return `${url} is listed without its file`;
  if (!isHttps(url)) return `${JSON.stringify(url)} is no https address`;
  if (!/^[0-9a-f]{64}$/.test(String(binary.sha256))) return `${url} has no SHA-256`;
  if (!Array.isArray(binary.frameworks) || !binary.frameworks.every(({ name }) => PART_NAME.test(name)))
    return `${url} names no framework`;
  return null;
}

export function iosLockProblems({ packages, products, binaries }: Partial<IosLock>): string[] {
  if (!packages || !products || !binaries) return ["its iOS part lacks packages, products or binaries"];
  const listed = Object.values(products);
  const urls = new Set([...listed.flatMap((product) => product.binaries), ...Object.keys(binaries)]);
  const systems = listed.flatMap(({ frameworks = [], libraries = [] }) => [...frameworks, ...libraries]);
  return [
    ...[...urls].flatMap((url) => binaryProblem(url, binaries[url]) ?? []),
    ...listed.flatMap((product) => product.packages).flatMap((url) => (packages[url] ? [] : `${url} has no commit`)),
    ...Object.entries(packages).flatMap(([url, { revision }]) =>
      isHttps(url) && /^[0-9a-f]{40,64}$/.test(revision) ? [] : `${url} has no commit`,
    ),
    ...listed
      .flatMap(({ sources = [] }) => sources)
      .flatMap((url) => {
        const { sha256 = "", version = "" } = packages[url] ?? {};
        return /^[0-9a-f]{64}$/.test(sha256) && VERSION.test(version)
          ? []
          : `${url} is built from source and has no SHA-256 or no exact version`;
      }),
    ...systems.flatMap((name) => (/^[\w.+-]+$/.test(name) ? [] : `${JSON.stringify(name)} is no system library`)),
  ];
}

/** What of the plugins' iOS needs the lock does not name as they do. */
export function unlockedForIos(plugins: ResolvedPlugin[], lock: IosLock | undefined): string[] {
  return [
    ...packagesOf(plugins).flatMap((need) =>
      need.products.flatMap((product) => (lock?.products[productKey(need, product)] ? [] : productKey(need, product))),
    ),
    ...xcframeworksOf(plugins).flatMap(({ url, sha256 }) => (lock?.binaries[url]?.sha256 === sha256 ? [] : url)),
  ];
}
