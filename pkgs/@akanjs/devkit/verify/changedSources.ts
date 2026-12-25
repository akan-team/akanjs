import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AkanChangedFile } from "@akanjs/language";
import { type ModuleRole, moduleRoleOf } from "akanjs/common/moduleConvention.ts";
import { GitRevision } from "../workspace/gitRevision";

export interface VerifiedApp {
  name: string;
  libs: string[];
}

/** The module files of one role on both sides of a change, by path, and the apps whose own or whose libs' changed. */
export interface ChangedSides {
  base: ReadonlyMap<string, string>;
  working: ReadonlyMap<string, string>;
  /** `owners` are the app's folder and those of the libs it uses: the app's first, then each lib after those it uses. */
  apps: { name: string; owners: string[] }[];
}

/** What a branch changed since it left the default branch, committed or not. */
export class ChangedSources {
  readonly files: AkanChangedFile[];
  readonly #root: string;
  readonly #git: GitRevision;
  readonly #sha: string;

  private constructor(root: string, git: GitRevision, sha: string, files: AkanChangedFile[]) {
    this.#root = root;
    this.#git = git;
    this.#sha = sha;
    this.files = files;
  }

  //? Null without the history to compare with: the lint gate has failed that run already and said how to fetch it.
  static async since(root: string): Promise<ChangedSources | null> {
    const git = new GitRevision(root);
    const { sha } = await git.forkPointOf(null, { strict: true });
    return sha ? new ChangedSources(root, git, sha, await git.changedFilesSince(sha)) : null;
  }

  /** One file on both sides; null unless both have it and it changed. */
  async textsOf(file: string): Promise<{ base: string; working: string } | null> {
    if (!this.files.some((changed) => changed.file === file && changed.change === "changed")) return null;
    const base = (await this.#git.filesAt(this.#sha, (listed) => listed === file, [file])).get(file);
    const working = await readFile(path.join(this.#root, file), "utf8").catch(() => null);
    return base === undefined || working === null ? null : { base, working };
  }

  /** Null where none of the apps' files of that role changed; no file is read for that answer. */
  async sidesOf(role: ModuleRole, apps: VerifiedApp[]): Promise<ChangedSides | null> {
    const changed = this.files.filter(({ file }) => moduleRoleOf(file) === role);
    const touched = apps
      .map(({ name, libs }) => ({ name, owners: [`apps/${name}`, ...libs.map((lib) => `libs/${lib}`)] }))
      .filter(({ owners }) => changed.some(({ file }) => owners.some((owner) => file.startsWith(`${owner}/`))));
    if (!touched.length) return null;
    const owners = [...new Set(touched.flatMap((app) => app.owners))];
    const base = await this.#git.filesAt(this.#sha, (file) => moduleRoleOf(file) === role, owners);
    const working = new Map(base);
    for (const { file, change } of changed) {
      const text = change === "removed" ? null : await readFile(path.join(this.#root, file), "utf8").catch(() => null);
      if (text === null) working.delete(file);
      else working.set(file, text);
    }
    return { base, working, apps: touched };
  }
}
