import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolResultEvent,
  ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";
import type { CodeAgentProfile, CodeAgentTurnError } from "akanjs/common";

export interface CodeAgentLimitsOptions {
  limits: CodeAgentProfile["limits"];
  toolOutputDir: () => string | undefined;
  abort: () => Promise<void> | void;
  onTurnTimeout: (error: CodeAgentTurnError) => void;
}

const safeSegment = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 64) || "tool";

const sliceHeadBytes = (text: string, maxBytes: number) => {
  if (maxBytes <= 0) return "";
  const raw = Buffer.from(text, "utf8");
  if (raw.byteLength <= maxBytes) return text;
  let end = maxBytes;
  // Walk back past UTF-8 continuation bytes (`10xxxxxx`) so `toString` never emits a replacement char.
  while (end > 0 && ((raw[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return raw.subarray(0, end).toString("utf8");
};

const sliceTailBytes = (text: string, maxBytes: number) => {
  if (maxBytes <= 0) return "";
  const raw = Buffer.from(text, "utf8");
  if (raw.byteLength <= maxBytes) return text;
  let start = raw.byteLength - maxBytes;
  while (start < raw.byteLength && ((raw[start] ?? 0) & 0xc0) === 0x80) start += 1;
  return raw.subarray(start).toString("utf8");
};

export class CodeAgentLimits {
  readonly #options: CodeAgentLimitsOptions;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #spillCounter = 0;

  constructor(options: CodeAgentLimitsOptions) {
    this.#options = options;
  }

  extension(): InlineExtension {
    return {
      name: "akan-profile-limits",
      factory: (pi: ExtensionAPI) => {
        pi.on("agent_start", () => {
          this.#armTurnTimer();
        });
        pi.on("agent_end", () => {
          this.#clearTurnTimer();
        });
        pi.on("agent_settled", () => {
          this.#clearTurnTimer();
        });
        pi.on("tool_result", (event) => this.#boundToolResult(event));
      },
    };
  }

  dispose() {
    this.#clearTurnTimer();
  }

  #armTurnTimer() {
    this.#clearTurnTimer();
    const turnMs = this.#options.limits.turnMs;
    if (!turnMs || turnMs <= 0) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const seconds = Math.max(1, Math.ceil(turnMs / 1000));
      void Promise.resolve(this.#options.abort()).catch(() => {});
      this.#options.onTurnTimeout({
        kind: "other",
        message: `Turn exceeded the ${seconds}s limit and was aborted.`,
      });
    }, turnMs);
    this.#timer.unref?.();
  }

  #clearTurnTimer() {
    if (!this.#timer) return;
    clearTimeout(this.#timer);
    this.#timer = null;
  }

  #boundToolResult(event: ToolResultEvent): ToolResultEventResult | undefined {
    const limit = this.#options.limits.toolOutputBytes;
    if (!limit || limit <= 0) return undefined;
    const texts = event.content.filter((part): part is { type: "text"; text: string } => part.type === "text");
    if (!texts.length) return undefined;
    const combined = texts.map((part) => part.text).join("\n");
    const totalBytes = Buffer.byteLength(combined, "utf8");
    if (totalBytes <= limit) return undefined;

    const spillPath = this.#spill(event.toolName, event.toolCallId, combined);
    const notice = spillPath
      ? `\n\n…[output truncated: ${totalBytes} bytes exceeded the ${limit}-byte limit. Full output saved to ${spillPath} — use read with line ranges to inspect.]\n\n`
      : `\n\n…[output truncated: ${totalBytes} bytes exceeded the ${limit}-byte limit.]\n\n`;
    const noticeBytes = Buffer.byteLength(notice, "utf8");
    const budget = Math.max(0, limit - noticeBytes);
    const headBudget = Math.floor(budget * 0.65);
    const tailBudget = Math.max(0, budget - headBudget);
    const clipped =
      budget > 0
        ? `${sliceHeadBytes(combined, headBudget)}${notice}${sliceTailBytes(combined, tailBudget)}`
        : notice.trim();
    const images = event.content.filter((part) => part.type !== "text");
    return {
      content: [{ type: "text", text: clipped }, ...images],
    };
  }

  #spill(toolName: string, toolCallId: string, fullText: string): string | undefined {
    const dir = this.#options.toolOutputDir();
    if (!dir) return undefined;
    this.#spillCounter += 1;
    const file = path.join(dir, `${safeSegment(toolName)}_${safeSegment(toolCallId)}_${this.#spillCounter}.txt`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, fullText, "utf8");
      return file;
    } catch {
      return undefined;
    }
  }
}
