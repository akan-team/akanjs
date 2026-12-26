import { FailureCode } from "./failureCode";
import { isRecord } from "./isRecord";
import { MCP_LEGACY_PRIOR_VERSION } from "./mcpVersions";

/** @internal */
export interface McpWireRequest {
  jsonrpc: "2.0";
  id?: number;
  method: string;
  params?: unknown;
}

/** @internal */
export interface McpWireAnswer {
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

/** @internal */
export interface McpWireHeaders {
  token?: string | null;
  sessionId?: string;
  /** The revision agreed on; before that, the one `initialize` asks for. */
  version?: string;
  extra?: Record<string, string>;
}

/** @internal */
export class McpWire {
  static readonly protocolVersion = MCP_LEGACY_PRIOR_VERSION;

  static request(id: number, method: string, params?: unknown): McpWireRequest {
    return { jsonrpc: "2.0", id, method, params };
  }

  static notification(method: string): McpWireRequest {
    return { jsonrpc: "2.0", method };
  }

  static initializeParams(clientName: string, capabilities: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      protocolVersion: McpWire.protocolVersion,
      capabilities,
      clientInfo: { name: clientName, version: "1" },
    };
  }

  static headers({ token, sessionId, version, extra }: McpWireHeaders = {}): Record<string, string> {
    return {
      "content-type": "application/json",
      //? Streamable HTTP lets a server answer either way; a client that omits the SSE type gets a 406.
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": version ?? McpWire.protocolVersion,
      ...extra,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    };
  }

  static answerOf(text: string, contentType: string | null, id: number): McpWireAnswer | undefined {
    const sse = contentType?.split(";")[0]?.trim().toLowerCase() === "text/event-stream";
    const unmarked = text.replace(/^﻿/, "");
    const messages = (sse ? McpWire.#eventsOf(unmarked) : [unmarked]).map(McpWire.#parse);
    return messages.find((message) => McpWire.#answers(message, id));
  }

  //? Only a code shaped as an akan server names one: the server is a third party, and its value reaches the transcript.
  static coded(carrier: unknown): { code?: string } {
    const code = McpWire.record(carrier)?.code;
    return FailureCode.is(code) ? { code } : {};
  }

  static record(value: unknown): Record<string, unknown> | undefined {
    return isRecord(value) ? value : undefined;
  }

  //? Matched by id, as a stream may carry other messages first; a request the server could not read errs under id null,
  //? or under none.
  static #answers(message: Record<string, unknown> | undefined, id: number): boolean {
    if (!message || "method" in message) return false;
    return message.id === id
      ? "result" in message || "error" in message
      : (message.id ?? null) === null && "error" in message;
  }

  static #eventsOf(text: string): string[] {
    let data: string[] = [];
    const events: string[] = [];
    for (const line of [...text.split(/\r\n|\r|\n/), ""]) {
      if (!line) {
        if (data.length) events.push(data.join("\n"));
        data = [];
      } else if (line === "data" || line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    return events;
  }

  static #parse(text: string): Record<string, unknown> | undefined {
    try {
      return McpWire.record(JSON.parse(text));
    } catch {
      return undefined;
    }
  }
}
