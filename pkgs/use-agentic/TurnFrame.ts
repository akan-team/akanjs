import type { AgentSessionOptions } from "./AgentSession";
import type { ContextBlock, RunnerRequest, SurfaceView } from "./types";
import { askUserTool } from "./wire/askUser";

export type TurnFrameContent = Omit<RunnerRequest, "messages" | "signal">;

export class TurnFrame {
  readonly #surface: SurfaceView;
  readonly #options: Pick<AgentSessionOptions, "instructions" | "buildContext">;
  /** The tool names the model was handed on the turn now running — what its calls were written against. */
  #listed: readonly string[] = [];

  constructor(surface: SurfaceView, options: Pick<AgentSessionOptions, "instructions" | "buildContext">) {
    this.#surface = surface;
    this.#options = options;
  }

  /** What rides every turn beside the transcript. Read per turn, because the screen it describes moves. */
  read(): TurnFrameContent {
    const { tools, guides } = this.#surface.snapshot();
    const instructions = [this.#options.instructions, ...guides].filter(Boolean).join("\n\n");
    return {
      tools: tools.some((tool) => tool.name === askUserTool.name) ? tools : [...tools, askUserTool],
      context: this.#options.buildContext?.(this.#surface) ?? TurnFrame.#defaultContext(this.#surface),
      ...(instructions ? { instructions } : {}),
    };
  }

  handOver(): TurnFrameContent {
    const frame = this.read();
    this.#listed = frame.tools.map((tool) => tool.name);
    return frame;
  }

  /**
   * Answered with the names that exist: a bare refusal sends a model guessing the next name. A screen that moved
   * since the turn's list was written is said so, since that call was written against the screen it left.
   */
  unknown(name: string): string {
    const shown = this.#surface.snapshot().tools.map((tool) => tool.name);
    const now = shown.includes(askUserTool.name) ? shown : [...shown, askUserTool.name];
    const listed = new Set(this.#listed);
    const moved = now.length !== listed.size || now.some((one) => !listed.has(one));
    return moved
      ? `Unknown tool: ${name}. The screen changed during this turn, so this call was written against tools that are no longer on it. The tools on screen now are listed with their arguments on your next turn — call one then by its exact name: ${now.join(", ")}.`
      : `Unknown tool: ${name}. Call only a tool listed to you, by its exact name — never a guessed one. Listed now: ${now.join(", ")}.`;
  }

  static #defaultContext(surface: SurfaceView): ContextBlock[] {
    const { resources, scopes } = surface.snapshot();
    return [
      ...(scopes.length ? [{ kind: "screen", scopes }] : []),
      ...(resources.length ? [{ kind: "resources", resources }] : []),
    ];
  }
}
