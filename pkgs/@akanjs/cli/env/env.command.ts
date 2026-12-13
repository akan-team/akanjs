import { App, command } from "@akanjs/devkit/commandDecorators";
import { MOBILE_ENVS } from "@akanjs/devkit/mobile";
import { SecretEnvFile } from "@akanjs/devkit/transforms/secretEnvFile";
import { EnvScript } from "./env.script";

export class EnvCommand extends command("env", [EnvScript], ({ public: target }) => ({
  secretEnv: target({
    desc: "List the environment variables a build of the app reads its server env secrets from, or write them to a file for its deployment",
    readOnly: ({ out }) => !out,
  })
    .with(App)
    .option("env", String, {
      enum: MOBILE_ENVS,
      desc: "environment whose server env is read (default: AKAN_PUBLIC_ENV of the shell, else of the workspace .env)",
      nullable: true,
    })
    .option("out", String, {
      desc: "write the values from the env file to this path, for this user alone to read; without it only names print",
      nullable: true,
    })
    .option("format", String, {
      enum: SecretEnvFile.formats,
      desc: "--out as a Kubernetes Secret manifest (k8s) or as NAME=value lines (dotenv)",
      default: "k8s",
    })
    .option("name", String, { desc: "metadata.name of the k8s Secret (default: <app>-env)", nullable: true })
    .option("force", Boolean, { flag: "F", desc: "replace the --out file when it exists", default: false })
    .exec(async function (app, env, out, format, name, force) {
      await this.envScript.secretEnv(app, {
        env: env ?? undefined,
        out: out ?? undefined,
        format: format as (typeof SecretEnvFile.formats)[number],
        name: name ?? undefined,
        force,
      });
    }),
})) {}
