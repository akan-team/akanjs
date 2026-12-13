import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { CodeAgentProfile } from "akanjs/common";
import { CodeAgentAllowed } from "./CodeAgentAllowed";
import { CodeAgentCommandLine } from "./CodeAgentCommandLine";
import type { CodePolicyEngine } from "./CodePolicyEngine";
import { codeAgentHostListed, codeAgentHostOf, codeAgentIsLoopback } from "./codeAgentHosts";
import { stringArg } from "./stringArg";

const writeTools = new Set(["write", "edit", "hashline_edit", "ast_apply", "akan_rename_source_key"]);
const commandTools = new Set(["bash", "shell_start", "shell_write"]);
// A client in command position (after a separator, `sh -c '`, `-exec`), past `VAR=value` and wrappers like `timeout 5`.
// Gaps are spaces and tabs only: a newline is itself a separator, and letting `\s` take it too backtracks polynomially.
const networkClients = new RegExp(
  String.raw`(?:^[ \t]*|[\n;&|(\`{][ \t]*|\s-\w*c\s+['"][ \t]*|\s-exec(?:dir)?\s+)(?:(?:[A-Za-z_]\w*=\S*|${CodeAgentCommandLine.wrappers.join("|")}|-\S+|\d\S*)[ \t]+)*(?:[^\s;&|()\`'"]*\/)?(${CodeAgentCommandLine.networkClients.join("|")})(?=$|[\s;&|)\`'"])`,
  "g",
);
const urlPattern = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"`<>|;&()]+/gi;
// curl and wget read a `host:port` argument without a scheme as http.
const hostPortPattern = /(?<=^|[\s'"=])(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+):\d{1,5}(?=[/?#\s'"]|$)/gi;
// A glob in a command that also matches these names is a broad sweep (`*.ts`), not an aim at one secret file.
const ordinaryNames = ["index.ts", "a.ts", "a.tsx", "a.js", "a.json", "a.yaml", "a.md", "a.txt", "a.log", "README"];

export interface GateVerdict {
  /** `undefined` means the call may run without asking. */
  block?: string;
  approval?: string;
  /** Refused, not run, when nobody can be asked: the call would leave the machine. */
  strict?: boolean;
  restricted?: boolean;
  /** The command names an "allow for this session" answer stops asking about; absent when that answer is not offered. */
  remember?: string[];
}

interface NameRule {
  glob: Bun.Glob;
  samples: string[];
}

// Gated here, not in the engine's file-ops port: a throw there reads to the model as a tool bug, and it retries.
export class CodeAgentGate {
  readonly allowed = new CodeAgentAllowed();
  readonly #profile: CodeAgentProfile;
  readonly #realRoot: string;
  readonly #dirs: string[];
  readonly #deny: Bun.Glob[];
  readonly #allow: Bun.Glob[];
  readonly #deniedFragments: string[];
  readonly #nameRules: NameRule[];
  readonly #readOnly: string[] = [];
  readonly #policy: CodePolicyEngine | undefined;

  constructor(profile: CodeAgentProfile, policy?: CodePolicyEngine) {
    this.#profile = profile;
    this.#policy = policy;
    this.#realRoot = CodeAgentGate.#real(path.resolve(profile.paths.root));
    this.#dirs = (profile.paths.dirs ?? []).map((dir) =>
      path.resolve(profile.paths.root, CodeAgentGate.#expandPath(dir)),
    );
    const home = homedir();
    const codeHome = path.resolve(akanCodePaths.globalDir());
    const patterns = [
      ...(profile.paths.deny ?? []).map((pattern) =>
        pattern.startsWith("~/") ? path.join(home, pattern.slice(2)) : pattern,
      ),
      ...(profile.paths.deny?.length ? [`${codeHome}/**`] : []),
    ];
    this.#deny = patterns.map((pattern) => new Bun.Glob(pattern));
    this.#allow = (profile.paths.allow ?? []).map((pattern) => new Bun.Glob(pattern));
    this.#deniedFragments = [
      ...new Set(
        (profile.paths.deny ?? [])
          .flatMap(CodeAgentGate.#expandBraces)
          .flatMap((pattern) => CodeAgentGate.#fragmentsOf(pattern, home)),
      ),
    ].filter(Boolean);
    this.#nameRules = (profile.paths.deny ?? []).flatMap((pattern) => {
      const name = /^\*\*\/([^/]+)$/.exec(pattern)?.[1];
      if (!name || name === "**") return [];
      const samples = CodeAgentGate.#expandBraces(name).map((entry) => entry.replace(/[*?]/g, "x"));
      return [{ glob: new Bun.Glob(name), samples }];
    });
  }

  /** A folder of the agent's own record, such as its compaction transcripts: readable wherever it is, never written. */
  allowReading(dir: string) {
    this.#readOnly.push(path.resolve(dir));
  }

  verdict(toolName: string, args: unknown): GateVerdict {
    for (const target of CodeAgentGate.#targetsOf(args)) {
      const denied = this.#isOwnRecord(target)
        ? writeTools.has(toolName)
          ? "This folder is the agent's own record of the session, which is read-only."
          : undefined
        : this.#deniedReason(target);
      if (denied) return { block: denied };
    }
    const command = stringArg(args, "command") ?? (toolName === "shell_write" ? stringArg(args, "input") : undefined);
    if (command) {
      const denied = this.#deniedCommandReason(command);
      if (denied) return { block: denied };
    }
    const network = this.#networkApproval(toolName, args, command);
    if (network) return { approval: network, strict: true };
    const policyHit = this.#policy?.evaluate(toolName, args, this.#profile.paths.root);
    if (policyHit?.effect === "deny") return { block: policyHit.reason ?? `Blocked by policy for ${toolName}.` };
    if (policyHit?.effect === "allow") return {};
    if (policyHit?.effect === "ask")
      return {
        approval: CodeAgentGate.#summarize(toolName, args),
        ...(policyHit.restricted ? { strict: true, restricted: true } : {}),
      };
    if (!this.#needsApproval(toolName)) return {};
    const names = command && commandTools.has(toolName) ? CodeAgentGate.#allowable(command) : undefined;
    const remember = names && this.allowed.missing(names);
    if (remember && !remember.length) return {};
    return { approval: CodeAgentGate.#summarize(toolName, args), ...(remember ? { remember } : {}) };
  }

  unattendedRefusal(toolName: string, verdict: GateVerdict): string | undefined {
    if (verdict.restricted) return "This target is inside a restricted folder and requires interactive user approval.";
    if (verdict.strict)
      return "This reaches a host outside the profile's list, which needs the user's approval, and nobody can be asked in this session. Use a listed host, or say what you need fetched.";
    if (commandTools.has(toolName) && !verdict.remember)
      return "This shell command always requires approval (destructive, publishing, wrapper, redirection or unparseable) and cannot run unattended. Pass --no-ask-commands if intended.";
    return undefined;
  }

  static #targetsOf(args: unknown): string[] {
    const out: string[] = [];
    for (const key of ["path", "file", "cwd"] as const) {
      const value = stringArg(args, key);
      if (value) out.push(value);
    }
    if (args && typeof args === "object" && "paths" in args) {
      const raw = (args as { paths?: unknown }).paths;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          if (typeof item === "string" && item.trim()) out.push(item);
        }
      }
    }
    return out;
  }

  // The network pattern is asked as well as the reader: either one naming a client keeps the line asked about.
  static #allowable(command: string) {
    return CodeAgentGate.#networkClientsIn(command).length ? undefined : CodeAgentCommandLine.allowable(command);
  }

  static #networkClientsIn(command: string) {
    return [...command.matchAll(networkClients)].map((match) => match[1]);
  }

  // A speed bump, not a boundary: a shell reaches any path; the real boundary is the `pod` profile's container.
  // It stops the obvious accident (`cat .env`) from persisting a live key into the transcript.
  #deniedCommandReason(command: string) {
    const hit =
      this.#deniedFragments.find((fragment) => command.includes(fragment)) ??
      CodeAgentGate.#wordsOf(command).find((word) => this.#namesDeniedFile(word));
    if (!hit) return undefined;
    return `The command names "${hit}", which the profile's deny list covers. Ask the user for the value instead of reading the file.`;
  }

  #namesDeniedFile(word: string) {
    const expanded = CodeAgentGate.#expandHome(word);
    const name = path.basename(expanded);
    if (/[*?[{]/.test(name)) {
      const swept = new Bun.Glob(name);
      if (ordinaryNames.some((ordinary) => swept.match(ordinary))) return false;
      return this.#nameRules.some((rule) => rule.samples.some((sample) => swept.match(sample)));
    }
    const absolute = path.resolve(this.#profile.paths.root, expanded);
    return this.#deny.some((glob) => glob.match(expanded) || glob.match(absolute));
  }

  #isOwnRecord(target: string) {
    if (!this.#readOnly.length) return false;
    const absolute = path.resolve(this.#profile.paths.root, CodeAgentGate.#expandPath(target));
    return this.#readOnly.some((dir) => !CodeAgentGate.#escapes(path.relative(dir, absolute)));
  }

  #deniedReason(target: string) {
    const absolute = path.resolve(this.#profile.paths.root, CodeAgentGate.#expandPath(target));
    const relative = path.relative(path.resolve(this.#profile.paths.root), absolute);
    if (
      CodeAgentGate.#escapes(relative) &&
      !this.#dirs.some((dir) => !CodeAgentGate.#escapes(path.relative(dir, absolute)))
    )
      return this.#dirs.length
        ? `Path is outside the agent root (${this.#profile.paths.root}) and the added directories (${this.#dirs.join(", ")}).`
        : `Path is outside the agent root (${this.#profile.paths.root}).`;
    // The deny list also judges the real path, so a link inside the root cannot lend a denied file an innocent name;
    // the root is judged as written, since a linked package or lib leads out of it on purpose.
    const real = CodeAgentGate.#real(absolute);
    const candidates = [
      [absolute, relative],
      [real, path.relative(this.#realRoot, real)],
    ];
    if (candidates.some(([candidate, rel]) => this.#deny.some((glob) => glob.match(candidate) || glob.match(rel))))
      return "Path is on the profile's deny list (secrets and environment files are never readable).";
    if (this.#allow.length && !this.#allow.some((glob) => glob.match(absolute) || glob.match(relative)))
      return "Path is outside the profile's allow list.";
    return undefined;
  }

  static #escapes(relative: string) {
    return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  }

  #networkApproval(toolName: string, args: unknown, command?: string) {
    const quiet = this.#profile.network.askOutside;
    if (!quiet) return undefined;
    if (toolName === "web_fetch") {
      const url = stringArg(args, "url");
      const host = url ? codeAgentHostOf(url) : undefined;
      if (!host || codeAgentIsLoopback(host) || codeAgentHostListed(host, quiet)) return undefined;
      return `fetch ${url}`;
    }
    if (!command || !commandTools.has(toolName)) return undefined;
    const clients = CodeAgentGate.#networkClientsIn(command);
    if (!clients.length) return undefined;
    // Only loopback is exempt here: a listed host still takes an upload under someone else's account.
    const hosts = [
      ...[...command.matchAll(urlPattern)].map((match) => codeAgentHostOf(match[0])),
      ...[...command.matchAll(hostPortPattern)].map((match) => codeAgentHostOf(`http://${match[0]}`)),
    ];
    const httpOnly = clients.every((client) => client === "curl" || client === "wget");
    if (httpOnly && hosts.length && hosts.every((host) => host && codeAgentIsLoopback(host))) return undefined;
    return `reach the network: ${command.slice(0, 200)}`;
  }

  #needsApproval(toolName: string) {
    switch (this.#profile.approval) {
      case "never":
        return false;
      case "writes":
        return writeTools.has(toolName);
      case "commands":
        return commandTools.has(toolName);
      case "all":
        return true;
      default:
        return false;
    }
  }

  // The engine's own path reading: `@` is stripped, `~` and `file://` expand, odd spaces become plain ones.
  static #expandPath(target: string) {
    const value = target.replace(/[  -   　]/g, " ").replace(/^@/, "");
    if (/^file:\/\//.test(value)) {
      try {
        return fileURLToPath(value);
      } catch {
        return value;
      }
    }
    return CodeAgentGate.#expandHome(value);
  }

  static #expandHome(value: string) {
    const home = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(value);
    return home ? path.join(homedir(), value.slice(home[0].length)) : value;
  }

  static #real(absolute: string) {
    const rest: string[] = [];
    let head = absolute;
    for (;;) {
      try {
        return path.join(realpathSync(head), ...rest);
      } catch {
        const parent = path.dirname(head);
        if (parent === head) return absolute;
        rest.unshift(path.basename(head));
        head = parent;
      }
    }
  }

  static #wordsOf(command: string) {
    return command.split(/[\s;&|<>()`'"=,@]+/).filter(Boolean);
  }

  static #expandBraces(pattern: string): string[] {
    const open = pattern.indexOf("{");
    const close = open >= 0 ? pattern.indexOf("}", open) : -1;
    if (close < 0) return [pattern];
    const head = pattern.slice(0, open);
    const tail = pattern.slice(close + 1);
    return pattern
      .slice(open + 1, close)
      .split(",")
      .flatMap((choice) => CodeAgentGate.#expandBraces(`${head}${choice}${tail}`));
  }

  // A glob cannot match a shell line, so a deny pattern is reduced to a literal; a mid-pattern wildcard is dropped.
  static #fragmentsOf(pattern: string, home: string) {
    if (pattern.startsWith("~/")) {
      const rest = pattern.slice(2).replace(/\/\*\*$/, "");
      return rest.includes("*")
        ? []
        : ["~/", "$HOME/", "$" + "{HOME}/", `${home}/`].map((prefix) => `${prefix}${rest}`);
    }
    const trimmed = pattern
      .replace(/^\*\*\//, "")
      .replace(/\/\*\*$/, "/")
      .replace(/^\*+/, "")
      .replace(/\*+$/, "");
    return trimmed.includes("*") ? [] : [trimmed];
  }

  static #summarize(toolName: string, args: unknown) {
    const record = (args ?? {}) as Record<string, unknown>;
    if (toolName === "bash" || toolName === "shell_start") return `run: ${String(record.command ?? "").slice(0, 200)}`;
    if (toolName === "shell_write") return `write stdin: ${String(record.input ?? "").slice(0, 200)}`;
    const target = stringArg(args, "path") ?? stringArg(args, "file") ?? stringArg(args, "cwd");
    return target ? `${toolName} ${target}` : toolName;
  }
}
