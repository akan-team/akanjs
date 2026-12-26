import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CliError } from "./log.ts";
import { type NativePlugin, pluginFile } from "./native-plugins.ts";

/** page.js: what the shell runs at the end of init.js, one bundle per plugin with a `pageScript`. */
export async function writePageScripts(
  plugins: readonly NativePlugin<{ pageScript?: string }>[],
  dir: string,
): Promise<void> {
  const scripts: string[] = [];
  for (const { plugin, native } of plugins) {
    if (!native.pageScript) continue;
    const { id } = plugin.manifest;
    const built = await Bun.build({
      entrypoints: [pluginFile(plugin, native.pageScript, "page script")],
      format: "iife",
      target: "browser",
      minify: true,
      throw: false,
    });
    const [output] = built.outputs;
    if (!built.success || !output)
      throw new CliError(`plugin ${id}: the page script does not build:\n${built.logs.map(String).join("\n")}`);
    scripts.push(await output.text());
  }
  if (scripts.length) writeFileSync(join(dir, "page.js"), scripts.join("\n"));
}
