import type { DatabaseMode } from "@akanjs/devkit/akanConfig";
import { App, type CommandBuilderContext, command, Workspace } from "@akanjs/devkit/commandDecorators";
import { DbScript } from "./db.script";

type DbBuilderContext = CommandBuilderContext<[typeof DbScript]>;

const databaseTargets = ({ public: target }: DbBuilderContext) => ({
  dbup: target({ desc: "Start local database services for a database mode", readOnly: true })
    .with(Workspace)
    .option("mode", String, {
      desc: "database mode; left out, every mode the workspace's apps declare",
      enum: ["single", "multiple", "cluster"],
      nullable: true,
    })
    .exec(async function (workspace, mode) {
      await this.dbScript.dbupDeclared(workspace, mode as DatabaseMode | null);
    }),
  dbExport: target({ desc: "Write every model table of an app to one NDJSON file each" })
    .with(App)
    .option("dir", String, { desc: "directory under the workspace to write", default: "local/transfer" })
    .exec(async function (app, dir) {
      await this.dbScript.transferDatabase(app, "export", dir);
    }),
  dbImport: target({ desc: "Read files db-export wrote into an app's database, in the mode the shell names" })
    .with(App)
    .option("dir", String, { desc: "directory under the workspace to read", default: "local/transfer" })
    .exec(async function (app, dir) {
      await this.dbScript.transferDatabase(app, "import", dir);
    }),
  dbdown: target({ desc: "Stop local database services", readOnly: true })
    .with(Workspace)
    .exec(async function (workspace) {
      await this.dbScript.dbdown(workspace);
    }),
});

export class DbCommand extends command("db", [DbScript], (context) => ({
  ...databaseTargets(context),
})) {}
