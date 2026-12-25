import { readFile } from "node:fs/promises";
import path from "node:path";
import { capitalize } from "akanjs/common/capitalize";
import { moduleRoleOf } from "akanjs/common/moduleConvention";
import { GitRevision } from "../workspace/gitRevision";
import { type StoredFieldChange, StoredFields } from "./storedFields";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

export interface VerifiedApp {
  name: string;
  libs: string[];
}

/** Names the stored fields a change renames, retypes or newly requires while it carries no migration for an app. */
export class VerifyMigrations {
  static readonly code = "akan.migration.missing";

  static async found(root: string, apps: VerifiedApp[]): Promise<VerifyDiagnostic[]> {
    const git = new GitRevision(root);
    //? Without the history to compare with, the lint gate has failed this run already and said how to fetch it.
    const forkPoint = apps.length ? await git.forkPointOf(null, { strict: true }) : null;
    if (!forkPoint?.sha) return [];
    const changed = await git.changedFilesSince(forkPoint.sha);
    const constants = changed.filter(({ file }) => moduleRoleOf(file) === "constant");
    if (!constants.length) return [];
    const isMigrated = ({ name }: VerifiedApp) =>
      changed.some(({ file, change }) => change === "added" && file.startsWith(`apps/${name}/script/migration/`));
    const owing = apps
      .filter((app) => !isMigrated(app))
      .map(({ name, libs }) => ({ name, owners: [`apps/${name}`, ...libs.map((lib) => `libs/${lib}`)] }))
      .filter(({ owners }) => constants.some(({ file }) => owners.some((owner) => file.startsWith(`${owner}/`))));
    if (!owing.length) return [];

    const owners = [...new Set(owing.flatMap((app) => app.owners))];
    const base = await git.filesAt(forkPoint.sha, (file) => moduleRoleOf(file) === "constant", owners);
    const working = new Map(base);
    for (const { file, change } of constants) {
      const text = change === "removed" ? null : await readFile(path.join(root, file), "utf8").catch(() => null);
      if (text === null) working.delete(file);
      else working.set(file, text);
    }
    return VerifyMigrations.between(base, working, owing);
  }

  /** `base` and `working` hold the constant files of each side; an app's owners are its folder and its libraries'. */
  static between(
    base: ReadonlyMap<string, string>,
    working: ReadonlyMap<string, string>,
    apps: { name: string; owners: string[] }[],
  ): VerifyDiagnostic[] {
    const before = new StoredFields(base);
    const after = new StoredFields(working, before);
    const found = new Map<string, { changes: StoredFieldChange[]; apps: Set<string> }>();
    for (const app of apps)
      for (const change of StoredFields.changesBetween(before, after, app.owners)) {
        const one = change.kind === "required" ? (change.was ?? "") : change.field;
        const key = [change.kind, change.file, change.holder, one].join("\n");
        const entry = found.get(key) ?? { changes: [], apps: new Set() };
        if (!entry.changes.some(({ field }) => field === change.field)) entry.changes.push(change);
        entry.apps.add(app.name);
        found.set(key, entry);
      }
    return [...found.values()].map((entry) => VerifyMigrations.#diagnosticOf(entry.changes, [...entry.apps]));
  }

  static #diagnosticOf(changes: StoredFieldChange[], apps: string[]): VerifyDiagnostic {
    const [first] = changes as [StoredFieldChange];
    const { message, name, orElse } = VerifyMigrations.#textOf(first, changes);
    const [app, ...others] = apps;
    return {
      step: "lint",
      file: first.file,
      line: first.line,
      col: 0,
      code: VerifyMigrations.code,
      severity: "warning",
      message,
      fix: `${orElse}akan create-migration ${name} ${app}${VerifyMigrations.#alsoFor(others)}`,
    };
  }

  static #alsoFor(apps: string[]) {
    if (!apps.length) return "";
    return apps.length > 2 ? ` (and ${apps.length} more apps)` : ` (and ${apps.join(", ")})`;
  }

  static #textOf(first: StoredFieldChange, changes: StoredFieldChange[]) {
    const { holder, field, type, was, rows } = first;
    const at = rows.every((row) => row === holder) ? "" : ` (in ${rows.slice(0, 2).join(", ")})`;
    if (first.kind === "renamed")
      return {
        message: `${holder}.${was} is gone and ${field} is new${at}: stored rows keep the old name`,
        name: `rename${holder}${capitalize(was ?? "")}`,
        orElse: "if renamed, ",
      };
    if (first.kind === "retyped")
      return {
        message: `${holder}.${field} was ${was} and is ${type}${at}: stored rows hold the old type`,
        name: `convert${holder}${capitalize(field)}`,
        orElse: "",
      };
    const names = changes.map((change) => change.field);
    const listed = names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ");
    const are = names.length > 1 ? "are" : "is";
    return {
      message: was
        ? `${holder}.${listed} ${names.length > 1 ? "were" : "was"} optional and ${are} required${at}: stored rows may have none`
        : `${holder}.${listed} ${are} new and required${at}: stored rows have none`,
      name: names.length > 1 ? `fill${holder}` : `fill${holder}${capitalize(field)}`,
      orElse: "a default, .optional() or ",
    };
  }
}
