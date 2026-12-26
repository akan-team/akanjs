import path from "node:path";
import { FileSys } from "../util/fileSys";

interface EnvOwner {
  type: "app" | "lib";
  name: string;
  cwdPath: string;
}

/** `env/env.server.type.ts`, which sync writes and git ignores: what a person put there has no other copy. */
export class LibEnvFile {
  static readonly #fileName = "env.server.type.ts";
  static readonly #header = /^\/\/ akan sync writes this file[^\n]*\n/;
  //? Without white space, quotes and commas, so a formatter's version of it, and every older sync's, still counts as sync's.
  static readonly #generated =
    /^(?:import\{envas[\w-]+Option\}from@(?:libs\/)?[\w-]+\/server|import\{(?:getEnv|baseEnv)\}from@?akanjs\/base)*exportconstlibEnv=\{(?:\.\.\.(?:[\w-]+Option|getEnv\(\)|baseEnv))*\}$/;

  static isGenerated(text: string) {
    const code = text.replaceAll("\r\n", "\n").trimStart().replace(LibEnvFile.#header, "");
    return LibEnvFile.#generated.test(code.replace(/[\s;,'"]/g, ""));
  }

  static async assertUnedited({ type, name, cwdPath }: EnvOwner) {
    const file = path.join(cwdPath, "env", LibEnvFile.#fileName);
    if (!(await FileSys.fileExists(file)) || LibEnvFile.isGenerated(await FileSys.readText(file))) return;
    const place =
      type === "app"
        ? "env.server.ts beside it, after `...envConfigs[…]` (a secret: env.server.<environment>.ts)"
        : "env.server.testing.ts beside it, and into env.server.example.ts for other clones (no secret there)";
    //? No line of it is quoted: an env file may hold a secret.
    throw new Error(
      `${type}s/${name}/env/${LibEnvFile.#fileName} holds lines akan sync did not write. Move them to ${place}, delete the file, and run this again: sync writes it over, and git ignores it, so no other clone has those lines.`,
    );
  }
}
