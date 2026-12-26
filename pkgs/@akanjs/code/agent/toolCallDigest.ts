import { createHash } from "node:crypto";

export interface CodeAgentToolCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
}

const keysInOrder = (_key: string, value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;

/** The same for the same tool with the same whole input, whatever order its keys came in. */
export const toolCallDigest = ({ toolName, input }: Omit<CodeAgentToolCall, "toolCallId">) =>
  createHash("sha256")
    .update(JSON.stringify([toolName, input], keysInOrder))
    .digest("hex");
