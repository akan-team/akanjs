//* An env file holds deployment secrets, and a formatter error or a lint message can quote them.
export class WithheldEnvFile {
  static readonly #name = "env[\\\\/]env\\.(?:server|client)(?:\\.[A-Za-z0-9-]+)*\\.ts";
  //? Case is ignored: on macOS and Windows `ENV/Env.Server.ts` opens the same file.
  static readonly #envFile = new RegExp(`(?:^|[\\\\/])${WithheldEnvFile.#name}$`, "i");
  static readonly #named = new RegExp(WithheldEnvFile.#name, "i");

  static isEnvFile(fileName: string) {
    return WithheldEnvFile.#envFile.test(fileName);
  }

  static namesEnvFile(text: string) {
    return WithheldEnvFile.#named.test(text);
  }
}
