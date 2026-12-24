import { command, Workspace } from "@akanjs/devkit/command";
import { AkanReleaseScript } from "./akanRelease.script";

export class MaintainerCommand extends command("maintainer", [AkanReleaseScript], ({ public: target }) => ({
  checkRelease: target({
    devOnly: true,
    readOnly: true,
    desc: "Check that this commit can be published to npm as a stable release: a clean and pushed tree that CI passed, no changeset left, one version npm does not have, and its changelog entry",
  })
    .with(Workspace)
    .exec(async function (workspace) {
      await this.akanReleaseScript.checkRelease(workspace);
    }),
})) {}
