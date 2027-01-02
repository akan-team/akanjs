import { type App, type Module, script, type Sys } from "@akanjs/devkit/command";
import { ModuleExecutor } from "@akanjs/devkit/executors";
import {
  createPassedPrimitiveReport,
  generatedFilesForSync,
  LibraryModules,
  ModuleExtension,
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

const standsAloneNote = (sys: Sys, name: string, lib: string) =>
  `libs/${lib} has a model ${name} too, but ${sys.name} uses nothing of that library, so this one stands alone. To extend the library's instead, import from @libs/${lib} first, then scaffold it again.`;

const extensionNotes = ({ sys, name }: Module, { libs, closedFor }: ModuleExtension) => {
  const from = libs.map((lib) => `libs/${lib}`).join(" and ");
  const signal = `lib/${name}/${name}.signal.ts`;
  return [
    `${name} extends the model of ${from}: its fields, queries, endpoints, texts and actions come along, so these files hold only what ${sys.name} adds.`,
    closedFor === null
      ? `The guards in ${signal} are the library's own, written out: a slice never takes them over by itself.`
      : `The guards of libs/${closedFor} could not be copied, so nothing reads or writes ${name} until ${signal} names some.`,
  ];
};

export class ModuleScript extends script("module", [ModuleRunner, PageScript]) {
  async createModuleTemplate(
    sys: Sys,
    name: string,
    { page = false }: { page?: boolean } = {},
  ): Promise<PrimitiveWriteReport> {
    const libraries = await LibraryModules.of(sys);
    NewName.assert(NewName.moduleProblem("module", name, await NewName.takenIn(sys, "module", name, libraries)));
    NewName.assert(await ScaffoldTarget.moduleProblem(sys, "module", name));
    const mod = ModuleExecutor.from(sys, name);
    const extended = libraries.extendedBy(name);
    const pages = page && sys.type === "app" ? { app: sys as App, basePath: null, single: false } : null;
    if (extended.length) return await this.#extendModule(mod, extended, { page: !!pages });
    if (pages) await this.pageScript.assertNoCrudPage(mod, pages);
    const files = await this.moduleRunner.createModuleTemplate(mod);
    if (pages) await this.pageScript.createCrudPage(mod, pages);
    await sys.scan({ refresh: true });
    const unusedLib = await LibraryModules.unusedHolderOf(sys, name, libraries.libs);
    const notes = [openReadsNote(name, files.signal.content), unusedLib && standsAloneNote(sys, name, unusedLib)];
    return createPassedPrimitiveReport({
      command: "create-module",
      changedFiles: moduleChangedFiles(sys, name, files),
      generatedFiles: generatedFilesForSync(sys, "Generated files were refreshed after module creation."),
      target: sys.name,
      notes: notes.flatMap((note) => note ?? []),
    });
  }
  async #extendModule(mod: Module, libs: readonly string[], { page }: { page: boolean }) {
    const { sys, name } = mod;
    if (page)
      throw new Error(
        `The pages show ${capitalize(name)}.Zone, View and Template of ${sys.name}, and a module that extends the one of libs/${libs.at(-1)} starts without them. Leave --page out.`,
      );
    const extension = await ModuleExtension.read(sys, name, libs);
    const files = await this.moduleRunner.extendModule(mod, extension);
    await sys.scan({ refresh: true });
    return createPassedPrimitiveReport({
      command: "create-module",
      changedFiles: moduleChangedFiles(sys, name, files),
      generatedFiles: generatedFilesForSync(sys, "Generated files were refreshed after module creation."),
      target: sys.name,
      notes: extensionNotes(mod, extension),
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
    const taken = await NewName.takenIn(sys, "service", name, await LibraryModules.of(sys));
    NewName.assert(NewName.moduleProblem("service", name, taken));
    NewName.assert(await ScaffoldTarget.moduleProblem(sys, "service", name));
    const service = ModuleExecutor.from(sys, `_${name}`);
    const files = await this.moduleRunner.createService(service, { endpoint });
    await sys.scan({ refresh: true });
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
