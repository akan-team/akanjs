import { type App, type Module, runner } from "@akanjs/devkit/command";

export interface CrudPageTarget {
  app: App;
  basePath: string | null;
  single: boolean;
}

export class PageRunner extends runner("page") {
  async assertNoCrudPage(module: Module, target: CrudPageTarget) {
    await target.app.assertTemplateFree(PageRunner.#templateOf(module, target));
  }
  async createCrudPage(module: Module, target: CrudPageTarget) {
    await target.app.applyTemplate(PageRunner.#templateOf(module, target));
  }
  static #templateOf(module: Module, { app, basePath, single }: CrudPageTarget) {
    return {
      basePath: basePath ?? `page/(${app.name})/(public)/${module.name}`,
      template: single ? "crudSinglePage" : "crudPages",
      dict: {
        model: module.name,
        appName: module.sys.name,
        clientPath: `@${module.sys.type}s/${module.sys.name}/client`,
      },
    };
  }
}
