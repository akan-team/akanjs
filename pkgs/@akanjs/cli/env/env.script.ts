import path from "node:path";
import { type App, script } from "@akanjs/devkit/commandDecorators";
import { SecretEnvDeclaration } from "@akanjs/devkit/transforms/secretEnvDeclaration";
import { SecretEnvFile, type SecretEnvFormat } from "@akanjs/devkit/transforms/secretEnvFile";
import { Logger } from "akanjs/common";

export class EnvScript extends script("env") {
  async secretEnv(
    app: App,
    {
      env,
      out,
      format = "k8s",
      name = `${app.name}-env`,
      force = false,
    }: { env?: string; out?: string; format?: SecretEnvFormat; name?: string; force?: boolean } = {},
  ) {
    const environment = env ?? (await app.getConfig()).baseDevEnv.env;
    const declared = await SecretEnvDeclaration.of(path.join(app.cwdPath, "env"), environment);
    if (!out) return Logger.rawLog(SecretEnvFile.listing(declared));
    const { variables } = declared;
    await SecretEnvFile.write(out, SecretEnvFile.render(format, variables, name), {
      workspaceRoot: app.workspace.workspaceRoot,
      force,
    });
    Logger.rawLog(
      `Wrote ${variables.length} secret env value${variables.length === 1 ? "" : "s"} of ${app.name} (${environment}) to ${out}, which this user alone can read. It holds the values themselves: hand it to the deployment, then delete it.`,
    );
    const unmoved = SecretEnvFile.unmovedNote(declared.unmoved);
    if (unmoved) Logger.rawLog(unmoved);
  }
}
