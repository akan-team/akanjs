import { mkdirSync } from "node:fs";
import path from "node:path";
import type { ExtensionAPI, InlineExtension, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import type { CodeAgentQuestion } from "akanjs/common";
import { Type } from "typebox";
import { FILE_WRITE_TOOLS, isMutatingTool } from "../agent/CodeToolKind";
import { realOrResolved } from "../agent/codePaths";
import { stringArg } from "../agent/stringArg";

export interface PlanModePackOptions {
  workspaceRoot: string;
  cwd: string;
  enabled: boolean;
  ask?: (question: Omit<CodeAgentQuestion, "questionId">) => Promise<string | undefined>;
  onNotice?: (message: string) => void;
}

export class PlanModePack {
  static readonly enterTool = "enter_plan_mode";
  static readonly exitTool = "exit_plan_mode";

  readonly #options: PlanModePackOptions;
  #active: boolean = false;
  #planPath: string | undefined;

  constructor(options: PlanModePackOptions) {
    this.#options = options;
  }

  get active() {
    return this.#active;
  }

  get planPath() {
    return this.#planPath;
  }

  get plansDir() {
    return path.join(this.#options.workspaceRoot, ".akan", "code", "plans");
  }

  names() {
    return this.#options.enabled ? [PlanModePack.enterTool, PlanModePack.exitTool] : [];
  }

  reset() {
    this.#active = false;
    this.#planPath = undefined;
  }

  enter(slug = "plan") {
    const clean = slug.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "plan";
    mkdirSync(this.plansDir, { recursive: true });
    this.#active = true;
    this.#planPath = path.join(this.plansDir, `${clean}.md`);
    this.#options.onNotice?.(
      `entered plan mode · write plan to ${path.relative(this.#options.workspaceRoot, this.#planPath)}`,
    );
    return this.#planPath;
  }

  exit() {
    this.#active = false;
    this.#options.onNotice?.("exited plan mode · edits unlocked");
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-plan-mode",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", (event) => this.#onToolCall(event));
        pi.registerTool({
          name: PlanModePack.enterTool,
          label: "Enter Plan Mode",
          description:
            "Enter read-only architectural planning mode. Product code writes, sub-agents, workflow apply, MCP tools, and shell commands are blocked; only markdown plan files under .akan/code/plans/ may be written until exit_plan_mode is approved.",
          promptSnippet: "enter_plan_mode: switch to read-only planning mode with .akan/code/plans/*.md writes only",
          parameters: Type.Object({
            slug: Type.Optional(Type.String({ description: "Short plan filename slug, e.g. 'auth-refactor'." })),
          }),
          execute: async (_id, params) => {
            const target = this.enter(params.slug);
            return {
              content: [
                {
                  type: "text",
                  text: `Plan mode active. Explore read-only and write your plan to ${target}. Call exit_plan_mode when ready for approval.`,
                },
              ],
              details: undefined,
            };
          },
        });
        pi.registerTool({
          name: PlanModePack.exitTool,
          label: "Exit Plan Mode",
          description: "Present the completed plan for approval and unlock normal code edits.",
          promptSnippet: "exit_plan_mode: submit the plan for user approval and return to build mode",
          parameters: Type.Object({
            summary: Type.String({ description: "Concise summary of the plan to approve." }),
          }),
          execute: async (_id, params) => {
            if (!this.#active)
              return { content: [{ type: "text", text: "Not currently in plan mode." }], details: undefined };
            if (!this.#options.ask) {
              return {
                content: [
                  {
                    type: "text",
                    text: "Cannot exit plan mode without an interactive approval handler. Ask the user to approve or run `/plan off`.",
                  },
                ],
                details: undefined,
                isError: true,
              };
            }
            const answer = await this.#options.ask({
              prompt: `Approve plan${this.#planPath ? ` (${path.basename(this.#planPath)})` : ""}? ${params.summary}`,
              kind: "confirm",
            });
            if (!answer || !/^(?:yes|y|true)$/i.test(answer.trim()))
              return {
                content: [{ type: "text", text: "Plan was not approved. Refine the plan and try again." }],
                details: undefined,
                isError: true,
              };
            this.exit();
            return {
              content: [{ type: "text", text: "Plan approved. Normal editing tools are now unlocked." }],
              details: undefined,
            };
          },
        });
      },
    };
  }

  #onToolCall(event: ToolCallEvent) {
    if (!this.#active || !isMutatingTool(event.toolName)) return undefined;
    if (FILE_WRITE_TOOLS.has(event.toolName)) {
      const target = stringArg(event.input, "path");
      if (target) {
        const absolute = path.resolve(this.#options.cwd, target.replace(/^@/, ""));
        const realWs = realOrResolved(this.#options.workspaceRoot);
        const expectedPlans = path.join(realWs, ".akan", "code", "plans");
        const realPlans = realOrResolved(this.plansDir);
        const realTarget = realOrResolved(absolute);
        const insidePlans = (base: string, cand: string) => {
          const rel = path.relative(base, cand);
          return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
        };
        if (
          realPlans === expectedPlans &&
          insidePlans(this.plansDir, absolute) &&
          insidePlans(realPlans, realTarget) &&
          realTarget.endsWith(".md")
        )
          return undefined;
      }
      return {
        block: true,
        reason: `Plan mode is active: only markdown files under ${this.plansDir} may be written. Call exit_plan_mode to unlock product code edits.`,
      };
    }
    return {
      block: true,
      reason: `Plan mode is active: "${event.toolName}" is blocked in read-only planning mode. Use read-only tools or call exit_plan_mode first.`,
    };
  }
}
