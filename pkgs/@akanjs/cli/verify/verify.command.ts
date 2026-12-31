import { command, formatOption, Workspace } from "@akanjs/devkit/command";
import { VerifyScript } from "./verify.script";

const listOf = (value: string | null) =>
  (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

export class VerifyCommand extends command("verify", [VerifyScript], ({ public: target }) => ({
  verify: target({
    needsInstall: true,
    desc: "Sync, lint, typecheck, check the server and build what changed, in one run, and print only what failed",
    stdio: true,
  })
    .arg("targets", String, {
      desc: "apps, libraries or packages to verify, space- or comma-separated (default: whatever git reports as changed)",
      multiple: true,
    })
    .option("files", String, {
      flag: "F",
      desc: "verify these files only, comma-separated, instead of the git changes",
      nullable: true,
    })
    .option("lintOnly", Boolean, {
      flag: "l",
      desc: "lint only: skip sync, typecheck, build and the server and SSR checks",
      default: false,
    })
    .option("build", Boolean, { flag: "b", desc: "build the changed apps once lint and typecheck pass", default: true })
    .option("max", Number, { flag: "m", desc: "diagnostic lines to print, 0 for all", default: 20 })
    .option("format", String, formatOption("text", "f"))
    .option("comments", Boolean, {
      flag: "c",
      desc: "list every comment added since the last commit, an earlier run's included",
      default: false,
    })
    .with(Workspace)
    .exec(async function (targets, files, lintOnly, build, max, format, comments, workspace) {
      await this.verifyScript.verify(workspace, targets, {
        files: listOf(files),
        lintOnly,
        build,
        max,
        format: format === "json" ? "json" : "text",
        comments,
      });
    }),
})) {}
