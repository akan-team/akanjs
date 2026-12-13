import path from "node:path";
import type { ExtensionAPI, InlineExtension, ToolCallEvent, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { stringArg } from "../agent/stringArg";

const editTools = new Set(["write", "edit", "hashline_edit", "akan_rename_source_key"]);

const generatedGlobs = [
  "apps/*/client.ts",
  "apps/*/server.ts",
  "apps/*/lib/cnst.ts",
  "apps/*/lib/db.ts",
  "apps/*/lib/dict.ts",
  "apps/*/lib/sig.ts",
  "apps/*/lib/srv.ts",
  "apps/*/lib/st.ts",
  "apps/*/lib/usePage.ts",
  "apps/*/lib/useClient.ts",
  "apps/*/lib/useServer.ts",
  "apps/*/lib/__client/*.ts",
  "apps/*/lib/**/index.ts",
  "apps/*/ui/index.ts",
  "apps/*/webkit/index.ts",
  "apps/*/srvkit/index.ts",
  "apps/*/common/index.ts",
  "libs/*/lib/cnst.ts",
  "libs/*/lib/db.ts",
  "libs/*/lib/dict.ts",
  "libs/*/lib/sig.ts",
  "libs/*/lib/srv.ts",
  "libs/*/lib/st.ts",
  "libs/*/lib/usePage.ts",
  "libs/*/lib/useClient.ts",
  "libs/*/lib/useServer.ts",
  "libs/*/lib/__client/*.ts",
  "libs/*/lib/**/index.ts",
  "libs/*/ui/index.ts",
  "libs/*/webkit/index.ts",
  "libs/*/srvkit/index.ts",
  "libs/*/common/index.ts",
].map((pattern) => new Bun.Glob(pattern));

const formattableExt = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".jsonc", ".css"]);

export interface AkanEditGuardOptions {
  workspaceRoot: string;
  cwd: string;
  blockGenerated: boolean;
  autoFormat?: boolean;
}

export class AkanEditGuard {
  readonly #options: AkanEditGuardOptions;
  readonly #locks = new Map<string, Promise<void>>();

  constructor(options: AkanEditGuardOptions) {
    this.#options = options;
  }

  static isGeneratedPath(workspaceRoot: string, cwd: string, target: string): string | undefined {
    const absolute = path.resolve(cwd, target.replace(/^@/, ""));
    const relative = path.relative(path.resolve(workspaceRoot), absolute).replace(/\\/g, "/");
    if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
    return generatedGlobs.some((glob) => glob.match(relative)) ? relative : undefined;
  }

  extension(): InlineExtension {
    return {
      name: "akan-edit-guard",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", (event) => this.#onToolCall(event));
        pi.on("tool_result", async (event) => await this.#onToolResult(event));
      },
    };
  }

  async formatFile(absolutePath: string) {
    if (!this.#options.autoFormat) return;
    if (!formattableExt.has(path.extname(absolutePath).toLowerCase())) return;
    const prev = this.#locks.get(absolutePath) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(async () => {
        try {
          const proc = Bun.spawn(["bunx", "biome", "check", "--write", "--no-errors-on-unmatched", absolutePath], {
            cwd: this.#options.workspaceRoot,
            stdout: "ignore",
            stderr: "ignore",
          });
          await proc.exited;
        } catch {
          return;
        }
      });
    this.#locks.set(absolutePath, run);
    await run;
    if (this.#locks.get(absolutePath) === run) this.#locks.delete(absolutePath);
  }

  #onToolCall(event: ToolCallEvent) {
    if (!this.#options.blockGenerated || !editTools.has(event.toolName)) return undefined;
    const target = stringArg(event.input, "path") ?? stringArg(event.input, "file");
    if (!target) return undefined;
    const generated = AkanEditGuard.isGeneratedPath(this.#options.workspaceRoot, this.#options.cwd, target);
    if (!generated) return undefined;
    return {
      block: true,
      reason: `"${generated}" is a generated Akan file and must never be hand-edited. Fix the owning source file and run \`repair_generated\` or \`akan sync <app-or-lib>\` instead.`,
    };
  }

  async #onToolResult(event: ToolResultEvent) {
    if (!this.#options.autoFormat || event.isError) return undefined;
    if (event.toolName !== "write" && event.toolName !== "edit") return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    await this.formatFile(path.resolve(this.#options.cwd, target.replace(/^@/, "")));
    return undefined;
  }
}
