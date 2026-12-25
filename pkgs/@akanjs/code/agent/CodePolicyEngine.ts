import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import { CodeAgentCommandLine } from "./CodeAgentCommandLine";
import { realOrResolved } from "./codePaths";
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

const maxDenySubcommands = 256;
const shellNames = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const execFlags = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const shellKeywords = new Set([
  "{",
  "}",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "while",
  "until",
  "for",
  "in",
  "!",
]);

interface WrapperSpec {
  argFlags: Set<string>;
  positionalArgs?: number;
  durationPositional?: boolean;
  splitStringFlag?: boolean;
}

const wrapperSpecs = new Map<string, WrapperSpec>([
  ["env", { argFlags: new Set(["-u", "-C", "--unset", "--chdir"]), splitStringFlag: true }],
  [
    "sudo",
    { argFlags: new Set(["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-U", "--user", "--group", "--host", "--prompt"]) },
  ],
  ["doas", { argFlags: new Set(["-u", "-C"]) }],
  ["timeout", { argFlags: new Set(["-k", "-s", "--kill-after", "--signal"]), durationPositional: true }],
  ["nice", { argFlags: new Set(["-n", "--adjustment"]) }],
  ["ionice", { argFlags: new Set(["-c", "-n", "-p", "-P", "-u", "--class", "--classdata"]) }],
  ["stdbuf", { argFlags: new Set(["-i", "-o", "-e", "--input", "--output", "--error"]) }],
  ["watch", { argFlags: new Set(["-n", "--interval"]) }],
  [
    "xargs",
    {
      argFlags: new Set([
        "-I",
        "-L",
        "-n",
        "-P",
        "-d",
        "-E",
        "-s",
        "-a",
        "--max-args",
        "--max-procs",
        "--delimiter",
        "--replace",
      ]),
    },
  ],
  ["parallel", { argFlags: new Set(["-j", "--jobs", "-n", "-N", "-S", "-d", "--delimiter", "--colsep"]) }],
  ["chroot", { argFlags: new Set(["--userspec", "--groups"]), positionalArgs: 1 }],
  ["flock", { argFlags: new Set(["-w", "--timeout", "-E", "--conflict-exit-code"]), positionalArgs: 1 }],
  ["exec", { argFlags: new Set(["-a"]) }],
  ["time", { argFlags: new Set(["-f", "-o"]) }],
  ["command", { argFlags: new Set() }],
  ["nohup", { argFlags: new Set() }],
  ["setsid", { argFlags: new Set() }],
  ["unbuffer", { argFlags: new Set() }],
  ["busybox", { argFlags: new Set() }],
  ["builtin", { argFlags: new Set() }],
  ["coproc", { argFlags: new Set() }],
]);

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

const normalizedPathCandidates = (workspaceRoot: string, cwd: string, target: string): string[] => {
  const wsRoot = path.resolve(workspaceRoot);
  const cwdRoot = path.resolve(cwd);
  const realWs = realOrResolved(wsRoot);
  const realCwd = realOrResolved(cwdRoot);
  const abs = path.resolve(cwdRoot, expandTarget(target));
  const real = realOrResolved(abs);
  return [
    ...new Set([
      abs,
      real,
      path.relative(wsRoot, abs).replace(/\\/g, "/"),
      path.relative(realWs, real).replace(/\\/g, "/"),
      path.relative(cwdRoot, abs).replace(/\\/g, "/"),
      path.relative(realCwd, real).replace(/\\/g, "/"),
    ]),
  ];
};

const matchesSubcommand = (pattern: string, words: string[]): boolean => {
  if (!words.length) return false;
  const full = words.join(" ");
  const prog = words[0] ?? "";
  const base = [path.posix.basename(prog).toLowerCase(), ...words.slice(1)].join(" ");
  return matchesPattern(pattern, full) || matchesPattern(pattern, base);
};

interface ParsedDenyCommand {
  words: string[];
  readsStdin: boolean;
}

const tokenizeForDeny = (script: string): { commands: ParsedDenyCommand[]; nested: string[] } => {
  const commands: ParsedDenyCommand[] = [];
  const nested: string[] = [];
  let words: string[] = [];
  let readsStdin = false;
  let cur = "";
  let quote: "'" | '"' | null = null;
  const flushWord = () => {
    if (cur) {
      words.push(cur);
      cur = "";
    }
  };
  const flushCmd = (nextReadsStdin = false) => {
    flushWord();
    if (words.length) {
      commands.push({ words, readsStdin });
      words = [];
    }
    readsStdin = nextReadsStdin;
  };
  for (let i = 0; i < script.length; i += 1) {
    const ch = script[i] ?? "";
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < script.length) {
      cur += script[i + 1] ?? "";
      i += 1;
      continue;
    }
    if (ch === "$" && script[i + 1] === "(" && script[i + 2] !== "(") {
      let depth = 1;
      let j = i + 2;
      while (j < script.length && depth > 0) {
        if (script[j] === "\\" && j + 1 < script.length) {
          j += 2;
          continue;
        }
        if (script[j] === "(") depth += 1;
        else if (script[j] === ")") depth -= 1;
        j += 1;
      }
      const inner = script.slice(i + 2, depth === 0 ? j - 1 : j);
      if (inner.trim()) nested.push(inner);
      cur += script.slice(i, j);
      i = j - 1;
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      while (j < script.length && script[j] !== "`") {
        if (script[j] === "\\" && j + 1 < script.length) j += 2;
        else j += 1;
      }
      const inner = script.slice(i + 1, j);
      if (inner.trim()) nested.push(inner);
      cur += script.slice(i, Math.min(script.length, j + 1));
      i = j;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "<") {
      flushWord();
      readsStdin = true;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === ">") {
      flushWord();
      continue;
    }
    if (ch === "|") {
      const isLogicalOr = script[i + 1] === "|";
      if (isLogicalOr) i += 1;
      flushCmd(!isLogicalOr);
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "&" || ch === "{" || ch === "}" || ch === "(" || ch === ")") {
      flushCmd(false);
      continue;
    }
    cur += ch;
  }
  flushCmd(false);
  return { commands, nested };
};

interface DenyScanState {
  subcommands: string[][];
  nestedScripts: string[];
  hasDynamicProgram: boolean;
}

const pushSubcommand = (state: DenyScanState, words: string[]): boolean => {
  if (state.subcommands.length >= maxDenySubcommands) {
    state.hasDynamicProgram = true;
    return false;
  }
  state.subcommands.push(words);
  return true;
};

const stripLeadingWrappers = (rawWords: string[], state: DenyScanState): string[] => {
  let idx = 0;
  while (idx < rawWords.length) {
    const token = rawWords[idx] ?? "";
    if (shellKeywords.has(token) || /^[A-Za-z_]\w*=/.test(token)) {
      idx += 1;
      continue;
    }
    const base = path.posix.basename(token).toLowerCase();
    const spec = wrapperSpecs.get(base);
    if (!spec) break;
    idx += 1;
    let positionalsLeft = spec.positionalArgs ?? 0;
    let durationLeft = spec.durationPositional ? 1 : 0;
    while (idx < rawWords.length) {
      const arg = rawWords[idx] ?? "";
      if (arg === "--") {
        idx += 1;
        break;
      }
      if (spec.splitStringFlag && (arg === "-S" || arg === "--split-string") && idx + 1 < rawWords.length) {
        const splitScript = rawWords[idx + 1];
        if (splitScript) state.nestedScripts.push(splitScript);
        idx += 2;
        continue;
      }
      if (/^[A-Za-z_]\w*=/.test(arg)) {
        idx += 1;
        continue;
      }
      if (arg.startsWith("-")) {
        idx += !arg.includes("=") && spec.argFlags.has(arg) ? 2 : 1;
        continue;
      }
      if (durationLeft > 0 && /^\d+(?:\.\d+)?[smhd]?$/.test(arg)) {
        durationLeft -= 1;
        idx += 1;
        continue;
      }
      if (positionalsLeft > 0) {
        positionalsLeft -= 1;
        idx += 1;
        continue;
      }
      break;
    }
  }
  return rawWords.slice(idx);
};

const inspectShellCommand = (rest: string[], readsStdin: boolean, state: DenyScanState) => {
  let hasInlineScript = false;
  let hasScriptArg = false;
  for (let i = 1; i < rest.length; i += 1) {
    const tok = rest[i] ?? "";
    if (tok === "--") {
      if (i + 1 < rest.length) hasScriptArg = true;
      break;
    }
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(tok)) {
      hasInlineScript = true;
      let j = i + 1;
      while (j < rest.length && (rest[j] ?? "").startsWith("-")) {
        const cur = rest[j] ?? "";
        j += 1;
        if (cur === "--") break;
      }
      const body = rest[j];
      if (body) state.nestedScripts.push(body);
      break;
    }
    if (!tok.startsWith("-")) {
      hasScriptArg = true;
      break;
    }
  }
  // A shell reading commands from stdin (`echo rm | sh`, `bash <<< 'rm x'`, bare `sh`) cannot be statically matched.
  if (!hasInlineScript && (readsStdin || !hasScriptArg)) state.hasDynamicProgram = true;
};

const unwrapForDeny = (rawWords: string[], readsStdin: boolean, state: DenyScanState, depth: number) => {
  if (!rawWords.length || state.hasDynamicProgram) return;
  if (depth > 5) {
    state.hasDynamicProgram = true;
    return;
  }
  if (!pushSubcommand(state, rawWords)) return;
  const rest = stripLeadingWrappers(rawWords, state);
  if (!rest.length) return;
  if (rest.length !== rawWords.length && !pushSubcommand(state, rest)) return;
  const headBase = path.posix.basename(rest[0] ?? "").toLowerCase();
  if (headBase === "eval" && rest.length > 1) state.nestedScripts.push(rest.slice(1).join(" "));
  if (shellNames.has(headBase)) inspectShellCommand(rest, readsStdin, state);
  for (let i = 1; i < rest.length && !state.hasDynamicProgram; i += 1) {
    if (!execFlags.has(rest[i] ?? "")) continue;
    const end = rest.findIndex((tok, j) => j > i && (tok === ";" || tok === "+"));
    const sub = rest.slice(i + 1, end > i ? end : undefined);
    if (sub.length) unwrapForDeny(sub, false, state, depth + 1);
    i = end > i ? end : rest.length;
  }
};

const collectDenySubcommands = (
  script: string,
  state: DenyScanState = { subcommands: [], nestedScripts: [], hasDynamicProgram: false },
  depth = 0,
): DenyScanState => {
  if (depth > 5 || state.hasDynamicProgram) {
    state.hasDynamicProgram = true;
    return state;
  }
  const { commands, nested } = tokenizeForDeny(script);
  const startNested = state.nestedScripts.length;
  state.nestedScripts.push(...nested);
  for (const cmd of commands) {
    unwrapForDeny(cmd.words, cmd.readsStdin, state, depth);
    if (state.hasDynamicProgram) return state;
  }
  for (const words of state.subcommands) {
    if (/[$`]/.test(words[0] ?? "")) {
      state.hasDynamicProgram = true;
      return state;
    }
  }
  const toVisit = state.nestedScripts.slice(startNested);
  for (const sub of toVisit) {
    collectDenySubcommands(sub, state, depth + 1);
    if (state.hasDynamicProgram) return state;
  }
  return state;
};

const matchesRule = (
  rule: CodePolicyRule,
  toolName: string,
  args: unknown,
  workspaceRoot: string,
  cwd: string,
): boolean => {
  if (!matchesPattern(rule.tool, toolName)) return false;
  if (!rule.match) return true;
  const pattern = rule.match;

  if (COMMAND_TOOLS.has(toolName)) {
    const cmd = (stringArg(args, "command") ?? "").trim();
    if (!cmd) return false;
    if (rule.effect === "allow") {
      const parsed = CodeAgentCommandLine.parse(cmd);
      return !!parsed?.length && parsed.every((words) => matchesSubcommand(pattern, words));
    }
    const { subcommands, hasDynamicProgram } = collectDenySubcommands(cmd);
    if (hasDynamicProgram) return true;
    return matchesPattern(pattern, cmd) || subcommands.some((words) => matchesSubcommand(pattern, words));
  }

  const targets = targetsOf(args);
  if (targets.length) {
    const matchesTarget = (target: string) =>
      normalizedPathCandidates(workspaceRoot, cwd, target).some((cand) => matchesPattern(pattern, cand));
    return rule.effect === "allow" ? targets.every(matchesTarget) : targets.some(matchesTarget);
  }

  const subject = stringArg(args, "url") ?? JSON.stringify(args ?? {});
  return matchesPattern(pattern, subject);
};

// Combines parsed command words with separator-split tokens so `< file` redirect targets and `if=file` operands stay visible.
const commandTokensOf = (command: string): string[] => {
  const parsed = CodeAgentCommandLine.parse(command)?.flat() ?? [];
  const raw = command.split(/[\s;&|<>()`'"=]+/).filter(Boolean);
  return [...new Set([...parsed, ...raw])];
};

const isValidEffect = (value: unknown): value is PolicyEffect =>
  value === "allow" || value === "ask" || value === "deny";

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
  readonly #workspaceRoot: string;
  readonly #userRules: CodePolicyRule[];
  readonly #workspaceRules: CodePolicyRule[];
  readonly #restricted: string[];

  constructor(options: { user?: CodePolicyConfig; workspace?: CodePolicyConfig; workspaceRoot: string }) {
    this.#workspaceRoot = path.resolve(options.workspaceRoot);
    this.#userRules = options.user?.rules ?? [];
    this.#workspaceRules = options.workspace?.rules ?? [];
    const folders = [...(options.user?.restrictedFolders ?? []), ...(options.workspace?.restrictedFolders ?? [])];
    this.#restricted = folders.map((folder) => path.resolve(this.#workspaceRoot, folder));
  }

  get workspaceRoot() {
    return this.#workspaceRoot;
  }

  static parseFile(file: string): CodePolicyConfig | undefined {
    if (!existsSync(file)) return undefined;
    try {
      const parsed = Bun.JSONC.parse(readFileSync(file, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw new Error("Expected a JSON object at top level.");
      const rec = parsed as Record<string, unknown>;
      if (rec.rules !== undefined) {
        if (!Array.isArray(rec.rules)) throw new Error('"rules" must be an array.');
        for (const rule of rec.rules) {
          if (!rule || typeof rule !== "object" || Array.isArray(rule))
            throw new Error("Each policy rule must be an object.");
          const entry = rule as Record<string, unknown>;
          if (typeof entry.tool !== "string" || !isValidEffect(entry.effect))
            throw new Error('Each policy rule needs string "tool" and "effect" (allow|ask|deny).');
          if (entry.match !== undefined && typeof entry.match !== "string")
            throw new Error('Policy rule "match" must be a string.');
        }
      }
      if (rec.restrictedFolders !== undefined) {
        if (
          !Array.isArray(rec.restrictedFolders) ||
          !rec.restrictedFolders.every((folder) => typeof folder === "string")
        )
          throw new Error('"restrictedFolders" must be an array of strings.');
      }
      return parsed as CodePolicyConfig;
    } catch (error: unknown) {
      throw new Error(`Invalid policy file ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  static load(workspaceRoot: string, options: { trustWorkspace?: boolean } = {}): CodePolicyEngine {
    const user =
      CodePolicyEngine.parseFile(path.join(akanCodePaths.globalDir(), "policy.jsonc")) ??
      CodePolicyEngine.parseFile(path.join(akanCodePaths.globalDir(), "policy.json"));
    const trusted = options.trustWorkspace ?? WorkspaceTrust.isTrusted(workspaceRoot, "extensions");
    let rawWorkspace: CodePolicyConfig | undefined;
    try {
      rawWorkspace =
        CodePolicyEngine.parseFile(path.join(workspaceRoot, ".akan", "code", "policy.jsonc")) ??
        CodePolicyEngine.parseFile(path.join(workspaceRoot, ".akan", "code", "policy.json"));
    } catch (error: unknown) {
      if (trusted) throw error;
      process.stderr.write(`Warning: ignoring untrusted ${error instanceof Error ? error.message : String(error)}\n`);
    }
    const workspace = rawWorkspace
      ? {
          ...rawWorkspace,
          rules: trusted ? rawWorkspace.rules : (rawWorkspace.rules ?? []).filter((r) => r.effect !== "allow"),
        }
      : undefined;
    return new CodePolicyEngine({ user, workspace, workspaceRoot });
  }

  isRestrictedPath(cwd: string, target: string | undefined): boolean {
    if (!target || !this.#restricted.length) return false;
    const absolute = path.resolve(cwd, expandTarget(target));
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

  evaluate(toolName: string, args: unknown, cwd: string): PolicyEvaluation {
    let restricted = targetsOf(args).some((target) => this.isRestrictedPath(cwd, target));
    if (!restricted && COMMAND_TOOLS.has(toolName) && this.#restricted.length) {
      const cmd = stringArg(args, "command");
      if (cmd) restricted = commandTokensOf(cmd).some((tok) => this.isRestrictedPath(cwd, tok));
    }

    for (const rule of this.#userRules) {
      if (rule.effect !== "deny") continue;
      if (!matchesRule(rule, toolName, args, this.#workspaceRoot, cwd)) continue;
      return { effect: "deny", reason: rule.reason ?? `Blocked by user policy rule for ${rule.tool}.`, restricted };
    }

    let matched: CodePolicyRule | undefined;
    for (const rule of [...this.#workspaceRules, ...this.#userRules]) {
      if (!matchesRule(rule, toolName, args, this.#workspaceRoot, cwd)) continue;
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
