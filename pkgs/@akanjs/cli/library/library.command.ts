import { command, formatOption, Lib, Workspace } from "@akanjs/devkit/command";
import { LibraryScript } from "./library.script";

export class LibraryCommand extends command("library", [LibraryScript], ({ public: target }) => ({
  createLibrary: target({ desc: "Create a new shared library in the workspace" })
    .arg("libName", String, { desc: "name of library" })
    .with(Workspace)
    .exec(async function (libName, workspace) {
      await this.libraryScript.createLibrary(libName.toLowerCase().replace(/ /g, ""), workspace);
    }),
  removeLibrary: target({ desc: "Remove a library from the workspace", destructive: true })
    .with(Lib)
    .exec(async function (lib) {
      await this.libraryScript.removeLibrary(lib);
    }),
  syncLibrary: target({ desc: "Sync dependencies and configuration for a library" })
    .with(Lib)
    .exec(async function (lib) {
      await this.libraryScript.syncLibrary(lib);
    }),
  libraryStatus: target({
    desc: "Report whether each library still matches the source it was installed from",
    readOnly: true,
  })
    .with(Workspace)
    .option("format", String, formatOption("text"))
    .exec(async function (workspace, format) {
      await this.libraryScript.libraryStatus(workspace, format as "text" | "json");
    }),
  installLibrary: target({ desc: "Install pre-built library templates (shared, util, etc.)" })
    .arg("libName", String, { desc: "name of library" })
    .option("overwrite", Boolean, {
      desc: "replace a copy that was edited; its edits stay in git history alone",
      default: false,
    })
    .with(Workspace)
    .exec(async function (libName, overwrite, workspace) {
      await this.libraryScript.installLibrary(workspace, libName, { overwrite });
    }),
  updateLibrary: target({ desc: "Merge a newer release into an installed library, keeping the edits made to it" })
    .with(Lib)
    .option("to", String, { desc: "akanjs release to bring in; the installed akanjs when left out", nullable: true })
    .option("from", String, {
      desc: "akanjs release the copy is of, for a copy that carries no stamp",
      nullable: true,
    })
    .exec(async function (lib, to, from) {
      await this.libraryScript.updateLibrary(lib, { to, from });
    }),
})) {}
