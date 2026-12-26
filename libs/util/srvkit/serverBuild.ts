import { readFileSync } from "node:fs";
import path from "node:path";

//* This server's own build: its name, and its code around a place an error's stack names.
export class ServerBuild {
  static readonly #fileName = "akan.build.json";
  static readonly #nameMaxLength = 12;
  static readonly #clientDirs = [".akan/artifact/client", ".akan/artifact/client/chunks", "csr/_akan/csr"];
  static readonly #frame = /(?:^| )([\w-]{1,60}\.js):(\d{1,6}):(\d{1,7})$/;
  static readonly #maxBytes = 8 * 1024 * 1024;
  static readonly #reach = 90;
  static #name: string | null = null;

  static get name() {
    ServerBuild.#name ??= ServerBuild.#read().slice(0, ServerBuild.#nameMaxLength);
    return ServerBuild.#name;
  }

  //? A page's bundle is one long line of short names, so the text around the place says what the position alone does not.
  static async codeAt(frame: string | undefined, dir = path.dirname(Bun.main)) {
    const [, fileName, row, column] = ServerBuild.#frame.exec(frame ?? "") ?? [];
    if (!fileName) return "";
    for (const clientDir of ServerBuild.#clientDirs) {
      const file = Bun.file(path.join(dir, clientDir, fileName));
      if (!(await file.exists()) || file.size > ServerBuild.#maxBytes) continue;
      const line = (await file.text()).split("\n")[Number(row) - 1] ?? "";
      const at = Number(column) - 1;
      return line.slice(Math.max(0, at - ServerBuild.#reach), at + ServerBuild.#reach);
    }
    return "";
  }

  static #read() {
    const fromEnv = process.env.AKAN_BUILD_ID?.trim();
    if (fromEnv) return fromEnv;
    try {
      const file = path.join(path.dirname(Bun.main), ServerBuild.#fileName);
      const { buildId } = JSON.parse(readFileSync(file, "utf8")) as { buildId?: string };
      return buildId ?? "unknown";
    } catch {
      return "unbuilt";
    }
  }
}
