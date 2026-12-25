// What is in the cache is trusted no more than a download: every use checks it against the lock's SHA-256 again.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { CliError } from "./log.ts";

export interface RemoteFile {
  label: string;
  fileName: string;
  url: string;
}

export interface PinnedFile extends RemoteFile {
  sha256: string;
  /** Where 4.0.0 kept the file, under the cache's `files`: a machine without network still builds after the upgrade. */
  earlier: string;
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
  const earlier = join(cache, "files", file.earlier);
  const kept = existsSync(earlier) ? new Uint8Array(readFileSync(earlier)) : null;
  const bytes = kept && sha256(kept) === file.sha256 ? kept : await download(file, fetcher);
  const found = sha256(bytes);
  if (found !== file.sha256)
    throw new CliError(
      `checksum mismatch for ${file.label} from ${file.url}\n  expected ${file.sha256}\n  got      ${found}\nNothing was cached.`,
    );
  replaceFile(path, bytes, cache);
  return path;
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
  return { path, sha256: pinned.sha256 };
}

async function download(file: RemoteFile, fetcher: typeof fetch): Promise<Uint8Array> {
  const failed = (reason: string) =>
    new CliError(`${file.label} is not in the cache and could not be downloaded from ${file.url}: ${reason}`);
  try {
    const res = await fetcher(file.url);
    if (!res.ok) throw failed(`HTTP ${res.status}`);
    if (res.url && !res.url.startsWith("https://")) throw failed(`it leads to ${res.url}, which is not https`);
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
  for (const [name, bytes] of files) {
    const path = join(dir, name);
    if (!path.startsWith(dir + sep)) throw new CliError(`${label}: entry ${name} leaves the folder`);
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
