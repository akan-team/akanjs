import { readdir } from "node:fs/promises";
import path from "node:path";
import { GitRevision } from "../workspace/gitRevision";
import { type ApiName, ApiNames } from "./apiNames";
import type { ApiNameUse } from "./apiNameUse";
import { ApiReport } from "./apiReport";
import { type ApiBreak, ApiReportDiff } from "./apiReportDiff";
import { ChangesetBump } from "./changesetBump";

export interface ApiPolicyVerdict {
  breaks: ApiBreak[];
  bumped: boolean;
  /** The reason an added changeset gives on its `API-compatible:` line, or null when an export was removed. */
  compatible: string | null;
  /** The upgrade note an added changeset gives on its `API-breaking:` line, which passes a removal under a patch. */
  breaking: string | null;
  /** The version a release branch moves the package to: a minor or a major, or a patch whose notes carry either line. */
  released: string | null;
}

export class ApiReportPolicy {
  static readonly #compatibleLine = /^\s*API-compatible:[ \t]+(\S.*?)\s*$/m;
  static readonly #breakingLine = /^\s*API-breaking:[ \t]+(\S.*?)\s*$/m;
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

  /** The exports the branch adds under a new name that no page explains and no `@internal` marks; null without a base. */
  async unexplainedSince(base: string, use: ApiNameUse): Promise<ApiName[] | null> {
    const mergeBase = await this.#mergeBaseOf(base);
    if (!mergeBase) return null;
    return new ApiNames(await this.readReports()).unexplained(use, new ApiNames(await this.#reportsAt(mergeBase)));
  }

  async check(base: string): Promise<ApiPolicyVerdict | null> {
    const mergeBase = await this.#mergeBaseOf(base);
    if (!mergeBase) return null;
    const before = await this.#reportsAt(mergeBase);
    const names = new ApiNames(before);
    const breaks = ApiReportDiff.breaks(before, await this.readReports()).filter(
      ({ kind, report, name }) => kind === "removed" || !names.isFree(report, name),
    );
    if (!breaks.length) return { breaks, bumped: false, compatible: null, breaking: null, released: null };
    const removes = breaks.some(({ kind }) => kind === "removed");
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
    const changesets = (
      await Promise.all(added.map(async (file) => await Bun.file(path.join(this.#root, file)).text()))
    ).flatMap((text) => {
      const bump = ChangesetBump.of(text, this.#packageName);
      return bump
        ? [{ bump, reason: ApiReportPolicy.#compatibleReasonOf(text), breaking: ApiReportPolicy.#breakingNoteOf(text) }]
        : [];
    });
    return {
      breaks,
      bumped: changesets.some(({ bump }) => ChangesetBump.atLeast(bump, "minor")),
      compatible: removes ? null : (changesets.find(({ reason }) => reason)?.reason ?? null),
      breaking: changesets.find(({ breaking }) => breaking)?.breaking ?? null,
      released: await this.#released(mergeBase, removes),
    };
  }

  async #mergeBaseOf(base: string) {
    if ((await this.#git.run(["rev-parse", "--verify", "--quiet", `${base}^{commit}`])) === null) return null;
    return (await this.#git.run(["merge-base", base, "HEAD"]))?.trim() || null;
  }

  async #reportsAt(revision: string) {
    const treeDir = this.#reportDir.split(path.sep).join("/");
    const listed = (await this.#git.run(["ls-tree", "--name-only", `${revision}:${treeDir}`])) ?? "";
    const reports = new Map<string, string>();
    for (const file of listed.split("\n").filter((name) => name.endsWith(ApiReport.extension)))
      reports.set(file, (await this.#git.run(["show", `${revision}:${treeDir}/${file}`])) ?? "");
    return reports;
  }

  static #compatibleReasonOf(text: string) {
    return ApiReportPolicy.#compatibleLine.exec(text)?.[1] ?? null;
  }

  static #breakingNoteOf(text: string) {
    return ApiReportPolicy.#breakingLine.exec(text)?.[1] ?? null;
  }

  //? `changeset version` deletes the changesets a release consumes, so on a release branch none is left to count: the
  //? version it wrote stands for them, and the changelog entry it wrote holds their upgrade notes.
  async #released(mergeBase: string, removes: boolean): Promise<string | null> {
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
    const bump = before && after ? ChangesetBump.between(before, after) : null;
    if (!after || !bump) return null;
    const changelog = await Bun.file(path.join(packagePath, "CHANGELOG.md"))
      .text()
      .catch(() => "");
    const lines = changelog.split(/\r?\n/);
    const start = lines.indexOf(`## ${after}`);
    if (start === -1) return null;
    if (ChangesetBump.atLeast(bump, "minor")) return after;
    const end = lines.findIndex((line, idx) => idx > start && line.startsWith("## "));
    const entry = lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
    if (ApiReportPolicy.#breakingNoteOf(entry)) return after;
    return !removes && ApiReportPolicy.#compatibleReasonOf(entry) ? after : null;
  }
}
