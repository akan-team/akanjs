// What is in the cache is trusted no more than a download: every use checks it against the lock's SHA-256 again.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fetchHttps } from "./https.ts";
import { CliError } from "./log.ts";

export interface RemoteFile {
  label: string;
  fileName: string;
  url: string;
}

export interface PinnedFile extends RemoteFile {
  sha256: string;
  /**
   * Another place that may hold it, from the cache's `files`: where 4.0.0 kept a library, so that a machine without
   * network still builds after the upgrade, or what Xcode's package manager downloaded.
   */
  earlier?: string;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Refuses what would lead out of the cache: hash and name may come from a repository's own description. */
export function pinnedPath(file: Pick<PinnedFile, "label" | "sha256" | "fileName">, cache: string): string {
  if (!/^[\da-f]{64}$/.test(file.sha256) || !/^(?!\.{0,2}$)[^/\\]+$/.test(file.fileName))
    throw new CliError(`${file.label} cannot be kept as ${JSON.stringify(`${file.sha256}/${file.fileName}`)}`);
  return join(cache, "files", file.sha256, file.fileName);
}

export async function pinnedFile(file: PinnedFile, cache: string, fetcher: typeof fetch = fetch): Promise<string> {
  const path = pinnedPath(file, cache);
  if (existsSync(path)) {
    const found = sha256(new Uint8Array(readFileSync(path)));
    if (found === file.sha256) return path;
    throw new CliError(
      `${file.label} changed in the cache since it was downloaded: ${path}\n  expected ${file.sha256}\n  got      ${found}\nDelete that file to download it again.`,
    );
  }
  const earlier = file.earlier && resolve(cache, "files", file.earlier);
  const kept = earlier && existsSync(earlier) ? new Uint8Array(readFileSync(earlier)) : null;
  const bytes = kept && sha256(kept) === file.sha256 ? kept : await download(file, fetcher);
  const found = sha256(bytes);
  if (found !== file.sha256)
    throw new CliError(
      `checksum mismatch for ${file.label} from ${file.url}\n  expected ${file.sha256}\n  got      ${found}\nNothing was cached.`,
    );
  replaceFile(path, bytes, cache);
  if (bytes !== kept) noteOrigin(file, cache);
  return path;
}

const originPath = (url: string, cache: string) => join(cache, "origins", sha256(new TextEncoder().encode(url)));
const noteOrigin = ({ url, sha256: hash }: Pick<PinnedFile, "url" | "sha256">, cache: string) =>
  replaceFile(originPath(url, cache), new TextEncoder().encode(hash), cache);

/**
 * For a hash that only the app's lock vouches for. Somebody may have changed it there, and the cache then holds the
 * other file from a build with that lock: it counts only if this very address gave it, now or before.
 */
export async function confirmedFile(file: PinnedFile, cache: string, fetcher: typeof fetch = fetch): Promise<string> {
  const origin = originPath(file.url, cache);
  if (existsSync(origin) && readFileSync(origin, "utf8") === file.sha256) return await pinnedFile(file, cache, fetcher);
  const given = await pinFile(file, cache, fetcher);
  if (given.sha256 === file.sha256) return given.path;
  throw new CliError(
    `${file.url} is not the file that was locked for ${file.label}\n  locked ${file.sha256}\n  now    ${given.sha256}`,
  );
}

/** For a file no lock names yet: what the server gives now is what gets pinned. */
export async function pinFile(
  file: RemoteFile,
  cache: string,
  fetcher: typeof fetch = fetch,
): Promise<{ path: string; sha256: string }> {
  const bytes = await download(file, fetcher);
  const pinned = { ...file, sha256: sha256(bytes) };
  const path = pinnedPath(pinned, cache);
  replaceFile(path, bytes, cache);
  noteOrigin(pinned, cache);
  return { path, sha256: pinned.sha256 };
}

async function download(file: RemoteFile, fetcher: typeof fetch): Promise<Uint8Array> {
  const failed = (reason: string) =>
    new CliError(`${file.label} is not in the cache and could not be downloaded from ${file.url}: ${reason}`);
  try {
    const res = await fetchHttps(file.url, fetcher);
    if (!res.ok) throw failed(`HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  } catch (error) {
    throw error instanceof CliError ? error : failed(error instanceof Error ? error.message : String(error));
  }
}

/** Two builds writing one file at once both end with a complete one. */
function replaceFile(path: string, bytes: Uint8Array, cache: string): void {
  const parts = join(cache, "partial");
  mkdirSync(parts, { recursive: true });
  mkdirSync(dirname(path), { recursive: true });
  const partial = join(parts, `${process.pid}.${randomBytes(4).toString("hex")}`);
  writeFileSync(partial, bytes);
  renameSync(partial, path);
}

export function syncUnpacked(dir: string, files: Map<string, Uint8Array>, label: string, cache: string): void {
  const paths = new Map<string, Uint8Array>();
  const spelled = new Map<string, string>();
  for (const [name, bytes] of files) {
    const path = join(dir, name);
    if (!path.startsWith(dir + sep)) throw new CliError(`${label}: entry ${name} leaves the folder`);
    const same = spelled.get(path.toLowerCase());
    if (same && Buffer.compare(files.get(same) ?? bytes, bytes) !== 0)
      throw new CliError(`${label} holds ${same} and ${name}, which are one file on a Mac and on Windows`);
    spelled.set(path.toLowerCase(), name);
    paths.set(path, bytes);
  }
  mkdirSync(dir, { recursive: true });
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isDirectory() && !paths.has(path)) unlinkSync(path);
  }
  for (const [path, bytes] of paths) {
    if (existsSync(path) && Buffer.compare(readFileSync(path), bytes) === 0) continue;
    replaceFile(path, bytes, cache);
  }
}
