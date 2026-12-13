import path from "node:path";
import { BrowserScriptError } from "./browserScriptError";

export class BrowserScript {
  static readonly #dir = path.join(import.meta.dir, "browser");

  static async build(entry: string, define: Record<string, string> = {}): Promise<string> {
    const result = await Bun.build({
      entrypoints: [path.join(BrowserScript.#dir, entry)],
      target: "browser",
      format: "iife",
      define,
    });
    const [output] = result.outputs;
    if (!result.success || !output)
      throw new BrowserScriptError(
        "browserScriptBuildFailed",
        `[akan-hmr] ${entry} failed to bundle: ${result.logs.map((log) => log.message).join("; ")}`,
      );
    return await output.text();
  }
}
