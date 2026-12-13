import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { type CodeAgentMessage, codeAgentTextOf } from "./codeAgentRepair";

export interface AkanContextPruningOptions {
  toolOutputDir: () => string | undefined;
  protectRecentMessages?: number;
  shakeMinChars?: number;
  maxStoredFiles?: number;
}

const textPartsOf = (content: unknown) =>
  Array.isArray(content)
    ? content.filter(
        (part): part is { type: "text"; text: string } =>
          typeof part === "object" && !!part && (part as { type?: unknown }).type === "text",
      )
    : [];

const readKeyOf = (args: unknown): string | undefined => {
  if (!args || typeof args !== "object") return undefined;
  const record = args as Record<string, unknown>;
  const target = typeof record.path === "string" ? record.path : undefined;
  if (!target) return undefined;
  const offset = typeof record.offset === "number" ? record.offset : 0;
  const limit = typeof record.limit === "number" ? record.limit : 0;
  return `${target}:${offset}:${limit}`;
};

export class AkanContextPruning {
  readonly #options: AkanContextPruningOptions;
  readonly #protectRecent: number;
  readonly #shakeMinChars: number;

  constructor(options: AkanContextPruningOptions) {
    this.#options = options;
    this.#protectRecent = options.protectRecentMessages ?? 12;
    this.#shakeMinChars = options.shakeMinChars ?? 4_000;
  }

  extension(): InlineExtension {
    return {
      name: "akan-context-pruning",
      factory: (pi: ExtensionAPI) => {
        pi.on("context", (event) => {
          const totalChars = event.messages.reduce(
            (sum, msg) => sum + ("content" in msg ? codeAgentTextOf(msg.content).length : 0),
            0,
          );
          const pruned = this.prune(event.messages, totalChars > 240_000);
          return pruned ? { messages: pruned } : undefined;
        });
        pi.on("session_before_compact", () => {
          const dir = this.#options.toolOutputDir();
          if (dir) {
            AkanContextPruning.gcDirectory(dir, this.#options.maxStoredFiles ?? 40);
            AkanContextPruning.pruneOldToolOutputs(dir);
          }
          return undefined;
        });
      },
    };
  }

  prune(messages: CodeAgentMessage[], aggressiveShake: boolean): CodeAgentMessage[] | undefined {
    const boundary = Math.max(0, messages.length - this.#protectRecent);
    if (boundary <= 0) return undefined;

    const callById = new Map<string, { name: string; args: unknown }>();
    const latestReadIdx = new Map<string, number>();
    for (let idx = 0; idx < messages.length; idx += 1) {
      const msg = messages[idx];
      if (!msg) continue;
      if (msg.role === "assistant" && Array.isArray(msg.content)) {
        for (const part of msg.content) {
          if (part && typeof part === "object" && (part as { type?: unknown }).type === "toolCall") {
            const call = part as { id?: unknown; name?: unknown; arguments?: unknown };
            if (typeof call.id === "string" && typeof call.name === "string")
              callById.set(call.id, { name: call.name, args: call.arguments });
          }
        }
      } else if (msg.role === "toolResult" && !msg.isError) {
        const call = callById.get(msg.toolCallId);
        if (call?.name === "read") {
          const key = readKeyOf(call.args);
          if (key) latestReadIdx.set(key, idx);
        }
      }
    }

    let changed = false;
    const next = messages.map((msg, idx) => {
      if (idx >= boundary || msg.role !== "toolResult") return msg;
      const text = codeAgentTextOf(msg.content);
      if (!text || text.startsWith("[Superseded by") || text.startsWith("[Shaken:")) return msg;

      const call = callById.get(msg.toolCallId);
      if (call?.name === "read" && !msg.isError) {
        const key = readKeyOf(call.args);
        const newest = key ? latestReadIdx.get(key) : undefined;
        if (newest !== undefined && newest > idx) {
          changed = true;
          const target = (call.args as { path?: string }).path ?? "file";
          return {
            ...msg,
            content: [{ type: "text", text: `[Superseded by a newer read of ${target}]` }],
          } as CodeAgentMessage;
        }
      }

      if (aggressiveShake && text.length >= this.#shakeMinChars) {
        const spill = this.#spill(call?.name ?? "tool", msg.toolCallId, text);
        const head = text.slice(0, 600);
        const tail = text.slice(-400);
        const pointer = spill ? ` Full text saved at ${spill}.` : "";
        changed = true;
        const nonText = Array.isArray(msg.content) ? msg.content.filter((part) => !textPartsOf([part]).length) : [];
        return {
          ...msg,
          content: [
            { type: "text", text: `[Shaken: ${text.length} chars.${pointer}]\n${head}\n…\n${tail}` },
            ...nonText,
          ],
        } as CodeAgentMessage;
      }
      return msg;
    });

    return changed ? next : undefined;
  }

  static pruneOldToolOutputs(dir: string, maxAgeMs = 7 * 24 * 60 * 60 * 1000): number {
    if (!existsSync(dir)) return 0;
    const cutoff = Date.now() - maxAgeMs;
    let removed = 0;
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      try {
        if (statSync(full).mtimeMs < cutoff) {
          rmSync(full, { recursive: true, force: true });
          removed += 1;
        }
      } catch {}
    }
    return removed;
  }

  #spill(toolName: string, callId: string, text: string): string | undefined {
    const dir = this.#options.toolOutputDir();
    if (!dir) return undefined;
    // Keyed deterministically on toolCallId so repeated `context` passes emit identical pointer text and keep prompt cache warm.
    const safe = `${toolName}_${callId}`.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 64);
    const file = path.join(dir, `shake_${safe}.txt`);
    if (existsSync(file)) return file;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, text, "utf8");
      return file;
    } catch {
      return undefined;
    }
  }

  static gcDirectory(dir: string, keep = 40) {
    try {
      const files = readdirSync(dir)
        .map((name) => {
          const full = path.join(dir, name);
          return { full, mtime: statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const stale of files.slice(Math.max(0, keep))) rmSync(stale.full, { force: true });
    } catch {
      return;
    }
  }
}
