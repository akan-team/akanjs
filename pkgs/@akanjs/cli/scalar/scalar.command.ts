import { command, formatOption, printReport, Sys } from "@akanjs/devkit/commandDecorators";
import { lowerlize } from "akanjs/common";

import { ScalarScript } from "./scalar.script";

export class ScalarCommand extends command("scalar", [ScalarScript], ({ public: target }) => ({
  createScalar: target({ desc: "Create a new scalar type (simple data model without DB)" })
    .arg("scalarName", String, { desc: "name of scalar" })
    .with(Sys)
    .option("format", String, formatOption("markdown", "o"))
    .exec(async function (scalarName, sys, format) {
      const name = lowerlize(scalarName.replace(/ /g, ""));
      const report = await this.scalarScript.createScalar(sys, name);
      printReport(report, format);
    }),
  removeScalar: target({ desc: "Remove a scalar type from an app or library", destructive: true })
    .arg("scalarName", String, { desc: "name of scalar" })
    .with(Sys)
    .exec(async function (scalarName, sys) {
      await this.scalarScript.removeScalar(sys, scalarName);
    }),
})) {}
