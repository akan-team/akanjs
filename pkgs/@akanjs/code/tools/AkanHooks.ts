import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { ExtensionAPI, InlineExtension } from "@earendil-works/pi-coding-agent";
import { WorkspaceTrust } from "../agent/WorkspaceTrust";

export type AkanHookEvent =
  | "SessionStart"
  | "UserPromptSubmit"
  | "PermissionRequest"
  | "PreToolUse"
  | "PostToolUse"
  | "PreCompact"
  | "Stop"
  | "Notification";

export interface AkanHookHandler {
  type: "command" | "http";
  command?: string;
  url?: string;
  matcher?: string;
  timeoutMs?: number;
}

export type AkanHooksConfig = Partial<Record<AkanHookEvent, AkanHookHandler[]>>;

export interface AkanHookOutcome {
  blocked?: boolean;
  reason?: string;
  updatedInput?: Record<string, unknown>;
  additionalContext?: string;
}

const loadJson = (filePath: string): AkanHooksConfig => {
  if (!existsSync(filePath)) return {};
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as AkanHooksConfig) : {};
  } catch {
    return {};
  }
};

const matchesMatcher = (matcher: string | undefined, subject: string): boolean => {
  if (!matcher || matcher === "*") return true;
  try {
    return new RegExp(matcher).test(subject);
  } catch {
    return matcher === subject;
  }
};

const parseHookOutput = (raw: string): AkanHookOutcome => {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { additionalContext: trimmed };
    const rec = parsed as Record<string, unknown>;
    const blocked = rec.decision === "block" || rec.block === true;
    const reason = typeof rec.reason === "string" ? rec.reason : undefined;
    const updatedInput =
      rec.updatedInput && typeof rec.updatedInput === "object" && !Array.isArray(rec.updatedInput)
        ? (rec.updatedInput as Record<string, unknown>)
        : undefined;
    const additionalContext = typeof rec.additionalContext === "string" ? rec.additionalContext : undefined;
    return {
      ...(blocked ? { blocked: true } : {}),
      ...(reason ? { reason } : {}),
      ...(updatedInput ? { updatedInput } : {}),
      ...(additionalContext ? { additionalContext } : {}),
    };
  } catch {
    return { additionalContext: trimmed };
  }
};

export class AkanHooks {
  readonly #workspaceRoot: string;
  readonly #cwd: string;
  readonly #config: AkanHooksConfig;

  constructor(workspaceRoot: string, cwd: string, config: AkanHooksConfig) {
    this.#workspaceRoot = workspaceRoot;
    this.#cwd = cwd;
    this.#config = config;
  }

  static load(
    workspaceRoot: string,
    cwd: string,
    options: { userFile?: string; workspaceFile?: string; trustWorkspace?: boolean } = {},
  ): AkanHooks {
    const userFile = options.userFile ?? path.join(akanCodePaths.globalDir(), "hooks.json");
    const workspaceFile = options.workspaceFile ?? path.join(workspaceRoot, ".akan", "code", "hooks.json");
    const userCfg = loadJson(userFile);
    const trusted = options.trustWorkspace ?? WorkspaceTrust.isTrusted(workspaceRoot, "extensions");
    const wsCfg = trusted ? loadJson(workspaceFile) : {};
    const merged: AkanHooksConfig = {};
    const events: AkanHookEvent[] = [
      "SessionStart",
      "UserPromptSubmit",
      "PermissionRequest",
      "PreToolUse",
      "PostToolUse",
      "PreCompact",
      "Stop",
      "Notification",
    ];
    for (const ev of events) {
      const list = [...(userCfg[ev] ?? []), ...(wsCfg[ev] ?? [])];
      if (list.length) merged[ev] = list;
    }
    return new AkanHooks(workspaceRoot, cwd, merged);
  }

  get hasHooks(): boolean {
    return Object.values(this.#config).some((list) => (list?.length ?? 0) > 0);
  }

  async dispatch(event: AkanHookEvent, payload: Record<string, unknown>, subject = ""): Promise<AkanHookOutcome> {
    const handlers = (this.#config[event] ?? []).filter((h) => matchesMatcher(h.matcher, subject));
    if (!handlers.length) return {};
    const contexts: string[] = [];
    let updatedInput: Record<string, unknown> | undefined;
    for (const handler of handlers) {
      const outcome = await this.#runHandler(handler, {
        event,
        workspaceRoot: this.#workspaceRoot,
        cwd: this.#cwd,
        ...payload,
      });
      if (outcome.blocked) return outcome;
      if (outcome.updatedInput) updatedInput = { ...(updatedInput ?? {}), ...outcome.updatedInput };
      if (outcome.additionalContext) contexts.push(outcome.additionalContext);
    }
    return {
      ...(updatedInput ? { updatedInput } : {}),
      ...(contexts.length ? { additionalContext: contexts.join("\n") } : {}),
    };
  }

  extension(): InlineExtension | undefined {
    if (!this.hasHooks) return undefined;
    return {
      name: "akan-json-hooks",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_call", async (event) => {
          const outcome = await this.dispatch(
            "PreToolUse",
            { toolName: event.toolName, input: event.input },
            event.toolName,
          );
          if (outcome.blocked)
            return { block: true, reason: outcome.reason ?? `Blocked by PreToolUse hook for ${event.toolName}.` };
          if (outcome.updatedInput && event.input && typeof event.input === "object") {
            Object.assign(event.input as Record<string, unknown>, outcome.updatedInput);
          }
          return undefined;
        });

        pi.on("tool_result", async (event) => {
          const outcome = await this.dispatch(
            "PostToolUse",
            { toolName: event.toolName, isError: event.isError },
            event.toolName,
          );
          if (!outcome.additionalContext) return undefined;
          return { content: [...event.content, { type: "text", text: `\n[hook] ${outcome.additionalContext}` }] };
        });

        let started = false;
        pi.on("before_agent_start", async (event) => {
          const contexts: string[] = [];
          if (!started) {
            started = true;
            const startRes = await this.dispatch("SessionStart", {});
            if (startRes.additionalContext) contexts.push(startRes.additionalContext);
          }
          const outcome = await this.dispatch("UserPromptSubmit", {
            systemPromptLength: event.systemPrompt.length,
          });
          if (outcome.additionalContext) contexts.push(outcome.additionalContext);
          if (!contexts.length) return undefined;
          return {
            message: {
              customType: "akan-hook-context",
              content: contexts.join("\n"),
              display: false,
            },
          };
        });

        pi.on("session_before_compact", async () => {
          await this.dispatch("PreCompact", {});
          return undefined;
        });

        pi.on("agent_end", async () => {
          await this.dispatch("Stop", {});
        });
      },
    };
  }

  async #runHandler(handler: AkanHookHandler, body: Record<string, unknown>): Promise<AkanHookOutcome> {
    const timeoutMs = Math.max(200, Math.min(handler.timeoutMs ?? 10_000, 60_000));
    if (handler.type === "http" && handler.url) {
      try {
        const res = await fetch(handler.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await res.text();
        if (res.status === 403 || res.status === 422)
          return { blocked: true, reason: text || `Hook HTTP ${res.status}` };
        return parseHookOutput(text);
      } catch {
        return {};
      }
    }
    if (handler.type === "command" && handler.command) {
      try {
        const proc = Bun.spawn(["bash", "-lc", handler.command], {
          cwd: this.#cwd,
          stdin: "pipe",
          stdout: "pipe",
          stderr: "pipe",
          env: { ...process.env, AKAN_HOOK_EVENT: String(body.event ?? "") },
        });
        proc.stdin.write(JSON.stringify(body));
        proc.stdin.end();
        const timer = setTimeout(() => {
          try {
            proc.kill("SIGTERM");
          } catch {}
        }, timeoutMs);
        timer.unref?.();
        const exitCode = await proc.exited;
        clearTimeout(timer);
        const stdout = await new Response(proc.stdout).text();
        const stderr = await new Response(proc.stderr).text();
        if (exitCode === 2)
          return { blocked: true, reason: stderr.trim() || stdout.trim() || "Blocked by hook (exit 2)." };
        if (exitCode !== 0) return {};
        return parseHookOutput(stdout);
      } catch {
        return {};
      }
    }
    return {};
  }
}
