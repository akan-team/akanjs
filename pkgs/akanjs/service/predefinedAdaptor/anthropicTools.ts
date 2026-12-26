import type { AnthropicCacheMarked } from "./anthropicCache";
import type { AgentWireTool, LlmTurnRequest } from "./llm.adaptor";

export interface AnthropicToolChange {
  type: "tool_addition" | "tool_removal";
  tool: { type: "tool_reference"; name: string };
}
export interface AnthropicToolMessage {
  role: "system";
  content: AnthropicToolChange[];
}
export interface AnthropicTool extends AnthropicCacheMarked {
  name: string;
  description?: string;
  input_schema: Record<string, unknown>;
  defer_loading?: true;
}

//? Anthropic binds a thinking block to the tools before it, compared by definition. A tool opened later is declared
//? from the start with `defer_loading`, which keeps it out of that comparison, and shown with a `tool_addition`;
//? one taken off the list stays declared and goes with a `tool_removal`, so nothing the earlier turns saw changes.
export class AnthropicTools {
  static readonly beta = "mid-conversation-tool-changes-2026-07-01";

  static definition(tool: AgentWireTool, deferred = false): AnthropicTool {
    return {
      name: tool.name,
      ...(tool.description ? { description: tool.description } : {}),
      input_schema: AnthropicTools.#objectSchema(tool.parameters),
      ...(deferred ? { defer_loading: true as const } : {}),
    };
  }

  //? The API refuses the whole turn (400 `input_schema.type: Field required`) over one tool whose schema names no
  //? `type`, as an app's `{}` or an MCP server's inputSchema may; a chat-completions provider reads it as an object.
  static #objectSchema(parameters: Record<string, unknown> | undefined): Record<string, unknown> {
    if (!parameters) return { type: "object", properties: {} };
    if (parameters.type !== undefined) return parameters;
    const { type: _untyped, ...schema } = parameters;
    return { type: "object", properties: {}, ...schema };
  }

  static declared({ tools, deferred = [] }: Pick<LlmTurnRequest, "tools" | "deferred">): AgentWireTool[] {
    const seen = new Set<string>();
    return [...tools, ...deferred].filter((tool) => !seen.has(tool.name) && !!seen.add(tool.name));
  }

  static changes(
    from: ReadonlySet<string>,
    to: ReadonlySet<string>,
    declared: ReadonlySet<string>,
  ): AnthropicToolChange[] {
    const change = (type: AnthropicToolChange["type"], name: string): AnthropicToolChange => ({
      type,
      tool: { type: "tool_reference", name },
    });
    return [
      ...[...to].filter((name) => !from.has(name) && declared.has(name)).map((name) => change("tool_addition", name)),
      ...[...from].filter((name) => !to.has(name) && declared.has(name)).map((name) => change("tool_removal", name)),
    ];
  }

  static engaged(body: {
    tools?: readonly { defer_loading?: true }[];
    messages: readonly { role: string }[];
  }): boolean {
    return (
      !!body.tools?.some((tool) => tool.defer_loading) || body.messages.some((message) => message.role === "system")
    );
  }
}
