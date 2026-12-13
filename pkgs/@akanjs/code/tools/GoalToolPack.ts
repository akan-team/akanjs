import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type {
  AgentBeforeSettleEvent,
  BoundaryResult,
  ExtensionAPI,
  InlineExtension,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export type GoalStepStatus = "pending" | "in_progress" | "done" | "skipped" | "failed";

export interface GoalStep {
  title: string;
  status: GoalStepStatus;
}

export interface StoredGoal {
  objective: string;
  autoContinue: boolean;
  steps: GoalStep[];
  updatedAt: number;
}

export interface GoalToolPackOptions {
  goalFile: () => string | undefined;
  maxContinuations?: number;
  onSteps?: (steps: GoalStep[]) => void;
}

export class GoalToolPack {
  static readonly createTool = "create_goal";
  static readonly stepsTool = "update_steps";
  static readonly getTool = "get_goal";

  readonly #options: GoalToolPackOptions;
  readonly #maxContinuations: number;
  #goal: StoredGoal | null = null;
  #continuations = 0;

  constructor(options: GoalToolPackOptions) {
    this.#options = options;
    this.#maxContinuations = options.maxContinuations ?? 6;
  }

  get current(): StoredGoal | null {
    return this.#goal ?? this.#load();
  }

  names() {
    return [GoalToolPack.createTool, GoalToolPack.stepsTool, GoalToolPack.getTool];
  }

  extension(): InlineExtension {
    return {
      name: "akan-goal-steps",
      factory: (pi: ExtensionAPI) => {
        pi.on("before_agent_start", () => {
          this.#continuations = 0;
          return undefined;
        });
        pi.on("agent_before_settle", (event) => this.#beforeSettle(event));
        pi.registerTool({
          name: GoalToolPack.createTool,
          label: "Create Goal",
          description:
            "Declare a persistent multi-step goal and optional autonomous continuation until all steps are done.",
          promptSnippet: "create_goal: record an objective and ordered steps",
          parameters: Type.Object({
            objective: Type.String(),
            steps: Type.Array(Type.String(), { minItems: 1 }),
            autoContinue: Type.Optional(Type.Boolean()),
          }),
          execute: async (_id, params) => {
            const steps: GoalStep[] = params.steps.map((title, idx) => ({
              title,
              status: idx === 0 ? "in_progress" : "pending",
            }));
            this.#save({
              objective: params.objective,
              autoContinue: !!params.autoContinue,
              steps,
              updatedAt: Date.now(),
            });
            return { content: [{ type: "text", text: this.#render() }], details: undefined };
          },
        });
        pi.registerTool({
          name: GoalToolPack.stepsTool,
          label: "Update Steps",
          description: "Replace the live step checklist showing current progress to the user.",
          promptSnippet: "update_steps: update the live step checklist",
          parameters: Type.Object({
            steps: Type.Array(
              Type.Object({
                title: Type.String(),
                status: Type.Union([
                  Type.Literal("pending"),
                  Type.Literal("in_progress"),
                  Type.Literal("done"),
                  Type.Literal("skipped"),
                  Type.Literal("failed"),
                ]),
              }),
              { minItems: 1, maxItems: 12 },
            ),
          }),
          execute: async (_id, params) => {
            const current = this.current;
            this.#save({
              objective: current?.objective ?? "Current task",
              autoContinue: current?.autoContinue ?? false,
              steps: params.steps as GoalStep[],
              updatedAt: Date.now(),
            });
            return { content: [{ type: "text", text: this.#render() }], details: undefined };
          },
        });
        pi.registerTool({
          name: GoalToolPack.getTool,
          label: "Get Goal",
          description: "Read the current goal and step checklist.",
          promptSnippet: "get_goal: inspect the active goal and remaining steps",
          parameters: Type.Object({}),
          execute: async () => ({
            content: [{ type: "text", text: this.current ? this.#render() : "No active goal." }],
            details: undefined,
          }),
        });
      },
    };
  }

  #beforeSettle(_event: AgentBeforeSettleEvent): BoundaryResult | undefined {
    const goal = this.current;
    if (!goal?.autoContinue || this.#continuations >= this.#maxContinuations) return undefined;
    const remaining = goal.steps.filter((step) => step.status === "pending" || step.status === "in_progress");
    if (!remaining.length) return undefined;
    this.#continuations += 1;
    const list = remaining.map((step) => `- [${step.status}] ${step.title}`).join("\n");
    return {
      entries: [
        {
          type: "custom_message",
          customType: "akan-goal-continue",
          content: `Goal continuation (${this.#continuations}/${this.#maxContinuations}): incomplete steps remain for "${goal.objective}":\n${list}\nContinue working until every step is done or explicitly blocked.`,
          display: false,
        },
      ],
      continue: true,
    };
  }

  #save(goal: StoredGoal) {
    this.#goal = goal;
    this.#options.onSteps?.(goal.steps);
    const file = this.#options.goalFile();
    if (!file) return;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(goal, null, 2), "utf8");
    } catch {
      return;
    }
  }

  #load(): StoredGoal | null {
    const file = this.#options.goalFile();
    if (!file || !existsSync(file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredGoal;
      this.#goal = parsed;
      return parsed;
    } catch {
      return null;
    }
  }

  #render(): string {
    const goal = this.current;
    if (!goal) return "No active goal.";
    const mark: Record<GoalStepStatus, string> = {
      pending: "[ ]",
      in_progress: "[~]",
      done: "[x]",
      skipped: "[-]",
      failed: "[!]",
    };
    return [goal.objective, ...goal.steps.map((step) => `${mark[step.status]} ${step.title}`)].join("\n");
  }
}
