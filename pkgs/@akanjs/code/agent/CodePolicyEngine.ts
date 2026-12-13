import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { CodeAgentCommandLine } from "./CodeAgentCommandLine";
import { COMMAND_TOOLS } from "./CodeToolKind";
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

const realOrResolved = (absolute: string): string => {
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
};

const inside = (base: string, candidate: string): boolean => {
  const rel = path.relative(base, candidate);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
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

const normalizedPathCandidates = (workspaceRoot: string, target: string): string[] => {
  const root = path.resolve(workspaceRoot);
  const realRoot = realOrResolved(root);
  const abs = path.resolve(root, expandTarget(target));
  const real = realOrResolved(abs);
  const rel = path.relative(root, abs).replace(/\\/g, "/");
  const realRel = path.relative(realRoot, real).replace(/\\/g, "/");
  return [...new Set([abs, rel, real, realRel])];
};

const matchesSubcommand = (pattern: string, words: string[]): boolean => {
  if (!words.length) return false;
  const full = words.join(" ");
  const prog = words[0] ?? "";
  const base = [path.posix.basename(prog).toLowerCase(), ...words.slice(1)].join(" ");
  return matchesPattern(pattern, full) || matchesPattern(pattern, base);
};

const matchesRule = (rule: CodePolicyRule, toolName: string, args: unknown, workspaceRoot: string): boolean => {
  if (!matchesPattern(rule.tool, toolName)) return false;
  if (!rule.match) return true;
  const pattern = rule.match;

  if (COMMAND_TOOLS.has(toolName)) {
    const cmd = (stringArg(args, "command") ?? "").trim();
    if (!cmd) return false;
    const parsed = CodeAgentCommandLine.parse(cmd);
    if (rule.effect === "allow") {
      // Fail closed: `allow` applies only when the entire shell line parses cleanly and every sub-command matches.
      return !!parsed?.length && parsed.every((words) => matchesSubcommand(pattern, words));
    }
    if (parsed?.length) return parsed.some((words) => matchesSubcommand(pattern, words));
    // Unparseable shell syntax (heredoc, arithmetic, etc.): still enforce `deny`/`ask` across separator segments.
    const segments = cmd
      .split(/[;\n|&]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return (
      matchesPattern(pattern, cmd) ||
      segments.some((seg) => matchesSubcommand(pattern, seg.split(/\s+/).filter(Boolean)))
    );
  }

  const targets = targetsOf(args);
  if (targets.length) {
    const matchesTarget = (target: string) =>
      normalizedPathCandidates(workspaceRoot, target).some((cand) => matchesPattern(pattern, cand));
    return rule.effect === "allow" ? targets.every(matchesTarget) : targets.some(matchesTarget);
  }

  const subject = stringArg(args, "url") ?? JSON.stringify(args ?? {});
  return matchesPattern(pattern, subject);
};

const commandTokensOf = (command: string): string[] => {
  const parsed = CodeAgentCommandLine.parse(command);
  if (parsed?.length) return parsed.flat();
  return command.split(/[\s;&|<>()`'"=]+/).filter(Boolean);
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

  static parseFile(file: string): CodePolicyConfig | undefined {
    if (!existsSync(file)) return undefined;
    try {
      const parsed = Bun.JSONC.parse(readFileSync(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("Expected a JSON object at top level.");
      return parsed as CodePolicyConfig;
    } catch (error: unknown) {
      throw new Error(`Invalid policy file ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  static load(workspaceRoot: string, options: { trustWorkspace?: boolean } = {}): CodePolicyEngine {
    const user =
      CodePolicyEngine.parseFile(path.join(akanCodePaths.globalDir(), "policy.jsonc")) ??
      CodePolicyEngine.parseFile(path.join(akanCodePaths.globalDir(), "policy.json"));
    const rawWorkspace =
      CodePolicyEngine.parseFile(path.join(workspaceRoot, ".akan", "code", "policy.jsonc")) ??
      CodePolicyEngine.parseFile(path.join(workspaceRoot, ".akan", "code", "policy.json"));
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
    const real = realOrResolved(absolute);
    return this.#restricted.some((folder) => {
      const realFolder = realOrResolved(folder);
      return inside(folder, absolute) || inside(realFolder, real);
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
    let restricted = targetsOf(args).some((target) => this.isRestrictedPath(workspaceRoot, target));
    if (!restricted && COMMAND_TOOLS.has(toolName) && this.#restricted.length) {
      const cmd = stringArg(args, "command");
      if (cmd) restricted = commandTokensOf(cmd).some((tok) => this.isRestrictedPath(workspaceRoot, tok));
    }

    for (const rule of this.#userRules) {
      if (rule.effect !== "deny") continue;
      if (!matchesRule(rule, toolName, args, workspaceRoot)) continue;
      return { effect: "deny", reason: rule.reason ?? `Blocked by user policy rule for ${rule.tool}.`, restricted };
    }

    let matched: CodePolicyRule | undefined;
    for (const rule of [...this.#workspaceRules, ...this.#userRules]) {
      if (!matchesRule(rule, toolName, args, workspaceRoot)) continue;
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
