import path from "node:path";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { FILE_WRITE_TOOLS, isCommandTool } from "./CodeToolKind";
import { stringArg } from "./stringArg";

export interface CodeCommandWatchOptions {
  /** `akan verify` after a turn: it fixes what the session wrote and what Akan generates, and touches nothing else. */
  isCheck?: boolean;
}

export interface CodeChangeRecorder {
  //? Each returns what to call once the write is over. Nothing has to wait for the end of a command.
  watchFile(file: string): () => void;
  watchCommand(options?: CodeCommandWatchOptions): Promise<() => Promise<void>>;
}

export class CodeAgentChanges {
  recorder: CodeChangeRecorder | undefined;
  #held: Promise<unknown> | undefined;

  //? A checkpoint still being taken would hold the edits of a tool that runs meanwhile.
  holdTools(ready: Promise<unknown>) {
    this.#held = ready.catch(() => undefined);
  }

  async released(signal?: AbortSignal) {
    if (!this.#held || signal?.aborted) return;
    const stopped = Promise.withResolvers<void>();
    signal?.addEventListener("abort", () => stopped.resolve(), { once: true });
    await Promise.race([this.#held, stopped.promise]);
  }

  //? The last of a session's extensions: a call another one refuses is never watched, a file another one formats is.
  extension(cwd: string): InlineExtension {
    const running = new Map<string, () => unknown>();
    const end = (id: string) => {
      void running.get(id)?.();
      running.delete(id);
    };
    return {
      name: "akan-changes",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", async ({ toolCallId, toolName, input }) => {
          const ended = await this.#begin(toolName, input, cwd);
          if (ended) running.set(toolCallId, ended);
        });
        pi.on("tool_result", ({ toolCallId }) => end(toolCallId));
        //? The engine reports no result for a call that is stopped right after its `tool_call`.
        pi.on("agent_end", () => [...running.keys()].forEach(end));
      },
    };
  }

  async duringCheck<Result>(run: () => Promise<Result>): Promise<Result> {
    const ended = await this.recorder?.watchCommand({ isCheck: true });
    try {
      return await run();
    } finally {
      void ended?.();
    }
  }

  async #begin(toolName: string, input: unknown, cwd: string) {
    if (isCommandTool(toolName)) return await this.recorder?.watchCommand();
    const target = FILE_WRITE_TOOLS.has(toolName) ? stringArg(input, "path") : undefined;
    return target ? this.recorder?.watchFile(path.resolve(cwd, target.replace(/^@/, ""))) : undefined;
  }
}
