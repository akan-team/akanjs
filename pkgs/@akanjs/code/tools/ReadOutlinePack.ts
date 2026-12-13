import path from "node:path";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolResultEvent,
  ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { CodeAgentMessage } from "../agent/codeAgentRepair";
import { stringArg } from "../agent/stringArg";
import { HashlineCore } from "./HashlineCore";

const outlineExtensions = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx"]);
const declarationPattern =
  /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:declare\s+)?(?:async\s+)?(?:class|interface|type|enum|function|const\s+\w+\s*=\s*(?:async\s*)?\(|(?:public|private|protected|static|readonly|override|get|set|async)\s+[\w#]+\s*\()/;

export interface ReadOutlineOptions {
  enabled: boolean;
  minLines?: number;
}

export class ReadOutlinePack {
  static readonly checkpointTool = "explore_checkpoint";
  static readonly rewindTool = "explore_rewind";

  readonly #options: ReadOutlineOptions;
  readonly #minLines: number;
  readonly #checkpoints = new Map<string, { goal: string; atIndex: number }>();
  readonly #rewinds: { fromIndex: number; toIndex: number; goal: string; report: string }[] = [];
  #lastMessageCount = 0;

  constructor(options: ReadOutlineOptions) {
    this.#options = options;
    this.#minLines = options.minLines ?? 150;
  }

  names() {
    return this.#options.enabled ? [ReadOutlinePack.checkpointTool, ReadOutlinePack.rewindTool] : [];
  }

  static summarizeCode(text: string, targetPath: string, minLines = 150): string | undefined {
    if (!outlineExtensions.has(path.extname(targetPath).toLowerCase())) return undefined;
    const rawLines = text.split("\n");
    if (rawLines.length < minLines) return undefined;
    const entries: string[] = [];
    let importCount = 0;
    for (let idx = 0; idx < rawLines.length; idx += 1) {
      const lineNo = idx + 1;
      const line = rawLines[idx] ?? "";
      const stripped = line.replace(/^\d+#[A-Z]{2}\|/, "");
      if (/^\s*import\s/.test(stripped)) {
        importCount += 1;
        continue;
      }
      if (declarationPattern.test(stripped)) {
        const tag = /^\d+#[A-Z]{2}\|/.test(line)
          ? line
          : `${lineNo}#${HashlineCore.lineHash(stripped, lineNo)}|${stripped}`;
        entries.push(tag.slice(0, 140));
      }
    }
    if (!entries.length || entries.length > rawLines.length * 0.45) return undefined;
    const header = `[Outline of ${targetPath}: ${rawLines.length} lines, ${importCount} imports — call read with offset/limit (e.g. offset: 1, limit: 80) to inspect full bodies]`;
    return [header, ...entries].join("\n");
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-read-outline-checkpoint",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_result", (event) => this.#onToolResult(event));
        pi.on("context", (event) => this.#onContext(event.messages));
        pi.registerTool({
          name: ReadOutlinePack.checkpointTool,
          label: "Exploration Checkpoint",
          description:
            "Mark a checkpoint before broad codebase exploration so dead-end reads can be collapsed later with explore_rewind.",
          promptSnippet: "explore_checkpoint: mark a branch point before exploratory reads",
          parameters: Type.Object({
            id: Type.String({ description: "Short checkpoint id, e.g. 'auth-search'." }),
            goal: Type.String({ description: "What you are investigating." }),
          }),
          execute: async (_id, params) => {
            this.#checkpoints.set(params.id, { goal: params.goal, atIndex: this.#lastMessageCount });
            return {
              content: [{ type: "text", text: `Checkpoint "${params.id}" recorded for: ${params.goal}` }],
              details: undefined,
            };
          },
        });
        pi.registerTool({
          name: ReadOutlinePack.rewindTool,
          label: "Exploration Rewind",
          description:
            "Collapse verbose exploratory reads since a checkpoint into a concise summary report to keep the context window clean.",
          promptSnippet: "explore_rewind: collapse exploratory tool reads since a checkpoint into a summary",
          parameters: Type.Object({
            id: Type.String({ description: "Checkpoint id previously created with explore_checkpoint." }),
            report: Type.String({ description: "Concise findings to preserve in place of intermediate reads." }),
          }),
          execute: async (_id, params) => {
            const point = this.#checkpoints.get(params.id);
            if (!point)
              return {
                content: [{ type: "text", text: `Unknown checkpoint "${params.id}".` }],
                details: undefined,
                isError: true,
              };
            this.#checkpoints.delete(params.id);
            this.#rewinds.push({
              fromIndex: point.atIndex,
              toIndex: this.#lastMessageCount,
              goal: point.goal,
              report: params.report,
            });
            return {
              content: [{ type: "text", text: `Rewound exploration "${params.id}"; findings preserved.` }],
              details: undefined,
            };
          },
        });
      },
    };
  }

  #onToolResult(event: ToolResultEvent): ToolResultEventResult | undefined {
    if (event.isError || event.toolName !== "read" || process.env.AKAN_CODE_READ_OUTLINE === "off") return undefined;
    if (typeof event.input.offset === "number" || typeof event.input.limit === "number") return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    const first = event.content.find((part): part is { type: "text"; text: string } => part.type === "text");
    if (!first) return undefined;
    const body =
      first.text.startsWith("[") && first.text.includes("]\n")
        ? first.text.slice(first.text.indexOf("]\n") + 2)
        : first.text;
    const outline = ReadOutlinePack.summarizeCode(body, target, this.#minLines);
    if (!outline) return undefined;
    const rest = event.content.filter((part) => part !== first);
    return { content: [{ type: "text", text: outline }, ...rest] };
  }

  #onContext(messages: CodeAgentMessage[]): { messages: CodeAgentMessage[] } | undefined {
    this.#lastMessageCount = messages.length;
    if (!this.#rewinds.length) return undefined;
    let changed = false;
    const next = messages.map((msg, idx) => {
      if (msg.role !== "toolResult") return msg;
      const rewind = this.#rewinds.find((entry) => idx >= entry.fromIndex && idx < entry.toIndex);
      if (!rewind) return msg;
      changed = true;
      return {
        ...msg,
        content: [
          { type: "text", text: `[Collapsed by explore_rewind (${rewind.goal}): ${rewind.report.slice(0, 200)}]` },
        ],
      } as CodeAgentMessage;
    });
    return changed ? { messages: next } : undefined;
  }
}
