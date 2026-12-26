import { isRecord } from "akanjs/common";

export const stringArg = (args: unknown, key: "path" | "command" | "url" | "file" | "cwd") => {
  if (!isRecord(args)) return undefined;
  const value = args[key];
  return typeof value === "string" && value ? value : undefined;
};
