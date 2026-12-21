import { command, formatOption, Module, ModuleOrService, printReport, Sys } from "@akanjs/devkit/command";
import { lowerlize } from "akanjs/common";

import { ModuleScript } from "./module.script";

export class ModuleCommand extends command("module", [ModuleScript], ({ public: target }) => ({
  createModule: target({ desc: "Create a new domain module (constant, service, signal, store, UI)" })
    .arg("moduleName", String, { desc: "name of module" })
    .with(Sys)
    .option("page", Boolean, { desc: "create page", default: false })
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (moduleName, sys, page, format) {
      const name = lowerlize(moduleName.replace(/ /g, ""));
      const report = await this.moduleScript.createModuleTemplate(sys, name, { page });
      printReport(report, format);
    }),
  removeModule: target({
    desc: "Remove a module, or a service module as <sys>:_<name>, from an app or library",
    destructive: true,
  })
    .with(ModuleOrService)
    .exec(async function (module) {
      await this.moduleScript.removeModule(module);
    }),
  createService: target({ desc: "Create a service module without database files" })
    .arg("serviceName", String, { desc: "name of service module" })
    .with(Sys)
    .option("endpoint", Boolean, {
      desc: "false writes only the service and its abstract, for a service no client calls (add a signal later for internal jobs)",
      default: true,
    })
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (serviceName, sys, endpoint, format) {
      const name = lowerlize(serviceName.replace(/ /g, "").replace(/^_+/, ""));
      const report = await this.moduleScript.createService(sys, name, { endpoint });
      printReport(report, format);
    }),
  createView: target({ desc: "Create a View component for a module (full page view)" })
    .with(Module)
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (module, format) {
      printReport(await this.moduleScript.createUi(module, "view"), format);
    }),
  createUnit: target({ desc: "Create a Unit component for a module (list/card item)" })
    .with(Module)
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (module, format) {
      printReport(await this.moduleScript.createUi(module, "unit"), format);
    }),
  createTemplate: target({ desc: "Create a Template component for a module (form)" })
    .with(Module)
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (module, format) {
      printReport(await this.moduleScript.createUi(module, "template"), format);
    }),
})) {}
