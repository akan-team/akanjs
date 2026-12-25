import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { toError } from "akanjs/common";
import { AppExecutor, CommandExecutionError, type WorkspaceExecutor } from "../executors";
import { FileSys } from "../util/fileSys";
import { SlicePlanner } from "../workspace/slicePlanner";
import { SubspaceClone } from "./subspaceClone";
import type { SubspaceConfig, SubspaceDeclaration } from "./subspaceConfig";
import { SubspaceFiles } from "./subspaceFiles";
import {
  type SubspaceAnchor,
  SubspaceHistory,
  type SubspaceIncomingCommit,
  type SubspaceKnownState,
  type SubspacePending,
} from "./subspaceHistory";
import { SubspaceRefusal } from "./subspaceRefusal";

export type { SubspaceAnchor, SubspaceIncomingCommit };

export interface SubspaceStatus {
  name: string;
  branch: string;
  /** False when the subspace has no such branch: a push refuses it rather than creating it. */
  hasBranch: boolean;
  anchor: SubspaceAnchor;
  /** Slice paths where workspace and subspace disagree — what a push would change. */
  behindPaths: string[];
  /** Libraries the subspace edited on its own: the drift this mechanism exists to stop. */
  driftedLibs: string[];
}

export interface SubspaceDiffSection {
  files: string[];
  patch: string;
}

export interface SubspaceDiffResult {
  name: string;
  branch: string;
  /** What `akan subspace push` would change in the subspace, split so library changes are impossible to miss. */
  app: SubspaceDiffSection;
  libs: SubspaceDiffSection;
}

export interface SubspacePushResult {
  name: string;
  outcome: "pushed" | "skipped" | "refused";
  reason?: string;
  commit?: string;
  changedFiles: number;
  /** Workspace-root dependencies left out of this subspace's manifest, because its apps do not use them. */
  prunedDependencies?: string[];
  /** Files the customer changed that this checkout does not have so: what a refused push would undo, or this one did. */
  undone?: string[];
}

export interface SubspacePlan {
  name: string;
  repo: string;
  branch: string;
  branchRefusal: string | null;
  workspaceRefusal: string | null;
  apps: string[];
  /** Each library the slice carries, with the apps whose closure pulls it in. */
  libs: { name: string; apps: string[] }[];
  /** Tracked files under the slice's apps/ and libs/ directories. */
  files: number;
  /** Workspace-root entries a push copies into the subspace. */
  rootEntries: string[];
  excludedRootEntries: string[];
  /** Workspace-root entries never pushed: the subspace keeps its own copy, if it has one. */
  subspaceOwnedRootEntries: string[];
  prunedDependencies: string[];
  lockProblem: string | null;
  warnings: string[];
}

export interface SubspaceEnvUploadResult {
  name: string;
  /** The cloud workspace whose env archive was replaced: the subspace's own, never this workspace's. */
  workspaceId: string;
  host: string;
  outcome: "uploaded" | "cancelled";
  apps: string[];
  libs: string[];
  files: string[];
}

export interface SubspacePatch {
  path: string;
  files: string[];
}

export interface SubspacePullResult {
  name: string;
  applied: string[];
  /** Applied files where both sides changed the same lines: they carry conflict markers. */
  conflicts: string[];
  /** Files one side deleted and the other changed, left on disk as a patch: neither answer is git's to give. */
  undecided: SubspacePatch | null;
  /** Library hunks, left on disk as a patch instead of applied unless `adoptLibs` was passed. */
  libPatch: SubspacePatch | null;
  /** Files the customer changed that the workspace already has so, or had and changed again. */
  present: string[];
  ignored: string[];
  incoming: SubspaceIncomingCommit[];
}

// Push is a squashed snapshot, so no workspace history (or other customer's commit message) reaches a subspace;
// pull diffs against the last push received, so it is exactly the customer's own work.
export class Subspace {
  //* The declaration file before `akan.config.ts`: it names every customer's repo, so a push removes any copy of it.
  static readonly retiredConfigFile = "akan.subspace.ts";
  static readonly #retiredConfigRefusal = `${Subspace.retiredConfigFile} is no longer read: move it under \`subspace\` in akan.config.ts and delete it`;
  static readonly #loopbackRegistry = /https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(?::\d+)?/;

  #workspace: WorkspaceExecutor;
  #config: SubspaceConfig;
  #declaration: SubspaceDeclaration;

  constructor(workspace: WorkspaceExecutor, config: SubspaceConfig, declaration: SubspaceDeclaration) {
    this.#workspace = workspace;
    this.#config = config;
    this.#declaration = declaration;
  }

  get name() {
    return this.#declaration.name;
  }
  get apps() {
    return this.#declaration.apps;
  }
  get workspaceId() {
    return this.#declaration.workspaceId;
  }
  get #remote() {
    return `subspace-${this.#declaration.name}`;
  }

  #history(branch: string) {
    return new SubspaceHistory(this.#workspace, `refs/remotes/${this.#remote}/${branch}`);
  }

  async #git(args: string[]) {
    return await this.#workspace.spawn("git", args);
  }

  async branch() {
    return (await this.#git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  }

  async headSha() {
    return (await this.#git(["rev-parse", "--short", "HEAD"])).trim();
  }

  async fetch(branch: string) {
    const remotes = (await this.#git(["remote"])).split("\n").map((line) => line.trim());
    if (remotes.includes(this.#remote)) await this.#git(["remote", "set-url", this.#remote, this.#declaration.repo]);
    else await this.#git(["remote", "add", this.#remote, this.#declaration.repo]);
    try {
      await this.#git(["fetch", "--quiet", "--", this.#remote, branch]);
    } catch {
      //? A subspace that has never had this branch is not an error here — `push` refuses it by name.
      return false;
    }
    //? Git keeps a branch as short as an earlier `--depth` made it, and the last push may lie below its end.
    if (await this.#history(branch).isCut())
      await this.#git(["fetch", "--quiet", "--unshallow", "--", this.#remote, branch]);
    return true;
  }

  async anchor(branch: string): Promise<SubspaceAnchor> {
    return await this.#history(branch).anchor();
  }

  /** App and lib directories this subspace carries. Libraries come from each app's closure, never declared. */
  async slice() {
    const plans = await Promise.all(
      this.#declaration.apps.map(
        async (appName) => await new SlicePlanner(AppExecutor.from(this.#workspace, appName)).plan(),
      ),
    );
    const libs = [...new Set(plans.flatMap((plan) => plan.libs))].sort();
    const paths = [...this.#declaration.apps.map((app) => `apps/${app}`), ...libs.map((lib) => `libs/${lib}`)];
    return { plans, libs, paths };
  }

  /** What a push from `branch` would ship, worked out from this checkout alone: no fetch, no remote, no clone. */
  async plan(branch: string): Promise<SubspacePlan> {
    const workspaceRefusal = await this.#workspaceRefusal();
    const { plans, libs } = await this.slice();
    const rootFiles = plans[0]?.rootFiles ?? [];
    const present = new Set(SlicePlanner.rootEntriesOf(rootFiles));
    const owned = SubspaceClone.subspaceOwnedRootEntries;
    const excluded = this.#config.exclude.filter((entry) => !owned.includes(entry));
    const excludedTops = new Set(excluded.map((entry) => entry.replace(/\/+$/, "")));
    const libFiles = new Map(plans.flatMap((plan) => Object.entries(plan.libFiles)));
    const { pruned, warnings } = await SlicePlanner.pruneDependencies(
      this.#workspace,
      await this.#workspace.getPackageJson(),
      plans.flatMap((plan) => plan.requiredDependencies),
    );
    let branchRefusal: string | null = null;
    try {
      this.#config.assertPushable(branch);
    } catch (error) {
      branchRefusal = toError(error).message;
    }
    return {
      name: this.name,
      repo: this.#declaration.repo,
      branch,
      branchRefusal,
      workspaceRefusal,
      apps: [...this.#declaration.apps],
      libs: libs.map((lib) => ({
        name: lib,
        apps: plans.filter((plan) => plan.libs.includes(lib)).map((plan) => plan.app),
      })),
      files:
        plans.reduce((sum, plan) => sum + plan.appFiles.length, 0) +
        [...libFiles.values()].reduce((sum, files) => sum + files.length, 0),
      rootEntries: [...present]
        .filter((entry) => !excludedTops.has(entry) && !owned.includes(entry) && entry !== Subspace.retiredConfigFile)
        .sort((a, b) => a.localeCompare(b)),
      excludedRootEntries: excluded,
      subspaceOwnedRootEntries: owned.filter((entry) => present.has(entry)),
      prunedDependencies: pruned,
      lockProblem: await this.#headLockProblem(),
      warnings: [...new Set([...plans.flatMap((plan) => plan.warnings), ...warnings])],
    };
  }

  static planBlockers(plan: SubspacePlan) {
    return [plan.branchRefusal, plan.workspaceRefusal, plan.lockProblem].filter((reason): reason is string => !!reason);
  }

  async #retiredConfigLeft() {
    return await FileSys.fileExists(path.join(this.#workspace.workspaceRoot, Subspace.retiredConfigFile));
  }

  async #workspaceRefusal() {
    if (await this.#retiredConfigLeft()) return Subspace.#retiredConfigRefusal;
    return (await this.#workspace.hasChanges()) ? "workspace working tree is dirty" : null;
  }

  async #changedSliceFiles(ref: string, diffArgs: string[]) {
    const files = (await this.#git(["--literal-pathspecs", "diff", "--name-only", "-z", "--no-renames", ...diffArgs]))
      .split("\0")
      .filter((file) => !!file && !SubspaceClone.isSubspaceOwned(file));
    const kept = await Promise.all(
      files.map(async (file) => !(await SubspaceFiles.differByStampAlone(this.#workspace, file, ref, "HEAD"))),
    );
    return files.filter((_, index) => kept[index]);
  }

  async status(branch: string): Promise<SubspaceStatus> {
    const hasBranch = await this.fetch(branch);
    const [{ paths, libs }, anchor] = await Promise.all([
      this.slice(),
      hasBranch ? this.anchor(branch) : Promise.resolve<SubspaceAnchor>({ commit: null, incoming: [] }),
    ]);
    if (!hasBranch) return { name: this.name, branch, hasBranch, anchor, behindPaths: [], driftedLibs: [] };
    const ref = `${this.#remote}/${branch}`;
    const behindPaths = await this.#changedSliceFiles(ref, ["HEAD", ref, "--", ...paths]);
    const driftedLibs = libs.filter((lib) => behindPaths.some((file) => file.startsWith(`libs/${lib}/`)));
    return { name: this.name, branch, hasBranch, anchor, behindPaths, driftedLibs };
  }

  /** Direction is subspace → workspace, so the patch reads as what a push would apply rather than its inverse. */
  async diff(branch: string, filter?: string | null): Promise<SubspaceDiffResult> {
    if (!(await this.fetch(branch))) throw new Error(`Subspace "${this.name}" has no branch "${branch}"`);
    const { libs, paths } = await this.slice();
    const libPaths = libs.map((lib) => `libs/${lib}`);
    const appPaths = paths.filter((entry) => !libPaths.includes(entry));
    const [app, libSection] = await Promise.all([
      this.#diffSection(branch, appPaths, filter),
      this.#diffSection(branch, libPaths, filter),
    ]);
    return { name: this.name, branch, app, libs: libSection };
  }

  async #diffSection(branch: string, paths: string[], filter?: string | null): Promise<SubspaceDiffSection> {
    const scoped = filter ? paths.filter((entry) => entry.startsWith(filter) || filter.startsWith(entry)) : paths;
    if (!scoped.length) return { files: [], patch: "" };
    const from = `${this.#remote}/${branch}`;
    const files = await this.#changedSliceFiles(from, [from, "HEAD", "--", ...(filter ? [filter] : scoped)]);
    if (!files.length) return { files: [], patch: "" };
    //? argv, not a shell: a route path such as `page/(docs)/…` would need quoting through one.
    const patch = await this.#git([
      ...["-c", "core.quotePath=false", "--literal-pathspecs"],
      ...["diff", "--no-color", from, "HEAD", "--", ...files],
    ]);
    return { files, patch };
  }

  // A lock written against a local registry (verdaccio) resolves on this machine alone: every install of it fails.
  static #loopbackRegistryProblem(lock: string | null) {
    const registry = lock?.match(Subspace.#loopbackRegistry)?.[0];
    return registry
      ? `bun.lock resolves packages from ${registry}, a registry only this machine reaches; reinstall from a public registry and commit that lock first`
      : null;
  }

  async #headLockProblem() {
    return Subspace.#loopbackRegistryProblem(await this.#git(["show", "HEAD:bun.lock"]).catch(() => null));
  }

  async push(
    branch: string,
    { verify = true, overwrite }: { verify?: boolean; overwrite?: string | null } = {},
  ): Promise<SubspacePushResult> {
    this.#config.assertPushable(branch);
    const refuse = (reason: string, changedFiles = 0): SubspacePushResult => ({
      name: this.name,
      outcome: "refused",
      reason,
      changedFiles,
    });
    const refusal = (await this.#workspaceRefusal()) ?? (await this.#headLockProblem());
    if (refusal) return refuse(refusal);
    if (!(await this.fetch(branch))) return refuse(`subspace has no branch "${branch}"`);

    const history = this.#history(branch);
    const tip = await history.tip();
    const clone = await SubspaceClone.open(this.#workspace, this.#declaration, branch);
    if ((await clone.tip()) !== tip) return refuse(SubspaceRefusal.movedOn);
    const { pruned } = await clone.applySlice(await this.slice(), {
      branch,
      sha: await this.headSha(),
      remove: [Subspace.retiredConfigFile, ...this.#config.exclude],
    });

    const changedFiles = await clone.changedFiles();
    if (!changedFiles)
      return {
        name: this.name,
        outcome: "skipped",
        reason: "already up to date",
        changedFiles: 0,
        prunedDependencies: pruned,
      };

    const known = await history.knownState();
    const undone = await this.#undoneBy(clone, history, known);
    const isWanted = SubspaceRefusal.isTip(overwrite, tip);
    if (!isWanted && (known.missing === "push" || (known.missing && undone.length)))
      return refuse(SubspaceRefusal.untold({ tip, overwrite }), changedFiles);
    if (!isWanted && undone.length) {
      const byHand = undone.filter((file) => !this.#isPulled(file));
      const reason = SubspaceRefusal.undoing({ name: this.name, known, undone, byHand, tip, overwrite });
      return { ...refuse(reason, changedFiles), undone };
    }

    if (verify) {
      const failure = await clone.verify();
      if (failure) return refuse(failure, changedFiles);
    }
    //? Rechecked on the clone: the verifying `bun install` may resolve packages from this machine's registry into it.
    const lockProblem = Subspace.#loopbackRegistryProblem(await clone.lock());
    if (lockProblem) return refuse(lockProblem, changedFiles);
    const commit = await clone.commit(branch, await this.headSha());
    if (!commit) return refuse(SubspaceRefusal.movedOn, changedFiles);
    return {
      name: this.name,
      outcome: "pushed",
      commit,
      changedFiles,
      prunedDependencies: pruned,
      ...(undone.length ? { undone } : {}),
    };
  }

  async #undoneBy(clone: SubspaceClone, history: SubspaceHistory, known: SubspaceKnownState) {
    if (!known.incoming.length) return [];
    const [theirs, staged] = await Promise.all([history.files(), clone.stagedFiles()]);
    //* The retired declaration names every customer's repo, so no copy of it stays, whoever committed it.
    const isReplaced = (file: string) => file !== Subspace.retiredConfigFile && theirs.get(file) !== staged.get(file);
    const undone: string[] = [];
    for (const [file, { change }] of (await history.pendingSince(known.commit, isReplaced)).pending)
      if (!(await clone.keeps(staged.get(file), change))) undone.push(file);
    return undone;
  }

  #isPulled(file: string) {
    if (SubspaceClone.isSubspaceOwned(file)) return false;
    return file.startsWith("libs/") || this.#declaration.apps.some((app) => file.startsWith(`apps/${app}/`));
  }

  async pull(branch: string, { adoptLibs = false }: { adoptLibs?: boolean } = {}): Promise<SubspacePullResult> {
    if (await this.#retiredConfigLeft()) throw new Error(Subspace.#retiredConfigRefusal);
    if (!(await this.fetch(branch))) throw new Error(`Subspace "${this.name}" has no branch "${branch}"`);
    const unmerged = await this.#unmergedFiles();
    if (unmerged.length)
      throw new Error(`Settle the conflicts in the working tree and commit first: ${unmerged.join(", ")}`);
    const history = this.#history(branch);
    const { commit, incoming } = await history.anchor();
    if (!commit)
      throw new Error(
        (await history.knownState()).isRewritten
          ? `Subspace "${this.name}" holds no push as it was sent: its branch was rewritten. Compare with \`akan subspace diff ${this.name}\` and carry the changes over by hand`
          : `Subspace "${this.name}" carries no ${SubspaceClone.anchorFile} — it has never received a push`,
      );
    const result = { name: this.name, conflicts: [], undecided: null, libPatch: null, incoming };
    if (!incoming.length) return { ...result, applied: [], present: [], ignored: [] };

    const { changed, pending } = await history.pendingSince(commit);
    const files = [...pending.keys()];
    const pulled = files.filter((file) => this.#isPulled(file));
    const wanted = adoptLibs ? pulled : pulled.filter((file) => !file.startsWith("libs/"));
    const range = { start: commit, tip: await history.tip() };
    const save = async (chosen: string[], label: string) => await this.#savePatch(pending, chosen, range, label);

    const applied = wanted.filter((file) => {
      const found = pending.get(file);
      return !!found && SubspaceFiles.canMerge(found.ours, found.left);
    });
    const patch = await save(applied, "incoming");
    return {
      ...result,
      applied,
      conflicts: patch ? await this.#applyPatch(patch) : [],
      undecided: await save(
        wanted.filter((file) => !applied.includes(file)),
        "undecided",
      ),
      libPatch: await save(
        pulled.filter((file) => !wanted.includes(file)),
        "libs",
      ),
      present: changed.filter((file) => !pending.has(file)),
      ignored: files.filter((file) => !pulled.includes(file)),
    };
  }

  async #unmergedFiles() {
    const listed = await this.#git(["diff", "--name-only", "-z", "--diff-filter=U"]);
    return [...new Set(listed.split("\0").filter((file) => !!file))];
  }

  /** Left uncommitted in the workspace's working tree: a conflict is a normal 3-way conflict for a person. */
  async #applyPatch(patch: SubspacePatch) {
    try {
      await this.#git(["apply", "--3way", "--whitespace=nowarn", path.join(this.#workspace.workspaceRoot, patch.path)]);
      return [];
    } catch (error) {
      const conflicts = await this.#unmergedFiles();
      if (conflicts.length) return conflicts;
      const said = error instanceof CommandExecutionError ? error.stderr.trim() : toError(error).message;
      throw new Error(
        `Nothing was applied: the working tree has changes of its own where the customer's go. Commit or restore those files, and pull again.\n${said}\npatch: ${patch.path}`,
        { cause: error },
      );
    }
  }

  // Not applied by default: every subspace is pushed from the workspace, so one customer's lib edit would ship to all.
  async #savePatch(
    pending: Map<string, SubspacePending>,
    files: string[],
    { start, tip }: { start: string; tip: string },
    label: string,
  ) {
    if (!files.length) return null;
    const patch: SubspacePatch = { path: `.akan/subspace/${this.name}-${label}.patch`, files };
    const target = path.join(this.#workspace.workspaceRoot, patch.path);
    await mkdir(path.dirname(target), { recursive: true });
    const starts = Map.groupBy(files, (file) => pending.get(file)?.since ?? start);
    const parts: Uint8Array[] = [];
    for (const [since, chosen] of starts) {
      const part = `${target}.part`;
      //? `diff-tree`, since `diff` follows the person's own settings, and to a file, since a hunk need not be UTF-8.
      await this.#git([
        ...["--literal-pathspecs", "diff-tree", "-r", "-p", "--binary", "--full-index", "--no-renames"],
        ...[`--output=${part}`, since, tip, "--", ...chosen],
      ]);
      parts.push(await Bun.file(part).bytes());
      await rm(part, { force: true });
    }
    await Bun.write(target, Buffer.concat(parts));
    return patch;
  }
}
