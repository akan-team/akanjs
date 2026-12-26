import path from "node:path";
import { EnvProfile } from "akanjs/server/lifecycle/envProfile";
import { SecretEnv } from "akanjs/server/lifecycle/secretEnv";
import type { App } from "../command";
import { ServerBundleSecrets } from "../mobile/serverBundleSecrets";
import { SecretEnvDeclaration, type SecretEnvDeclared } from "../transforms/secretEnvDeclaration";
import { SecretEnvFile } from "../transforms/secretEnvFile";
import { ServerEnvEvaluationError } from "../transforms/serverEnvEvaluationError";
import type { BuildServerEnv } from "./buildServerEnv";

export class SecretReport {
  readonly #app: App;
  readonly #serverEnv: BuildServerEnv;
  #secrets: SecretEnvDeclared = { variables: [], unmoved: [], moved: [] };

  constructor(app: App, serverEnv: BuildServerEnv) {
    this.#app = app;
    this.#serverEnv = serverEnv;
  }

  async declare(environment: string) {
    try {
      this.#secrets = await SecretEnvDeclaration.of(this.#serverEnv.dir, environment);
    } catch (error) {
      if (!(error instanceof ServerEnvEvaluationError)) throw error;
      throw new Error(
        `${error.message}\nA build leaves the secret values of the server env out of what it writes, and names the variables the server reads them from by loading the env file: with no variable of this shell first, then with them. Make the file load at that line, by setting the variable it reads there in this shell or giving it a fallback, and build again.`,
      );
    }
    //? Before any phase, and by the env's value alone: a search of the files written misses a short or a plain one.
    if (this.#secrets.unmoved.length)
      throw new Error(
        SecretEnvFile.unmovedStop(
          this.#app.name,
          environment,
          path
            .relative(this.#app.workspace.workspaceRoot, path.join(this.#serverEnv.dir, "env.server.ts"))
            .replaceAll("\\", "/"),
          this.#secrets.unmoved,
        ),
      );
  }

  async assertLeftOut() {
    if (!this.#secrets.moved.length) return;
    const { workspaceRoot } = this.#app.workspace;
    const note = await new ServerBundleSecrets(workspaceRoot, this.#app.cwdPath).assertImageClean(
      this.#app.dist.cwdPath,
      this.#secrets.moved,
    );
    if (note) this.#app.logger.warn(note);
  }

  //? Names and kinds alone: the image carries the list of what its deployment owes, never a value.
  list(): Record<string, string> {
    if (!this.#secrets.variables.length) return {};
    return { [SecretEnv.listKey]: SecretEnv.format(this.#secrets.variables) };
  }

  tell(environment: string) {
    const { variables } = this.#secrets;
    const { carried } = this.#serverEnv;
    const { logger, name } = this.#app;
    const names = variables.map((variable) => variable.name).join(", ");
    const count = `${variables.length} secret value${variables.length === 1 ? "" : "s"}`;
    if (carried.length)
      logger.info(
        `The server also carries the env ${carried.length === 1 ? "profile" : "profiles"} ${carried.join(", ")}: ${EnvProfile.key}=<name> starts it on env/env.server.${environment}.<name>.ts, which reads no secret value.`,
      );
    if (variables.length)
      logger.info(
        `The server reads ${count} from its process env when it starts, not from this build, and does not start while one is unset: ${names}. Set them where it is deployed; \`akan secret-env ${name} --env ${environment}\` lists them and writes them from the env file.`,
      );
  }
}
