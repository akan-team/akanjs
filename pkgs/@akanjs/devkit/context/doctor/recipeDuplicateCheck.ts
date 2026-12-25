import path from "node:path";
import { LibExecutor, type WorkspaceExecutor } from "../../executors";
import { WorkspaceSourceFiles } from "../../quality/workspaceSourceFiles";
import { LibSource } from "../../workspace/libSource";
import type { AkanSysContext } from "../akanContext";
import { collectRecipeSources, findInlineRecipeDuplicates, scanRecipes } from "../recipeScanner";
import type { DoctorFindings } from "./doctorFindings";

export class RecipeDuplicateCheck {
  static async run(workspace: WorkspaceExecutor, systems: AkanSysContext[], findings: DoctorFindings) {
    //* Advisory only (warning): promoted to lint only if inline re-authoring actually recurs.
    for (const sys of systems) {
      const sources = await collectRecipeSources(path.join(workspace.workspaceRoot, sys.path, "ui"), "ui");
      if (sources.length === 0) continue;
      //? A library as it was installed is not the workspace's to mend, and its next release would conflict with the edit.
      if (sys.type === "lib" && (await new LibSource(LibExecutor.from(workspace, sys.name)).status()).drift === "clean")
        continue;
      const recipes = scanRecipes(sources);
      const sourceFiles = new WorkspaceSourceFiles(workspace.workspaceRoot);
      const files: { path: string; content: string }[] = [];
      for (const file of await sourceFiles.listAll([sys.path])) {
        if (!file.endsWith(".tsx") || /\/(\.akan|dist|v1)\//.test(`/${file}`) || /\.(test|spec)\.tsx$/.test(file))
          continue;
        files.push({
          path: path.join(workspace.workspaceRoot, file),
          content: await sourceFiles.text(file).catch(() => ""),
        });
      }
      const duplicates = findInlineRecipeDuplicates(recipes, files);
      if (duplicates.length === 0) continue;
      const preview = duplicates
        .slice(0, 3)
        .map(
          (duplicate) =>
            `${path.relative(workspace.workspaceRoot, duplicate.path).replaceAll(path.sep, "/")}:${duplicate.line}`,
        )
        .join(", ");
      findings.push({
        severity: "warning",
        code: "recipe-inline-duplicate",
        path: path.posix.join(sys.path, "ui/Recipe"),
        message: `${sys.name}: ${duplicates.length} inline className(s) re-author a recipe fingerprint (${preview}${duplicates.length > 3 ? ", …" : ""}) — consume the recipe instead.`,
      });
    }
  }
}
