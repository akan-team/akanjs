import { randomUUID } from "node:crypto";
import type { CodeAgentEvent, CodeAgentImage } from "akanjs/common";

export interface AcpRequest {
  jsonrpc: "2.0";
  id?: number | string;
  method: string;
  params?: Record<string, unknown>;
}

export interface AcpResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface AcpNotification {
  jsonrpc: "2.0";
  method: "session/update";
  params: {
    sessionId: string;
    update: Record<string, unknown>;
  };
}

export interface AcpDriver {
  prompt: (text: string, images?: CodeAgentImage[]) => Promise<void>;
  abort: () => Promise<void>;
  subscribe: (listener: (event: CodeAgentEvent) => void) => () => void;
  setEffort?: (level: string) => void;
}

export class CodeAgentAcp {
  readonly #driver: AcpDriver;
  readonly #emit: (msg: AcpResponse | AcpNotification) => void;
  #sessionId: string | null = null;
  #mode = "default";
  #unsubscribe: (() => void) | undefined;

  constructor(driver: AcpDriver, emit: (msg: AcpResponse | AcpNotification) => void) {
    this.#driver = driver;
    this.#emit = emit;
  }

  static async serveStdio(driver: AcpDriver): Promise<void> {
    const acp = new CodeAgentAcp(driver, (msg) => {
      process.stdout.write(`${JSON.stringify(msg)}\n`);
    });
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for await (const chunk of Bun.stdin.stream()) {
        buffer += decoder.decode(chunk, { stream: true });
        let idx = buffer.indexOf("\n");
        while (idx >= 0) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (line) {
            try {
              const req = JSON.parse(line) as AcpRequest;
              if (req.method === "session/prompt") void acp.handle(req);
              else await acp.handle(req);
            } catch {
              process.stdout.write(
                `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32_700, message: "Parse error" } })}\n`,
              );
            }
          }
          idx = buffer.indexOf("\n");
        }
      }
    } finally {
      acp.dispose();
    }
  }

  async handle(request: AcpRequest): Promise<void> {
    const id = request.id ?? null;
    try {
      const result = await this.#dispatch(request.method, request.params ?? {});
      if (request.id !== undefined) this.#emit({ jsonrpc: "2.0", id, result });
    } catch (error) {
      if (request.id !== undefined) {
        this.#emit({
          jsonrpc: "2.0",
          id,
          error: { code: -32_000, message: error instanceof Error ? error.message : String(error) },
        });
      }
    }
  }

  dispose() {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  #ensureSession() {
    if (this.#sessionId && this.#unsubscribe) return;
    this.#sessionId = this.#sessionId ?? randomUUID().slice(0, 12);
    this.#unsubscribe?.();
    this.#unsubscribe = this.#driver.subscribe((event) => this.#forwardEvent(event));
  }

  async #dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case "initialize":
        return {
          protocolVersion: 1,
          agentInfo: { name: "akan-code", version: "3.4.0" },
          agentCapabilities: { loadSession: false, promptCapabilities: { image: true } },
        };
      case "session/new": {
        this.#sessionId = randomUUID().slice(0, 12);
        this.#unsubscribe?.();
        this.#unsubscribe = this.#driver.subscribe((event) => this.#forwardEvent(event));
        return { sessionId: this.#sessionId, modes: ["default", "plan", "review"], currentModeId: this.#mode };
      }
      case "session/set_mode": {
        const modeId = String(params.modeId ?? "default");
        this.#mode = modeId;
        if (typeof params.effort === "string") this.#driver.setEffort?.(params.effort);
        return { currentModeId: this.#mode };
      }
      case "session/cancel":
        await this.#driver.abort();
        return { cancelled: true };
      case "session/prompt": {
        this.#ensureSession();
        const promptParts = Array.isArray(params.prompt)
          ? (params.prompt as Array<{ type?: string; text?: string; data?: string; mimeType?: string }>)
          : [];
        const text =
          typeof params.text === "string"
            ? params.text
            : promptParts
                .filter((p) => p.type === "text" && typeof p.text === "string")
                .map((p) => p.text ?? "")
                .join("\n");
        const images: CodeAgentImage[] = promptParts
          .filter((p) => p.type === "image" && typeof p.data === "string" && typeof p.mimeType === "string")
          .map((p) => ({ data: p.data ?? "", mime: p.mimeType ?? "image/png" }));
        const prefixed =
          this.#mode === "plan"
            ? `[Plan Mode] ${text}`
            : this.#mode === "review"
              ? `[Read-Only Review Mode — do not edit files] ${text}`
              : text;
        await this.#driver.prompt(prefixed, images.length ? images : undefined);
        return { stopReason: "end_turn" };
      }
      default:
        throw new Error(`Unsupported ACP method: ${method}`);
    }
  }

  #forwardEvent(event: CodeAgentEvent) {
    if (!this.#sessionId) return;
    if (event.type === "text_delta") {
      this.#emit({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: this.#sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: event.text } },
        },
      });
    } else if (event.type === "tool_start") {
      this.#emit({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: this.#sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: event.tool.toolCallId,
            title: event.tool.name,
            status: "in_progress",
          },
        },
      });
    } else if (event.type === "tool_end") {
      this.#emit({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: this.#sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: event.tool.toolCallId,
            status: event.outcome === "ok" ? "completed" : "failed",
            output: event.output,
          },
        },
      });
    }
  }
}
