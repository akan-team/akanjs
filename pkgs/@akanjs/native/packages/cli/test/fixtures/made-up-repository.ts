import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execOrThrow } from "../../src/lib/exec.ts";

export interface MadeUpFile {
  path: string;
  text?: string;
  /** A symbolic link to this place. */
  link?: string;
  isProgram?: boolean;
}

/** Puts `files` into a repository, the first time a new one, and tags the commit when it is a version. Its commit. */
export async function madeUpCommit(dir: string, files: MadeUpFile[], tag?: string): Promise<string> {
  const who = ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  const git = async (...args: string[]) =>
    (await execOrThrow(["git", "-C", dir, ...who, ...args], { echo: false })).stdout.trim();
  mkdirSync(dir, { recursive: true });
  await git("init", "-q");
  for (const { path, text = "", link, isProgram } of files) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    if (link) symlinkSync(link, join(dir, path));
    else writeFileSync(join(dir, path), text);
    if (isProgram) chmodSync(join(dir, path), 0o755);
  }
  await git("add", "-A");
  await git("commit", "-q", "-m", "a version");
  if (tag) await git("tag", "-a", tag, "-m", tag);
  return await git("rev-parse", "HEAD");
}
