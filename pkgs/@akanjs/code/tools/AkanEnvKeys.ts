import path from "node:path";
import { parseEnvFile } from "@akanjs/devkit/workspace/devEnv";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";

// Bun auto-loads .env from the current directory only, so a run from a subdirectory sees none of the workspace's keys.
// Applied as runtime overrides, never stored: copying a key into ~/.akan/code/auth.json gives it a second lifetime.
export class AkanEnvKeys {
  /** `DEEPSEEK_API_KEY` names the provider `deepseek`; the engine's ids are lower-kebab, so the map is exact. */
  static envKeyOf(provider: string) {
    return `${provider.toUpperCase().replace(/-/g, "_")}_API_KEY`;
  }

  static providerOfEnvKey(key: string) {
    const match = /^([A-Z0-9_]+)_API_KEY$/.exec(key);
    return match?.[1]?.toLowerCase().replace(/_/g, "-");
  }

  static async apply(runtime: ModelRuntime, workspaceRoot: string) {
    const applied: string[] = [];
    for (const [name, value] of AkanEnvKeys.#entries(workspaceRoot)) {
      const provider = AkanEnvKeys.providerOfEnvKey(name);
      if (!provider || !value) continue;
      // Serially: the runtime's credential writes share one file, and a key written mid-write goes missing.
      await runtime.setRuntimeApiKey(provider, value);
      applied.push(provider);
    }
    return applied;
  }

  static #entries(workspaceRoot: string): [string, string][] {
    const fromProcess = Object.entries(process.env).filter(([, value]) => typeof value === "string") as [
      string,
      string,
    ][];
    // The real environment wins: an operator exporting a key for one run should not be overridden by the file.
    return [...Object.entries(parseEnvFile(path.join(workspaceRoot, ".env"))), ...fromProcess];
  }
}
