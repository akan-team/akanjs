import { capitalize } from "akanjs/common";
import type { ChangedSources, VerifiedApp } from "./changedSources";
import { type StoredFieldChange, StoredFields } from "./storedFields";
import type { VerifyDiagnostic } from "./verifyDiagnostics";

/** Names the stored fields a change renames, retypes, takes values from or newly requires with no migration for an app. */
export class VerifyMigrations {
  static readonly code = "akan.migration.missing";

  static async found(sources: ChangedSources, apps: VerifiedApp[]): Promise<VerifyDiagnostic[]> {
    const isMigrated = ({ name }: VerifiedApp) =>
      sources.files.some(({ file, change }) => change === "added" && file.startsWith(`apps/${name}/script/migration/`));
    const sides = await sources.sidesOf(
      "constant",
      apps.filter((app) => !isMigrated(app)),
    );
    if (!sides) return [];
    const before = new StoredFields(sides.base);
    const after = new StoredFields(sides.working, before);
    const found = new Map<string, { changes: StoredFieldChange[]; apps: Set<string> }>();
    for (const app of sides.apps)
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
    if (first.kind === "narrowed")
      return {
        message: `${holder}.${field} no longer takes ${was}${at}: a stored row that holds it cannot be saved again`,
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
