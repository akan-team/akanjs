import type {
  BoundaryResult,
  ExtensionAPI,
  InlineExtension,
  ToolCallEvent,
  TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { codeAgentTextOf, codeAgentToolCalls } from "./codeAgentRepair";
import { FILE_WRITE_TOOLS } from "./CodeToolKind";

export interface AkanLoopDetectorOptions {
  toolCallThreshold?: number;
  contentChunkLength?: number;
  contentRepeatThreshold?: number;
  stagnantTurnLimit?: number;
}

const stableJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
};

const isUniformRun = (chunk: string): boolean => {
  const nonWs = chunk.replace(/\s+/g, "");
  if (!nonWs) return true;
  const distinct = new Set<string>();
  for (const ch of nonWs) {
    distinct.add(ch);
    if (distinct.size > 2) return false;
  }
  return true;
};

export class AkanLoopDetector {
  readonly #toolThreshold: number;
  readonly #chunkLength: number;
  readonly #chunkThreshold: number;
  readonly #stagnantLimit: number;
  #lastCallKey = "";
  #consecutiveSameCall = 0;
  #turnsWithoutWrite = 0;
  #nudgedStagnation: boolean = false;
  #nudgedRepetition: boolean = false;

  constructor(options: AkanLoopDetectorOptions = {}) {
    this.#toolThreshold = options.toolCallThreshold ?? 5;
    this.#chunkLength = options.contentChunkLength ?? 50;
    this.#chunkThreshold = options.contentRepeatThreshold ?? 10;
    this.#stagnantLimit = options.stagnantTurnLimit ?? 25;
  }

  extension(): InlineExtension {
    return {
      name: "akan-loop-detector",
      factory: (pi: ExtensionAPI) => {
        pi.on("before_agent_start", () => {
          this.reset();
          return undefined;
        });
        pi.on("tool_call", (event) => this.#onToolCall(event));
        pi.on("turn_end", (event) => this.#onTurnEnd(event));
      },
    };
  }

  reset() {
    this.#lastCallKey = "";
    this.#consecutiveSameCall = 0;
    this.#turnsWithoutWrite = 0;
    this.#nudgedStagnation = false;
    this.#nudgedRepetition = false;
  }

  static hasRepetitiveChunk(text: string, chunkLength = 50, repeatThreshold = 10): boolean {
    if (text.length < chunkLength * repeatThreshold) return false;
    const sample = text.slice(0, 8_000);
    // Track non-overlapping occurrences per chunk and skip uniform runs (e.g. `====` rules or markdown table borders).
    const seen = new Map<string, { count: number; lastEnd: number }>();
    for (let at = 0; at + chunkLength <= sample.length; at += 1) {
      const chunk = sample.slice(at, at + chunkLength);
      if (isUniformRun(chunk)) continue;
      const entry = seen.get(chunk);
      if (!entry) {
        seen.set(chunk, { count: 1, lastEnd: at + chunkLength });
        continue;
      }
      if (at < entry.lastEnd) continue;
      entry.count += 1;
      entry.lastEnd = at + chunkLength;
      if (entry.count >= repeatThreshold) return true;
    }
    return false;
  }

  #onToolCall(event: ToolCallEvent) {
    if (FILE_WRITE_TOOLS.has(event.toolName)) this.#turnsWithoutWrite = 0;
    const key = `${event.toolName}:${stableJson(event.input)}`;
    if (key === this.#lastCallKey) this.#consecutiveSameCall += 1;
    else {
      this.#lastCallKey = key;
      this.#consecutiveSameCall = 1;
    }
    if (this.#consecutiveSameCall < this.#toolThreshold) return undefined;
    this.#consecutiveSameCall = 0;
    return {
      block: true,
      reason: `Loop detected: "${event.toolName}" was called ${this.#toolThreshold} times in a row with identical arguments. Stop repeating the same call and try a different approach or report the blocker.`,
    };
  }

  #onTurnEnd(event: TurnEndEvent): BoundaryResult | undefined {
    if (event.outcome !== "completed" || event.message.role !== "assistant") return undefined;
    const prose = codeAgentTextOf(event.message.content);
    if (
      !this.#nudgedRepetition &&
      AkanLoopDetector.hasRepetitiveChunk(prose, this.#chunkLength, this.#chunkThreshold)
    ) {
      this.#nudgedRepetition = true;
      return {
        entries: [
          {
            type: "custom_message",
            customType: "akan-loop-detector",
            content:
              "Loop detected: your previous reply repeated the same text block over and over. Stop repeating and give a concise direct answer or call a different tool.",
            display: false,
          },
        ],
        continue: true,
      };
    }
    if (codeAgentToolCalls(event.message).length > 0) {
      this.#turnsWithoutWrite += 1;
      if (this.#turnsWithoutWrite >= this.#stagnantLimit && !this.#nudgedStagnation) {
        this.#nudgedStagnation = true;
        return {
          entries: [
            {
              type: "custom_message",
              customType: "akan-loop-detector",
              content: `You have run ${this.#turnsWithoutWrite} consecutive tool turns without making edits. Pause to synthesize what you found, make the change, or explain the blocker to the user.`,
              display: false,
            },
          ],
          continue: true,
        };
      }
    }
    return undefined;
  }
}
