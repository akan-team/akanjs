import path from "node:path";
import { moduleFolderOf } from "akanjs/common";
import type { Sys, Workspace } from "../command";
import { ModuleLayout } from "../workspace/moduleLayout";
import { getSysRoot } from "./modulePaths";
import type { NewModuleKind } from "./newName";

const generatedIndexes = new Set(["index.ts", "index.tsx"]);

export class ScaffoldTarget {
  static async moduleProblem(sys: Sys, kind: NewModuleKind, name: string) {
    const folder = `lib/${moduleFolderOf(kind === "module" ? "database" : kind, name)}`;
    const { files, dirs } = await ModuleLayout.entriesOf(path.join(sys.cwdPath, folder));
    const held = [...files.filter((file) => !generatedIndexes.has(file)), ...dirs.map((dir) => `${dir}/`)];
    return ScaffoldTarget.#refusal(`create-${kind}`, `${getSysRoot(sys)}/${folder}`, held);
  }

  static async sysProblem(workspace: Workspace, type: "app" | "lib", name: string) {
    const folder = `${type}s/${name}`;
    const { files, dirs } = await ModuleLayout.entriesOf(path.join(workspace.cwdPath, folder));
    const refusal = ScaffoldTarget.#refusal(type === "app" ? "create-application" : "create-library", folder, [
      ...dirs.map((dir) => `${dir}/`),
      ...files,
    ]);
    return refusal && dirs.includes("env") ? `${refusal} Copy env/ first: git ignores its env files.` : refusal;
  }

  static #refusal(command: string, folder: string, held: readonly string[]) {
    if (!held.length) return null;
    return `${folder} already holds ${ScaffoldTarget.#listOf(held)}, and ${command} overwrites nothing. Edit what is there, or remove the folder first to scaffold it again.`;
  }

  static #listOf(names: readonly string[]) {
    const shown = names.slice(0, 5);
    return names.length > shown.length
      ? `${shown.join(", ")} and ${names.length - shown.length} more`
      : shown.join(", ");
  }
}
