import path from "node:path";
import { Formatter } from "@akanjs/devkit/lint/formatter";
import { Linter } from "@akanjs/devkit/lint/linter";
import { WithheldEnvFile } from "@akanjs/devkit/lint/withheldEnvFile";
import type { ExtensionAPI, InlineExtension, ToolCallEvent, ToolResultEvent } from "@earendil-works/pi-coding-agent";
import { FILE_WRITE_TOOLS } from "../agent/CodeToolKind";
import { stringArg } from "../agent/stringArg";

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

const formattableExt = new Set([".ts", ".tsx", ".json", ".jsonc"]);
const lintableExt = new Set([".ts", ".tsx", ".js", ".jsx"]);

export interface AkanEditGuardOptions {
  workspaceRoot: string;
  cwd: string;
  blockGenerated: boolean;
  autoFormat?: boolean;
}

export class AkanEditGuard {
  static readonly #lintLines = 5;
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
    if (WithheldEnvFile.isEnvFile(absolutePath.replaceAll("\\", "/"))) return;
    const prev = this.#locks.get(absolutePath) ?? Promise.resolve();
    const run = prev
      .catch(() => {})
      .then(async () => {
        //? Best-effort: a file the formatter cannot read stays as the agent wrote it, and `lintNote` reports on it.
        await Formatter.run({ root: this.#options.workspaceRoot, targets: [absolutePath], write: true }).catch(
          () => null,
        );
      });
    this.#locks.set(absolutePath, run);
    await run;
    if (this.#locks.get(absolutePath) === run) this.#locks.delete(absolutePath);
  }

  //? Errors only, no typed rules: the note is reread every turn, and loading the project's types would stall each edit.
  async lintNote(absolutePath: string): Promise<string | null> {
    const root = this.#options.workspaceRoot;
    if (!this.#options.autoFormat || !lintableExt.has(path.extname(absolutePath).toLowerCase())) return null;
    if (!Linter.isConfigured(root)) return null;
    const found = await Linter.run({ root, targets: [absolutePath], typeAware: false }).catch(() => []);
    const errors = found.filter(({ severity }) => severity === "error");
    if (!errors.length) return null;
    const lines = errors.slice(0, AkanEditGuard.#lintLines).map(({ category, message, location }) => {
      const at = `${location?.path}:${location?.start?.line ?? 0}:${location?.start?.column ?? 0} ${category ?? "lint"}`;
      return WithheldEnvFile.isEnvFile(location?.path) ? at : `${at} ${message}`;
    });
    const more = errors.length - lines.length;
    return [
      `bun lint reports ${errors.length} error${errors.length === 1 ? "" : "s"} in this file:`,
      ...lines,
      ...(more > 0 ? [`and ${more} more`] : []),
    ].join("\n");
  }

  #onToolCall(event: ToolCallEvent) {
    if (!this.#options.blockGenerated || !FILE_WRITE_TOOLS.has(event.toolName)) return undefined;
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
    if (!this.#options.autoFormat || event.isError || !FILE_WRITE_TOOLS.has(event.toolName)) return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    const absolutePath = path.resolve(this.#options.cwd, target.replace(/^@/, ""));
    //? `hashline_edit` formats the file itself, before it tags the content its result names.
    if (event.toolName !== "hashline_edit") await this.formatFile(absolutePath);
    const note = await this.lintNote(absolutePath);
    if (!note) return undefined;
    return {
      content: [...event.content, { type: "text" as const, text: note }],
      ...(event.structuredContent === undefined ? {} : { structuredContent: event.structuredContent }),
    };
  }
}
