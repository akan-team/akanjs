import type { WorkspaceExecutor } from "../executors";
import { SubspaceClone } from "./subspaceClone";
import { type FileChange, type FileVersion, SubspaceFiles } from "./subspaceFiles";

export interface SubspaceIncomingCommit {
  sha: string;
  author: string;
  subject: string;
}

export interface SubspaceAnchor {
  /** Subspace commit that last carried a push, unchanged since. */
  commit: string | null;
  /** Commits the subspace gained since then — customer work that has never been in the workspace. */
  incoming: SubspaceIncomingCommit[];
}

export interface SubspaceKnownState extends SubspaceAnchor {
  hubSha: string | null;
  /** Workspace commit of the last push, where this checkout's history does not hold it. */
  missingHubSha: string | null;
  /** The branch no longer holds the last push as it was sent. */
  isRewritten: boolean;
  /**
   * What a shallow checkout lacks of its own history: `push`, whether it has the last push at all, or `since`, some of
   * the commits after it. Null where the customer has committed nothing that would need it.
   */
  missing: "push" | "since" | null;
}

export interface SubspacePending {
  /** All the customer did to the file since the state this checkout knows. */
  change: FileChange;
  /** What of it is left to bring: from `since`, the newest subspace commit whose version this checkout already took. */
  left: FileChange;
  since: string | null;
  ours: FileVersion;
}

interface SubspacePush {
  commit: string;
  hubSha: string | null;
  /** False when the commit is not what a push sent: amended, squashed into or moved onto other work. */
  isIntact: boolean;
}

export class SubspaceHistory {
  static readonly #commitName = /^[0-9a-f]{4,64}$/;

  readonly #workspace: WorkspaceExecutor;
  readonly #ref: string;

  constructor(workspace: WorkspaceExecutor, ref: string) {
    this.#workspace = workspace;
    this.#ref = ref;
  }

  async #git(args: string[]) {
    return await this.#workspace.spawn("git", args);
  }

  async tip() {
    return (await this.#git(["rev-parse", this.#ref])).trim();
  }

  async files() {
    return await SubspaceFiles.of(this.#workspace, this.#ref);
  }

  /** Whether the history of `revision` ends at a commit that has parents, as a shallow clone's does. */
  async isCut(revision = this.#ref) {
    if ((await this.#git(["rev-parse", "--is-shallow-repository"])).trim() !== "true") return false;
    const ends = (await this.#git(["rev-list", "--max-parents=0", revision, "--"])).split("\n").filter((end) => !!end);
    const commits = await Promise.all(ends.map(async (end) => await this.#git(["cat-file", "commit", end])));
    return commits.some((commit) => /^parent /m.test(commit.split("\n\n")[0] ?? ""));
  }

  async anchor(): Promise<SubspaceAnchor> {
    for (const commit of await this.#pushCommits())
      if ((await this.#readPush(commit)).isIntact) return { commit, incoming: await this.#incomingSince(commit) };
    return { commit: null, incoming: [] };
  }

  // A push made from a workspace commit this checkout lacks may have carried customer work it lacks too, so the last
  // push it knows is the start. With none known, the first one is: what stood before that was settled by it.
  // A shallow checkout cannot tell a push it lacks from one it has below its last commit, so it goes no further back.
  async knownState(): Promise<SubspaceKnownState> {
    const isCut = await this.isCut("HEAD");
    const pushes: SubspacePush[] = [];
    let known: SubspacePush | null = null;
    let unplaced: SubspacePush | null = null;
    for (const commit of await this.#pushCommits()) {
      const push = await this.#readPush(commit);
      pushes.push(push);
      if (unplaced || !push.isIntact || !push.hubSha) continue;
      if (await this.#isInCheckout(push.hubSha)) {
        known = push;
        break;
      }
      if (isCut) unplaced = push;
    }
    const [last] = pushes;
    const first = pushes.at(-1);
    const start = known ?? (first?.isIntact ? first : null);
    const incoming = await this.#incomingSince(start?.commit ?? null);
    const lacksSince = isCut && !!known?.hubSha && !(await this.#holdsAllSince(known.hubSha));
    return {
      commit: (unplaced ?? start)?.commit ?? null,
      hubSha: (unplaced ?? start)?.hubSha ?? null,
      incoming,
      missingHubSha: last?.isIntact && last !== known ? last.hubSha : null,
      isRewritten: !!last && !last.isIntact,
      missing: !incoming.length ? null : unplaced ? "push" : lacksSince ? "since" : null,
    };
  }

  async pendingSince(start: string | null, among?: (file: string) => boolean) {
    const none = new Map<string, string>();
    const [before, after, ours] = await Promise.all([
      start ? SubspaceFiles.of(this.#workspace, start) : none,
      this.files(),
      SubspaceFiles.of(this.#workspace, "HEAD"),
    ]);
    const differing = [...new Set([...before.keys(), ...after.keys()])]
      .filter((file) => file !== SubspaceClone.anchorFile && before.get(file) !== after.get(file))
      .filter((file) => !among || among(file))
      .sort();
    const changed: string[] = [];
    for (const file of differing)
      if (!start || !(await SubspaceFiles.differByStampAlone(this.#workspace, file, start, this.#ref)))
        changed.push(file);
    const pending = new Map<string, SubspacePending>();
    if (!changed.length) return { changed, pending };

    const hubSha = start ? (await this.#readPush(start)).hubSha : null;
    const [kept, steps] = await Promise.all([
      hubSha && (await this.#hasCommit(hubSha))
        ? SubspaceFiles.versions(this.#workspace, `${hubSha}..HEAD`, { ancestryPath: await this.isCut("HEAD") })
        : null,
      start ? SubspaceFiles.versions(this.#workspace, `${start}..${this.#ref}`, { firstParent: true }) : null,
    ]);
    for (const file of changed) {
      const mine = [ours.get(file), ...(kept?.get(file) ?? []).map(({ version }) => version)];
      const change = { before: before.get(file), after: after.get(file) };
      if (await this.#hasAny(mine, change)) continue;
      let taken = { commit: start, version: change.before };
      for (const step of steps?.get(file) ?? []) {
        if (step.version === change.after) continue;
        if (!(await this.#hasAny(mine, { before: change.before, after: step.version }))) continue;
        taken = step;
        break;
      }
      const left = { before: taken.version, after: change.after };
      pending.set(file, { change, left, since: taken.commit, ours: ours.get(file) });
    }
    return { changed, pending };
  }

  async #hasAny(mine: FileVersion[], change: FileChange) {
    if (mine.includes(change.after)) return true;
    for (const version of new Set(mine)) if (await SubspaceFiles.has(this.#workspace, version, change)) return true;
    return false;
  }

  /** Newest first. The file alone does not tell: a customer's formatter or merge may write it too. */
  async #pushCommits() {
    const log = await this.#git([
      "log",
      "--no-show-signature",
      "--format=%H%x09%s",
      this.#ref,
      "--",
      SubspaceClone.anchorFile,
    ]);
    return log
      .split("\n")
      .map((line) => line.split("\t"))
      .filter(([, subject]) => subject?.startsWith(SubspaceClone.syncSubjectPrefix))
      .map(([commit = ""]) => commit);
  }

  async #readPush(commit: string): Promise<SubspacePush> {
    const lost = { commit, hubSha: null, isIntact: false };
    const content = await this.#git(["show", `${commit}:${SubspaceClone.anchorFile}`]).catch(() => null);
    if (content === null) return lost;
    try {
      const { hubSha, contentHash } = JSON.parse(content) as { hubSha?: string; contentHash?: string };
      //? A push of an akan older than 4.0.1 left no hash, and is taken at its word.
      const isIntact =
        !contentHash ||
        contentHash === (await SubspaceFiles.digest(this.#workspace, commit, { except: SubspaceClone.anchorFile }));
      return { commit, hubSha: hubSha && SubspaceHistory.#commitName.test(hubSha) ? hubSha : null, isIntact };
    } catch {
      return lost;
    }
  }

  async #incomingSince(start: string | null) {
    const log = await this.#git([
      "log",
      "--no-show-signature",
      "--format=%H%x09%an%x09%s",
      start ? `${start}..${this.#ref}` : this.#ref,
      "--",
    ]);
    const incoming: SubspaceIncomingCommit[] = [];
    for (const line of log.split("\n").filter((entry) => !!entry.trim())) {
      const [sha = "", author = "", ...rest] = line.split("\t");
      const subject = rest.join("\t");
      if (subject.startsWith(SubspaceClone.syncSubjectPrefix) && (await this.#readPush(sha)).isIntact) continue;
      incoming.push({ sha: sha.slice(0, 12), author, subject });
    }
    return incoming;
  }

  /** Every commit since then descends from it, so none is older than it by a way that a shallow checkout cut off. */
  async #holdsAllSince(commit: string) {
    const count = async (...options: string[]) =>
      (await this.#git(["rev-list", "--count", ...options, `${commit}..HEAD`])).trim();
    return (await count()) === (await count("--ancestry-path"));
  }

  async #hasCommit(commit: string) {
    return await this.#git(["cat-file", "-e", `${commit}^{commit}`]).then(
      () => true,
      () => false,
    );
  }

  async #isInCheckout(commit: string) {
    return await this.#git(["merge-base", "--is-ancestor", commit, "HEAD"]).then(
      () => true,
      () => false,
    );
  }
}
