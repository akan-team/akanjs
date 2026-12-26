import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { Workspace } from "@akanjs/devkit/command";
import { type AkanToolCatalog, type AkanToolMode, AkanToolPack } from "./AkanToolPack";
import { AkanVerifier } from "./AkanVerifier";

interface RegisteredTool {
  name: string;
  promptSnippet: string;
  execute: (id: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;
}

const workspace = { workspaceRoot: "/repo" } as Workspace;
const calls: unknown[][] = [];
const catalog: AkanToolCatalog = {
  list: async (mode) => [
    { name: "find_module", description: "Finds a module. Reads only.", inputSchema: {} },
    ...(mode === "apply" ? [{ name: "apply_workflow", inputSchema: {} }] : []),
  ],
  call: async (...args) => {
    calls.push(args);
    return args[1] === "find_module" ? { path: "apps/demo/lib/user" } : "applied";
  },
};
const registeredFor = async (mode: AkanToolMode) => {
  const tools: RegisteredTool[] = [];
  const extension = new AkanToolPack({ workspace, cwd: "/repo", mode, catalog }).extension();
  const factory = typeof extension === "function" ? extension : extension.factory;
  await factory({ registerTool: (tool: RegisteredTool) => tools.push(tool) } as never);
  return tools;
};

afterEach(() => void calls.splice(0));

describe("AkanToolPack", () => {
  test("gives a reviewer only what its mode lists, under the names the session allows", async () => {
    for (const [mode, names] of [
      ["readonly", ["find_module", "akan_verify"]],
      ["apply", ["find_module", "apply_workflow", "akan_verify"]],
    ] as const) {
      const tools = await registeredFor(mode);
      expect(tools.map(({ name }) => name)).toEqual([...names]);
      expect(await new AkanToolPack({ workspace, cwd: "/repo", mode, catalog }).names()).toEqual([...names]);
      expect(tools.every(({ name, promptSnippet }) => promptSnippet.startsWith(`${name}: `))).toBe(true);
    }
  });

  test("calls a tool in the session's workspace and mode, and answers with its text or its JSON", async () => {
    const [find, apply] = await registeredFor("apply");
    expect(await find?.execute("call-1", { name: "user" })).toMatchObject({
      content: [{ type: "text", text: '{\n  "path": "apps/demo/lib/user"\n}' }],
    });
    expect(await apply?.execute("call-2")).toMatchObject({ content: [{ type: "text", text: "applied" }] });
    expect(calls).toEqual([
      [workspace, "find_module", { name: "user" }, "apply"],
      [workspace, "apply_workflow", {}, "apply"],
    ]);
  });

  test("hands a failed verify to the model as an error, and lets the turn that ends stop it", async () => {
    const verify = spyOn(AkanVerifier.prototype, "verify").mockResolvedValue({ ok: false, text: "verify failed" });
    try {
      const { signal } = new AbortController();
      const tool = (await registeredFor("readonly")).at(-1);
      expect(await tool?.execute("call-1", {}, signal)).toMatchObject({
        content: [{ type: "text", text: "verify failed" }],
        isError: true,
      });
      expect(verify).toHaveBeenCalledWith([], signal);
      verify.mockResolvedValue({ ok: true, text: "verify ok" });
      expect(await tool?.execute("call-2")).toMatchObject({ isError: false });
    } finally {
      verify.mockRestore();
    }
  });
});
