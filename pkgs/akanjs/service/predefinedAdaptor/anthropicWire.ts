import type { AnthropicCacheMarked } from "./anthropicCache";
import type { AnthropicToolMessage } from "./anthropicTools";

export type AnthropicSource = { type: "base64"; media_type: string; data: string } | { type: "url"; url: string };
export type AnthropicContentBlock = (
  | { type: "text"; text: string }
  | { type: "image"; source: AnthropicSource }
  | { type: "document"; source: AnthropicSource }
) &
  AnthropicCacheMarked;
export type AnthropicThinkingBlock =
  | { type: "thinking"; thinking: string; signature: string }
  | { type: "redacted_thinking"; data: string };
export type AnthropicBlock = (
  | AnthropicContentBlock
  | AnthropicThinkingBlock
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string | AnthropicContentBlock[] }
) &
  AnthropicCacheMarked;
export interface AnthropicMessage {
  role: "user" | "assistant";
  content: AnthropicBlock[];
}
export type AnthropicTurn = AnthropicMessage | AnthropicToolMessage;
export interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}
export interface AnthropicAnswerBlock {
  type?: string;
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  thinking?: string;
  signature?: string;
  data?: string;
}
export interface AnthropicStopDetails {
  category?: unknown;
  explanation?: unknown;
}
export interface AnthropicAnswer {
  content?: AnthropicAnswerBlock[];
  stop_reason?: string;
  stop_details?: AnthropicStopDetails | null;
  usage?: AnthropicUsage;
}
export type AnthropicThinkingReplay = "drop" | "strip";
export interface AnthropicStreamEvent {
  type?: string;
  error?: { type?: string; message?: string };
  message?: { usage?: AnthropicUsage };
  usage?: AnthropicUsage;
  index?: number;
  content_block?: AnthropicAnswerBlock;
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    thinking?: string;
    signature?: string;
    stop_reason?: string;
    stop_details?: AnthropicStopDetails | null;
  };
}
