import type { AkanCodeHost, AkanCodeStartOptions } from "@akanjs/code/host";
import { enterWorkspaceRoot, runner, type Workspace } from "@akanjs/devkit/commandDecorators";
import type { ContextRunner } from "../context/context.runner";
import { openBrowser } from "../openBrowser";
import { CodePackage } from "./codePackage";

export class CodeRunner extends runner("code") {
  async start(workspace: Workspace, prompt: string, options: AkanCodeStartOptions) {
    const office = options.profile === "office";
    if (!office) await enterWorkspaceRoot();
    //? An RPC host owns stdin and stdout, and --json promises stdout holds only JSON.
    const ask =
      !options.rpc &&
      !options.rpcListen &&
      !options.acp &&
      !options.json &&
      !!process.stdin.isTTY &&
      !!process.stdout.isTTY;
    const version = process.env.AKAN_VERSION ?? "";
    //? In a folder with no node_modules Bun resolves a missing package by installing it from npm into its cache.
    const searchDirs = office ? [import.meta.dir] : undefined;
    const { AkanCodeRunner } = await CodePackage.load(workspace, {
      version,
      ask,
      ...(searchDirs ? { searchDirs } : {}),
    });
    await new AkanCodeRunner(CodeRunner.host()).start(workspace, prompt, options);
  }

  static host(): AkanCodeHost {
    let context: Promise<ContextRunner> | undefined;
    const contextRunner = () =>
      (context ??= import("../context/context.runner").then(({ ContextRunner }) => new ContextRunner()));
    return {
      catalog: {
        list: async (mode) =>
          (await contextRunner()).listMcpTools(mode, { guidelineNames: await CodeRunner.#guidelineNames() }),
        call: async (workspace, name, args, mode) =>
          await (await contextRunner()).callMcpTool(workspace, name, args, { mode }),
      },
      openBrowser: (url) => void openBrowser(url),
    };
  }

  static async #guidelineNames() {
    try {
      const { Prompter } = await import("@akanjs/devkit/guideline/prompter");
      return await Prompter.listGuidelines();
    } catch {
      return [];
    }
  }
}
