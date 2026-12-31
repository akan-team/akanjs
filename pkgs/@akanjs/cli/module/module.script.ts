import { type App, type Module, script, type Sys } from "@akanjs/devkit/command";
import { ModuleExecutor } from "@akanjs/devkit/executors";
import {
  createPassedPrimitiveReport,
  generatedFilesForSync,
  NewName,
  openReadsNote,
  type PrimitiveWriteReport,
  ScaffoldTarget,
  sourceFile,
  type UiSurface,
} from "@akanjs/devkit/workflow";
import { capitalize } from "akanjs/common";

import { PageScript } from "../page/page.script";
import { ModuleRunner } from "./module.runner";

type CreatedFileMap = Record<string, { filename: string; content: string }>;

const moduleChangedFiles = (sys: Sys, moduleName: string, files: CreatedFileMap) =>
  Object.values(files).map((file) =>
    sourceFile(sys, `lib/${moduleName}/${file.filename}`, "create", "Module source file was created."),
  );

export class ModuleScript extends script("module", [ModuleRunner, PageScript]) {
  async createModuleTemplate(
    sys: Sys,
    name: string,
    { page = false }: { page?: boolean } = {},
  ): Promise<PrimitiveWriteReport> {
    NewName.assert(NewName.moduleProblem("module", name, await NewName.takenIn(sys, "module", name)));
    NewName.assert(await ScaffoldTarget.moduleProblem(sys, "module", name));
    const mod = ModuleExecutor.from(sys, name);
    const pages = page && sys.type === "app" ? { app: sys as App, basePath: null, single: false } : null;
    if (pages) await this.pageScript.assertNoCrudPage(mod, pages);
    const files = await this.moduleRunner.createModuleTemplate(mod);
    if (pages) await this.pageScript.createCrudPage(mod, pages);
    await sys.scan();
    const note = openReadsNote(name, files.signal.content);
    return createPassedPrimitiveReport({
      command: "create-module",
      changedFiles: moduleChangedFiles(sys, name, files),
      generatedFiles: generatedFilesForSync(sys, "Generated files were refreshed after module creation."),
      target: sys.name,
      notes: note ? [note] : [],
    });
  }
  async removeModule(mod: Module) {
    await this.moduleRunner.removeModule(mod);
  }
  async createService(
    sys: Sys,
    name: string,
    { endpoint = true }: { endpoint?: boolean } = {},
  ): Promise<PrimitiveWriteReport> {
    NewName.assert(NewName.moduleProblem("service", name, await NewName.takenIn(sys, "service", name)));
    NewName.assert(await ScaffoldTarget.moduleProblem(sys, "service", name));
    const service = ModuleExecutor.from(sys, `_${name}`);
    const files = await this.moduleRunner.createService(service, { endpoint });
    await sys.scan();
    return createPassedPrimitiveReport({
      command: "create-service",
      changedFiles: moduleChangedFiles(sys, `_${name}`, files),
      generatedFiles: generatedFilesForSync(sys, "Generated files were refreshed after service creation."),
      target: sys.name,
    });
  }
  async createUi(mod: Module, type: UiSurface): Promise<PrimitiveWriteReport> {
    const { component } = await this.moduleRunner.createComponentTemplate(mod, type);
    return createPassedPrimitiveReport({
      command: `create-${type}`,
      changedFiles: [
        sourceFile(
          mod.sys,
          `lib/${mod.name}/${component.filename}`,
          "create",
          `${capitalize(type)} UI source was created.`,
        ),
      ],
      target: mod.sys.name,
    });
  }
}
