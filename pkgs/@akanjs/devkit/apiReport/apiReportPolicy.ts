import { readdir } from "node:fs/promises";
import path from "node:path";
import { GitRevision } from "../workspace/gitRevision";
import { ApiReport } from "./apiReport";
import { type ApiBreak, ApiReportDiff } from "./apiReportDiff";
import { ChangesetBump } from "./changesetBump";

export interface ApiPolicyVerdict {
  breaks: ApiBreak[];
  bumped: boolean;
  /** The version a release branch moves the package to, a minor or a major above the merge base's. */
  released: string | null;
}

export class ApiReportPolicy {
  readonly #root: string;
  readonly #reportDir: string;
  readonly #packageName: string;
  readonly #packageDir: string;
  readonly #git: GitRevision;

  constructor(root: string, reportDir: string, packageName: string, packageDir = path.join("pkgs", packageName)) {
    this.#root = root;
    this.#reportDir = reportDir;
    this.#packageName = packageName;
    this.#packageDir = packageDir;
    this.#git = new GitRevision(root);
  }

  get reportDir() {
    return this.#reportDir;
  }

  async readReports() {
    const dir = path.join(this.#root, this.#reportDir);
    const files = (await readdir(dir).catch(() => [] as string[])).filter((file) => file.endsWith(ApiReport.extension));
    const reports = new Map<string, string>();
    for (const file of files.sort(ApiReport.compare)) reports.set(file, await Bun.file(path.join(dir, file)).text());
    return reports;
  }

  async check(base: string): Promise<ApiPolicyVerdict | null> {
    if ((await this.#git.run(["rev-parse", "--verify", "--quiet", `${base}^{commit}`])) === null) return null;
    const mergeBase = (await this.#git.run(["merge-base", base, "HEAD"]))?.trim();
    if (!mergeBase) return null;
    const before = new Map<string, string>();
    const treeDir = this.#reportDir.split(path.sep).join("/");
    const listed = (await this.#git.run(["ls-tree", "--name-only", `${mergeBase}:${treeDir}`])) ?? "";
    for (const file of listed.split("\n").filter((name) => name.endsWith(ApiReport.extension)))
      before.set(file, (await this.#git.run(["show", `${mergeBase}:${treeDir}/${file}`])) ?? "");
    const breaks = ApiReportDiff.breaks(before, await this.readReports());
    if (!breaks.length) return { breaks, bumped: false, released: null };
    const added = [
      ...(
        (await this.#git.run([
          "diff",
          "--name-only",
          "--no-renames",
          "--diff-filter=A",
          mergeBase,
          "--",
          ".changeset",
        ])) ?? ""
      ).split("\n"),
      ...((await this.#git.run(["ls-files", "--others", "--exclude-standard", "--", ".changeset"])) ?? "").split("\n"),
    ].filter((file) => file.endsWith(".md") && !file.endsWith("README.md"));
    const bumps = await Promise.all(
      added.map(async (file) =>
        ChangesetBump.of(await Bun.file(path.join(this.#root, file)).text(), this.#packageName),
      ),
    );
    return {
      breaks,
      bumped: bumps.some((bump) => ChangesetBump.atLeast(bump, "minor")),
      released: await this.#released(mergeBase),
    };
  }

  //? `changeset version` deletes the changesets a release consumes, so on a release branch none is left to count: the
  //? version it wrote stands for them, and the changelog entry it wrote holds their upgrade notes.
  async #released(mergeBase: string): Promise<string | null> {
    const versionOf = (manifest: string | null) => {
      try {
        const version = (JSON.parse(manifest ?? "") as { version?: unknown }).version;
        return typeof version === "string" ? version : null;
      } catch {
        return null;
      }
    };
    const packageDir = this.#packageDir.split(path.sep).join("/");
    const before = versionOf(await this.#git.run(["show", `${mergeBase}:${packageDir}/package.json`]));
    const packagePath = path.join(this.#root, this.#packageDir);
    const after = versionOf(
      await Bun.file(path.join(packagePath, "package.json"))
        .text()
        .catch(() => null),
    );
    if (!before || !after || !ChangesetBump.atLeast(ChangesetBump.between(before, after), "minor")) return null;
    const changelog = await Bun.file(path.join(packagePath, "CHANGELOG.md"))
      .text()
      .catch(() => "");
    return changelog.split(/\r?\n/).includes(`## ${after}`) ? after : null;
  }
}
