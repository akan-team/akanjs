import { AsyncLocalStorage } from "node:async_hooks";
import {
  type CodemodeJsonSchema,
  type CodemodeTool,
  InlineCodemodeSandbox,
  loadQuickJSWasm,
  renderDeclarations,
} from "@earendil-works/pi-codemode";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const sharedWasm = () => loadQuickJSWasm();

interface BudgetFrame {
  deadlineAt: number;
}

const budgetStorage = new AsyncLocalStorage<BudgetFrame>();

export class CallBudget {
  static remainingMs(fallbackMs: number): number {
    const frame = budgetStorage.getStore();
    if (!frame) return fallbackMs;
    return Math.max(0, Math.min(fallbackMs, frame.deadlineAt - Date.now()));
  }

  static async run<T>(timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const effectiveMs = CallBudget.remainingMs(timeoutMs);
    if (effectiveMs <= 0) throw new Error("Call budget expired before execution started.");
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Call exceeded its ${effectiveMs}ms deadline.`));
      }, effectiveMs);
      timer.unref?.();
    });
    const deadlineAt = Date.now() + effectiveMs;
    try {
      return await Promise.race([budgetStorage.run({ deadlineAt }, () => fn(controller.signal)), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

export interface CodeModeToolEntry {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
  execute: (args: unknown, signal?: AbortSignal) => Promise<unknown>;
}

export interface CodeModePackOptions {
  enabled: boolean;
  tools: CodeModeToolEntry[];
  timeoutMs?: number;
  memoryLimitBytes?: number;
}

export class CodeModePack {
  static readonly toolName = "codemode_execute";

  readonly #options: CodeModePackOptions;
  readonly #store: Record<string, unknown> = {};

  constructor(options: CodeModePackOptions) {
    this.#options = options;
  }

  get active() {
    return this.#options.enabled && this.#options.tools.length > 0 && process.env.AKAN_CODE_CODEMODE !== "off";
  }

  names() {
    return this.active ? [CodeModePack.toolName] : [];
  }

  declarations(): string {
    return renderDeclarations({
      tools: this.#options.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters as CodemodeJsonSchema | undefined,
        execute: async () => undefined,
      })),
    });
  }

  async execute(code: string, timeoutMs = this.#options.timeoutMs ?? 30_000) {
    const wrapped: CodemodeTool[] = this.#options.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters as CodemodeJsonSchema | undefined,
      execute: async (args, ctx) =>
        await CallBudget.run(timeoutMs, (signal) => tool.execute(args, ctx.signal ?? signal)),
    }));
    const sandbox = new InlineCodemodeSandbox({
      wasm: sharedWasm(),
      tools: wrapped,
      timeoutMs,
      memoryLimitBytes: this.#options.memoryLimitBytes ?? 64 * 1024 * 1024,
    });
    try {
      const result = await CallBudget.run(timeoutMs, async () => await sandbox.execute(code, { store: this.#store }));
      if (result.ok) {
        for (const key of result.storeWrites.delete) delete this.#store[key];
        Object.assign(this.#store, result.storeWrites.set);
      }
      return result;
    } finally {
      await sandbox.close();
    }
  }

  extension(): InlineExtension | undefined {
    if (!this.active) return undefined;
    const summary = this.#options.tools.map((tool) => tool.name).join(", ");
    const decls = this.declarations().slice(0, 6_000);
    return {
      name: "akan-codemode",
      factory: (pi: ExtensionAPI) => {
        pi.registerTool({
          name: CodeModePack.toolName,
          label: "CodeMode Execute",
          description: `Run JavaScript inside a QuickJS sandbox to call secondary/MCP tools (${summary}) in parallel and filter outputs before returning. Top-level await, \`tools.<name>(args)\`, \`ALL_TOOLS\`, \`text()\`, \`store()\`/\`load()\` are available.\n\nAvailable tool signatures:\n${decls}`,
          promptSnippet: `codemode_execute: batch-call secondary/MCP tools (${summary}) in QuickJS`,
          parameters: Type.Object({
            code: Type.String({ description: "Async JS function body using tools.<name>(args) and return / text()." }),
            timeoutMs: Type.Optional(Type.Number({ description: "Execution deadline in ms (default 30000)." })),
          }),
          execute: async (_id, params) => {
            try {
              const timeout =
                typeof params.timeoutMs === "number" && params.timeoutMs > 0
                  ? Math.min(params.timeoutMs, 120_000)
                  : undefined;
              const result = await this.execute(params.code, timeout);
              const lines = result.output.map((item) =>
                item.type === "text" ? item.text : `[image:${item.mimeType}]`,
              );
              if (result.ok) {
                if (result.value !== undefined)
                  lines.push(typeof result.value === "string" ? result.value : JSON.stringify(result.value, null, 2));
                return { content: [{ type: "text", text: lines.join("\n") || "(no output)" }], details: undefined };
              }
              return {
                content: [
                  {
                    type: "text",
                    text: [...lines, `CodeMode error (${result.error.kind}): ${result.error.message}`].join("\n"),
                  },
                ],
                details: undefined,
                isError: true,
              };
            } catch (error: unknown) {
              return {
                content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
                details: undefined,
                isError: true,
              };
            }
          },
        });
      },
    };
  }
}
