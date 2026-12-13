import { readdir } from "node:fs/promises";
import path from "node:path";
import { GitRevision } from "../workspace/gitRevision";
import { ApiReport } from "./apiReport";
import { type ApiBreak, ApiReportDiff } from "./apiReportDiff";
import { ChangesetBump } from "./changesetBump";

export interface ApiPolicyVerdict {
  breaks: ApiBreak[];
  bumped: boolean;
}

export class ApiReportPolicy {
  readonly #root: string;
  readonly #reportDir: string;
  readonly #packageName: string;
  readonly #git: GitRevision;

  constructor(root: string, reportDir: string, packageName: string) {
    this.#root = root;
    this.#reportDir = reportDir;
    this.#packageName = packageName;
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
    if (!breaks.length) return { breaks, bumped: false };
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
    return { breaks, bumped: bumps.some((bump) => ChangesetBump.atLeast(bump, "minor")) };
  }
}
