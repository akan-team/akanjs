import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isRecord } from "akanjs/common";
import { HashlineCore } from "../tools/HashlineCore";
import { stringArg } from "./stringArg";
import type { CodeAgentToolCall } from "./toolCallDigest";

const label = "lines now";

const sourceOf = (file: string) => {
  try {
    return statSync(file).isFile() ? readFileSync(file, "utf8") : undefined;
  } catch {
    return undefined;
  }
};

/** The input to show: a `hashline_edit` names the lines it takes away by number, so each edit gets them beside it. */
export const inputWithLinesNow = (cwd: string, { toolName, input }: Omit<CodeAgentToolCall, "toolCallId">) => {
  const target = stringArg(input, "path");
  if (toolName !== "hashline_edit" || !target || !isRecord(input) || !Array.isArray(input.edits)) return input;
  const source = sourceOf(path.resolve(cwd, target.replace(/^@/, "")));
  const edits = input.edits.map((edit: unknown) => {
    if (!isRecord(edit) || (edit.op !== "replace" && edit.op !== "delete")) return edit;
    const { content, ...rest } = edit;
    const lines = source === undefined ? undefined : HashlineCore.linesAt(source, edit);
    return {
      ...rest,
      [label]: lines?.join("\n") ?? "The file does not have the lines these anchors name, so this edit would fail.",
      ...(content === undefined ? {} : { content }),
    };
  });
  return { ...input, edits };
};
