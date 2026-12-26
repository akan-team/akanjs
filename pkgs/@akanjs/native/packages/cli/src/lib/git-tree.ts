// The files of one commit as one file that is the same bytes on every computer, so that a lock can name one SHA-256 for
// all of them. Git's own name of a commit is a SHA-1, and what `git archive` writes depends on the version of Git.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exec, execOrThrow } from "./exec.ts";
import { CliError } from "./log.ts";
import { type PinnedFile, pinnedFile, pinnedPath } from "./pinned-files.ts";

const FILE_MODES = ["100644", "100755", "120000"] as const;
type FileMode = (typeof FILE_MODES)[number];

export interface TreeFile {
  path: string;
  mode: FileMode;
  /** Of a symbolic link: where it leads. */
  bytes: Uint8Array;
}

export interface CommitTree {
  files: TreeFile[];
  /** Folders that hold another repository, whose files are not part of the commit. */
  submodules: string[];
}

export interface PinnedCommit {
  url: string;
  version: string;
  revision: string;
  /** Of the file that packTree makes. */
  sha256: string;
}

const FORMAT = "akan-git-tree/1\n";
const isFileMode = (mode: string): mode is FileMode => FILE_MODES.some((one) => one === mode);
const hasControls = (path: string) => /\p{Cc}/u.test(path);

export function packTree(files: TreeFile[]): Uint8Array {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const parts = sorted.flatMap(({ path, mode, bytes }) => [Buffer.from(`${mode} ${bytes.length} ${path}\n`), bytes]);
  return new Uint8Array(Buffer.concat([Buffer.from(FORMAT), ...parts]));
}

export function unpackTree(packed: Uint8Array, label: string): TreeFile[] {
  const bytes = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
  if (!bytes.subarray(0, FORMAT.length).equals(Buffer.from(FORMAT)))
    throw new CliError(`${label}: its kept files are in a format this akanjs does not read`);
  const files: TreeFile[] = [];
  for (let at = FORMAT.length; at < bytes.length;) {
    const end = bytes.indexOf("\n", at);
    const [, mode = "", size = "", path = ""] =
      /^(\d{6}) (\d+) (.+)$/.exec(bytes.toString("utf8", at, end < 0 ? at : end)) ?? [];
    const next = end + 1 + Number(size);
    if (!isFileMode(mode) || next > bytes.length) throw new CliError(`${label}: its kept files are cut short`);
    files.push({ path, mode, bytes: bytes.subarray(end + 1, next) });
    at = next;
  }
  return files;
}

/** Reads a commit from a repository's objects, past every filter and attribute a checkout would apply. */
export async function readCommit(gitDir: string, revision: string, label: string): Promise<CommitTree> {
  const git = ["git", `--git-dir=${gitDir}`];
  const { stdout } = await execOrThrow([...git, "ls-tree", "-r", "-z", "--full-tree", revision], { echo: false });
  const entries = stdout
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [about = "", path = ""] = [line.slice(0, line.indexOf("\t")), line.slice(line.indexOf("\t") + 1)];
      const [mode = "", type = "", object = ""] = about.split(" ");
      if (hasControls(path) || path.includes("\uFFFD"))
        throw new CliError(`${label} holds ${JSON.stringify(path)}, a name that not every computer can write`);
      return { mode, type, object, path };
    });
  const blobs = entries.filter(({ type }) => type === "blob");
  const asked = Buffer.from(blobs.map(({ object }) => `${object}\n`).join(""));
  const read = Bun.spawnSync([...git, "cat-file", "--batch"], { stdin: asked });
  if (!read.success) throw new CliError(`${label}: its files could not be read: ${read.stderr.toString().trim()}`);
  let at = 0;
  const files = blobs.map(({ mode, object, path }): TreeFile => {
    const end = read.stdout.indexOf("\n", at);
    const [name, , size] = read.stdout.toString("utf8", at, end).split(" ");
    if (name !== object || !isFileMode(mode)) throw new CliError(`${label}: ${path} could not be read from Git`);
    const start = end + 1;
    at = start + Number(size) + 1;
    return { path, mode, bytes: read.stdout.subarray(start, at - 1) };
  });
  return { files, submodules: entries.flatMap(({ type, path }) => (type === "commit" ? path : [])) };
}

const pinnedTree = ({ url, version, sha256 }: PinnedCommit): PinnedFile => ({
  label: `${url} ${version}`,
  fileName: "package.tree",
  url,
  sha256,
});

/** Puts what a lock has just named into the cache, so that the first build needs no network. */
export async function keepTree(commit: PinnedCommit, packed: Uint8Array, cache: string): Promise<void> {
  await withFolder(cache, async (dir) => {
    const earlier = join(dir, "package.tree");
    writeFileSync(earlier, packed);
    await pinnedFile({ ...pinnedTree(commit), earlier }, cache);
  });
}

/** The kept files of a locked commit, checked; fetched from its repository when this computer has none. */
export async function pinnedCommit(commit: PinnedCommit, cache: string): Promise<string> {
  const file = pinnedTree(commit);
  if (!existsSync(pinnedPath(file, cache)))
    await withFolder(cache, async (dir) => {
      const { files } = await readCommit(await fetchCommit(commit, dir), commit.revision, file.label);
      await keepTree(commit, packTree(files), cache);
    });
  return await pinnedFile(file, cache);
}

async function withFolder(cache: string, use: (dir: string) => Promise<void>): Promise<void> {
  mkdirSync(join(cache, "partial"), { recursive: true });
  const dir = mkdtempSync(join(cache, "partial", "tree-"));
  try {
    await use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Not every host gives a commit by its name; the version's tag is asked for then, and has to lead to that commit. */
async function fetchCommit({ url, version, revision }: PinnedCommit, dir: string): Promise<string> {
  const git = ["git", `--git-dir=${join(dir, "git")}`];
  //? Who reaches a private repository over SSH has told Git to write its https address anew.
  const env = { GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "https:ssh" };
  await execOrThrow([...git, "init", "--quiet", "--bare"], { echo: false });
  const said: string[] = [];
  for (const name of [revision, `refs/tags/${version}`, `refs/tags/v${version}`]) {
    const fetched = await exec([...git, "fetch", "--quiet", "--depth=1", "--no-tags", url, name], { echo: false, env });
    if (fetched.code !== 0) said.push(fetched.stderr.trim().split("\n").at(-1) ?? "");
    else if ((await exec([...git, "cat-file", "-e", `${revision}^{commit}`], { echo: false })).code === 0)
      return join(dir, "git");
    else said.push(`${name} is another commit than ${revision}, which was locked`);
  }
  throw new CliError(
    `${url} ${version} is not in the cache and could not be fetched: ${[...new Set(said)].filter(Boolean).join("; ")}`,
  );
}

const quoted = (path: string) => `"${path.replace(/["\\]/g, "\\$&")}"`;

/** A bare repository with one commit, which the version's tag names: what a package manager can clone. */
export async function makeRepository(dir: string, version: string, files: TreeFile[]): Promise<void> {
  const git = ["git", `--git-dir=${dir}`];
  mkdirSync(dir, { recursive: true });
  await execOrThrow([...git, "init", "--quiet", "--bare", "--initial-branch=main"], { echo: false });
  const stream = [
    "commit refs/heads/main\ncommitter akanjs <> 0 +0000\ndata 0\n\n",
    ...files.flatMap(({ path, mode, bytes }) => [
      `M ${mode} inline ${quoted(path)}\ndata ${bytes.length}\n`,
      bytes,
      "\n",
    ]),
    `\nreset refs/tags/${version}\nfrom refs/heads/main\n\n`,
  ].map((part) => (typeof part === "string" ? Buffer.from(part) : part));
  const { success, stderr } = Bun.spawnSync([...git, "fast-import", "--quiet"], { stdin: Buffer.concat(stream) });
  if (!success) throw new CliError(`${dir} could not be written: ${stderr.toString().trim()}`);
}
