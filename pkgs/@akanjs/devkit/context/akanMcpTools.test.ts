import { describe, expect, test } from "bun:test";
import type { Workspace } from "../commandDecorators";
import { AkanMcpToolError } from "./akanMcpToolError";
import { type AkanMcpToolHost, callAkanMcpTool, listAkanMcpTools } from "./akanMcpTools";

const workspace = {} as Workspace;

const hostOf = (calls: string[]): AkanMcpToolHost => ({
  listWorkflows: () => {
    calls.push("listWorkflows");
    return { workflows: [] };
  },
  explainWorkflow: (workflow) => ({ workflow }),
  planWorkflow: () => Promise.reject(new Error("not planned")),
  applyWorkflow: () => Promise.reject(new Error("not applied")),
  validateWorkflow: () => Promise.reject(new Error("not validated")),
  repair: async (_workspace, kind, options) => {
    calls.push(`repair:${kind}:${options.app}`);
    return { status: "passed" };
  },
});

describe("callAkanMcpTool", () => {
  test("lists each tool's definition without its handler", () => {
    for (const tool of listAkanMcpTools("apply")) expect(Object.keys(tool)).not.toContain("handler");
  });

  test("runs the listed tool's handler with the host it is given", async () => {
    const calls: string[] = [];
    const host = hostOf(calls);
    expect(await callAkanMcpTool(workspace, "list_workflows", {}, { mode: "plan", host })).toEqual({ workflows: [] });
    expect(await callAkanMcpTool(workspace, "repair_generated", { app: "demo" }, { mode: "apply", host })).toEqual({
      status: "passed",
      next: { tool: "doctor_workspace", args: { strict: true } },
    });
    expect(calls).toEqual(["listWorkflows", "repair:generated:demo"]);
  });

  test("refuses a tool outside the mode, and one no mode lists", async () => {
    const host = hostOf([]);
    const codeOf = async (name: string) =>
      await callAkanMcpTool(workspace, name, {}, { mode: "readonly", host }).then(
        () => null,
        (error: unknown) => (error instanceof AkanMcpToolError ? error.code : "other"),
      );
    expect(await codeOf("list_workflows")).toBe("toolUnavailable");
    expect(await codeOf("drop_database")).toBe("unknownTool");
  });
});
