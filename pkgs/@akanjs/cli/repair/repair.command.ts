import { command, formatOption, Workspace } from "@akanjs/devkit/command";
import { RepairScript } from "./repair.script";

export class RepairCommand extends command("repair", [RepairScript], ({ public: target }) => ({
  repair: target({ desc: "Run a narrow Akan repair command and return a structured report" })
    .arg("kind", String, {
      desc: "generated, format, imports, lint, dictionary, or module-shape",
      enum: ["generated", "format", "imports", "lint", "dictionary", "module-shape"],
    })
    .with(Workspace)
    .option("format", String, formatOption("markdown", "o"))
    .option("app", String, {
      desc: "target app or library for generated/dictionary/module-shape repair",
      nullable: true,
    })
    .option("module", String, { desc: "target module for dictionary/module-shape repair", nullable: true })
    .option("target", String, {
      flag: "t",
      desc: "target app, library, or package for format/imports repair",
      nullable: true,
    })
    .option("reformat", Boolean, {
      desc: "with lint: also format the whole workspace once with bun fmt",
      default: false,
    })
    .exec(async function (kind, workspace, format, app, module, targetName, reformat) {
      await this.repairScript.repair(kind, { workspace, format, app, module, target: targetName, reformat });
    }),
})) {}
