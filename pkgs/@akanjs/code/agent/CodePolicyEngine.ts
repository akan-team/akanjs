import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { stringArg } from "./stringArg";
import { WorkspaceTrust } from "./WorkspaceTrust";

export type PolicyEffect = "allow" | "ask" | "deny";

export interface CodePolicyRule {
  tool: string;
  match?: string;
  effect: PolicyEffect;
  reason?: string;
}

export interface CodePolicyConfig {
  rules?: CodePolicyRule[];
  restrictedFolders?: string[];
}

export interface PolicyEvaluation {
  effect?: PolicyEffect;
  reason?: string;
  restricted?: boolean;
}

const stripJsonc = (raw: string) => raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/.*$/gm, "$1");

const matchesPattern = (pattern: string, value: string): boolean => {
  if (pattern === "*") return true;
  if (pattern.endsWith(" *")) {
    const base = pattern.slice(0, -2);
    if (value === base || value.startsWith(`${base} `)) return true;
  }
  return new Bun.Glob(pattern).match(value);
};

const expandTarget = (value: string): string => {
  const cleaned = value.replace(/^@/, "");
  if (/^file:\/\//.test(cleaned)) {
    try {
      return fileURLToPath(cleaned);
    } catch {
      return cleaned;
    }
  }
  return cleaned.startsWith("~/") ? path.join(homedir(), cleaned.slice(2)) : cleaned;
};

const targetsOf = (args: unknown): string[] => {
  const out: string[] = [];
  for (const key of ["path", "file", "cwd"] as const) {
    const v = stringArg(args, key);
    if (v) out.push(v);
  }
  if (args && typeof args === "object" && "paths" in args && Array.isArray((args as { paths?: unknown }).paths)) {
    for (const item of (args as { paths: unknown[] }).paths) {
      if (typeof item === "string" && item.trim()) out.push(item);
    }
  }
  return out;
};

const subjectOf = (toolName: string, args: unknown): string => {
  if (toolName === "bash" || toolName === "shell_start") return stringArg(args, "command") ?? "";
  if (toolName === "shell_write") return stringArg(args, "input") ?? "";
  return (
    stringArg(args, "path") ??
    stringArg(args, "file") ??
    stringArg(args, "cwd") ??
    stringArg(args, "url") ??
    JSON.stringify(args ?? {})
  );
};

export class CodeApprovalCache {
  readonly #file: string;
  #data: Record<string, string[]> = {};

  constructor(filePath?: string) {
    this.#file = filePath ?? path.join(akanCodePaths.globalDir(), "approvals.json");
    this.#load();
  }

  has(workspaceRoot: string, key: string): boolean {
    const list = this.#data[path.resolve(workspaceRoot)] ?? [];
    return list.includes(key);
  }

  list(workspaceRoot: string): string[] {
    return [...(this.#data[path.resolve(workspaceRoot)] ?? [])].sort();
  }

  grant(workspaceRoot: string, key: string) {
    const root = path.resolve(workspaceRoot);
    const set = new Set(this.#data[root] ?? []);
    set.add(key);
    this.#data[root] = [...set].sort();
    this.#save();
  }

  clear(workspaceRoot: string) {
    const root = path.resolve(workspaceRoot);
    const prev = this.#data[root]?.length ?? 0;
    delete this.#data[root];
    this.#save();
    return prev;
  }

  #load() {
    if (!existsSync(this.#file)) return;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.#file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
        this.#data = parsed as Record<string, string[]>;
    } catch {
      this.#data = {};
    }
  }

  #save() {
    try {
      mkdirSync(path.dirname(this.#file), { recursive: true, mode: 0o700 });
      writeFileSync(this.#file, `${JSON.stringify(this.#data, null, 2)}\n`, { mode: 0o600 });
      chmodSync(this.#file, 0o600);
    } catch {
      return;
    }
  }
}

export class CodePolicyEngine {
  readonly #userRules: CodePolicyRule[];
  readonly #workspaceRules: CodePolicyRule[];
  readonly #restricted: string[];

  constructor(options: { user?: CodePolicyConfig; workspace?: CodePolicyConfig; workspaceRoot: string }) {
    this.#userRules = options.user?.rules ?? [];
    this.#workspaceRules = options.workspace?.rules ?? [];
    const folders = [...(options.user?.restrictedFolders ?? []), ...(options.workspace?.restrictedFolders ?? [])];
    this.#restricted = folders.map((folder) => path.resolve(options.workspaceRoot, folder));
  }

  static load(workspaceRoot: string, options: { trustWorkspace?: boolean } = {}): CodePolicyEngine {
    const read = (file: string): CodePolicyConfig | undefined => {
      if (!existsSync(file)) return undefined;
      try {
        return JSON.parse(stripJsonc(readFileSync(file, "utf8"))) as CodePolicyConfig;
      } catch {
        return undefined;
      }
    };
    const user =
      read(path.join(akanCodePaths.globalDir(), "policy.jsonc")) ??
      read(path.join(akanCodePaths.globalDir(), "policy.json"));
    const rawWorkspace =
      read(path.join(workspaceRoot, ".akan", "code", "policy.jsonc")) ??
      read(path.join(workspaceRoot, ".akan", "code", "policy.json"));
    const trusted = options.trustWorkspace ?? WorkspaceTrust.isTrusted(workspaceRoot, "extensions");
    const workspace = rawWorkspace
      ? {
          ...rawWorkspace,
          rules: trusted ? rawWorkspace.rules : (rawWorkspace.rules ?? []).filter((r) => r.effect !== "allow"),
        }
      : undefined;
    return new CodePolicyEngine({ user, workspace, workspaceRoot });
  }

  isRestrictedPath(workspaceRoot: string, target: string | undefined): boolean {
    if (!target || !this.#restricted.length) return false;
    const absolute = path.resolve(workspaceRoot, expandTarget(target));
    const real = existsSync(absolute) ? realpathSync(absolute) : absolute;
    return this.#restricted.some((folder) => {
      const realFolder = existsSync(folder) ? realpathSync(folder) : folder;
      for (const [base, cand] of [
        [folder, absolute],
        [realFolder, real],
      ] as const) {
        const rel = path.relative(base, cand);
        if (!rel.startsWith("..") && !path.isAbsolute(rel)) return true;
      }
      return false;
    });
  }

  stripDeniedTools(toolNames: string[]): string[] {
    const all = [...this.#workspaceRules, ...this.#userRules];
    return toolNames.filter((name) => {
      const userDeny = this.#userRules.some((r) => r.effect === "deny" && !r.match && matchesPattern(r.tool, name));
      if (userDeny) return false;
      let last: PolicyEffect | undefined;
      for (const rule of all) {
        if (!rule.match && matchesPattern(rule.tool, name)) last = rule.effect;
      }
      return last !== "deny";
    });
  }

  evaluate(toolName: string, args: unknown, workspaceRoot: string): PolicyEvaluation {
    const subject = subjectOf(toolName, args);
    const restricted = targetsOf(args).some((target) => this.isRestrictedPath(workspaceRoot, target));

    for (const rule of this.#userRules) {
      if (rule.effect !== "deny") continue;
      if (!matchesPattern(rule.tool, toolName)) continue;
      if (rule.match && !matchesPattern(rule.match, subject)) continue;
      return { effect: "deny", reason: rule.reason ?? `Blocked by user policy rule for ${rule.tool}.`, restricted };
    }

    let matched: CodePolicyRule | undefined;
    for (const rule of [...this.#workspaceRules, ...this.#userRules]) {
      if (!matchesPattern(rule.tool, toolName)) continue;
      if (rule.match && !matchesPattern(rule.match, subject)) continue;
      matched = rule;
    }

    if (restricted && matched?.effect === "allow")
      return {
        effect: "ask",
        reason: "Target is inside a restricted folder and always requires approval.",
        restricted,
      };
    if (!matched) return restricted ? { effect: "ask", restricted } : {};
    return { effect: matched.effect, ...(matched.reason ? { reason: matched.reason } : {}), restricted };
  }
}
