import { type Module, script } from "@akanjs/devkit/command";
import { type CrudPageTarget, PageRunner } from "./page.runner";

export class PageScript extends script("page", [PageRunner]) {
  async assertNoCrudPage(module: Module, target: CrudPageTarget) {
    await this.pageRunner.assertNoCrudPage(module, target);
  }
  async createCrudPage(module: Module, target: CrudPageTarget) {
    await this.pageRunner.createCrudPage(module, target);
  }
}
