import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type {
  ExtensionAPI,
  InlineExtension,
  ToolResultEvent,
  ToolResultEventResult,
} from "@earendil-works/pi-coding-agent";
import { stringArg } from "../agent/stringArg";

interface ConditionalRule {
  source: string;
  realPath: string;
  hash: string;
  include: Bun.Glob[];
  exclude: Bun.Glob[];
  body: string;
}

export interface AkanDynamicRulesOptions {
  workspaceRoot: string;
  cwd: string;
  enabled: boolean;
}

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;
const trackedTools = new Set(["read", "write", "edit", "hashline_edit"]);

const sha256 = (text: string) => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(text);
  return hasher.digest("hex");
};

const realOf = (file: string) => {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
};

const parsePatterns = (frontmatter: string): string[] => {
  const lines = frontmatter.split(/\r?\n/);
  const found: string[] = [];
  let inList = false;
  for (const line of lines) {
    const keyMatch = /^(paths|globs)\s*:\s*(.*)$/.exec(line.trim());
    if (keyMatch) {
      inList = false;
      const raw = (keyMatch[2] ?? "").trim();
      if (!raw) {
        inList = true;
        continue;
      }
      const unwrapped = raw.replace(/^\[/, "").replace(/]$/, "");
      for (const piece of unwrapped.split(",")) {
        const cleaned = piece.trim().replace(/^["']|["']$/g, "");
        if (cleaned) found.push(cleaned);
      }
      continue;
    }
    if (inList) {
      const item = /^-\s+(.+)$/.exec(line.trim());
      if (item) {
        const cleaned = (item[1] ?? "").trim().replace(/^["']|["']$/g, "");
        if (cleaned) found.push(cleaned);
      } else if (line.trim() && !line.trim().startsWith("#")) {
        inList = false;
      }
    }
  }
  return found;
};

const expandBraces = (pattern: string): string[] => {
  const open = pattern.indexOf("{");
  const close = open >= 0 ? pattern.indexOf("}", open) : -1;
  if (close < 0) return [pattern];
  const head = pattern.slice(0, open);
  const tail = pattern.slice(close + 1);
  return pattern
    .slice(open + 1, close)
    .split(",")
    .flatMap((part) => expandBraces(`${head}${part}${tail}`));
};

export class AkanDynamicRules {
  readonly #options: AkanDynamicRulesOptions;
  readonly #rules: ConditionalRule[];
  readonly #injectedPaths = new Set<string>();
  readonly #injectedHashes = new Set<string>();
  readonly #activeBlocks: { source: string; body: string }[] = [];

  constructor(options: AkanDynamicRulesOptions) {
    this.#options = options;
    this.#rules = options.enabled ? AkanDynamicRules.#loadConditionalRules(options.workspaceRoot) : [];
  }

  reset() {
    this.#injectedPaths.clear();
    this.#injectedHashes.clear();
    this.#activeBlocks.length = 0;
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-dynamic-rules",
      factory: (pi: ExtensionAPI) => {
        pi.on("tool_result", (event) => this.#onToolResult(event));
        pi.on("context", (event) => {
          if (!this.#activeBlocks.length) return undefined;
          const already = event.messages.some(
            (message) =>
              message.role === "custom" &&
              "customType" in message &&
              message.customType === "akan-dynamic-rules-replay",
          );
          if (already) return undefined;
          const hasCompaction = event.messages.some((message) => message.role === "compactionSummary");
          if (!hasCompaction) return undefined;
          const text = this.#activeBlocks
            .map((block) => `<akan-context source="${block.source}">\n${block.body}\n</akan-context>`)
            .join("\n\n");
          return {
            messages: [
              ...event.messages,
              {
                role: "custom",
                customType: "akan-dynamic-rules-replay",
                content: text,
                display: false,
                timestamp: Date.now(),
              } as never,
            ],
          };
        });
      },
    };
  }

  collectFor(targetPath: string): { source: string; body: string }[] {
    const root = path.resolve(this.#options.workspaceRoot);
    const absolute = path.resolve(this.#options.cwd, targetPath.replace(/^@/, ""));
    const relative = path.relative(root, absolute).replace(/\\/g, "/");
    if (relative.startsWith("..") || path.isAbsolute(relative)) return [];

    const additions: { source: string; body: string }[] = [];
    for (const entry of this.#walkUpDocs(root, absolute)) {
      if (this.#accept(entry.realPath, entry.hash, entry.source, entry.body))
        additions.push({ source: entry.source, body: entry.body });
    }
    for (const rule of this.#rules) {
      if (!rule.include.some((glob) => glob.match(relative))) continue;
      if (rule.exclude.some((glob) => glob.match(relative))) continue;
      if (this.#accept(rule.realPath, rule.hash, rule.source, rule.body))
        additions.push({ source: rule.source, body: rule.body });
    }
    return additions;
  }

  #accept(realPath: string, hash: string, source: string, body: string) {
    if (this.#injectedPaths.has(realPath) || this.#injectedHashes.has(hash)) return false;
    this.#injectedPaths.add(realPath);
    this.#injectedHashes.add(hash);
    this.#activeBlocks.push({ source, body });
    return true;
  }

  #onToolResult(event: ToolResultEvent): ToolResultEventResult | undefined {
    if (event.isError || !trackedTools.has(event.toolName)) return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    const additions = this.collectFor(target);
    if (!additions.length) return undefined;
    const block = additions
      .map((item) => `<akan-context source="${item.source}">\n${item.body}\n</akan-context>`)
      .join("\n\n");
    return {
      content: [...event.content, { type: "text", text: `\n\n${block}` }],
    };
  }

  #walkUpDocs(root: string, fileAbsolute: string) {
    const found: { source: string; realPath: string; hash: string; body: string }[] = [];
    let dir = path.dirname(fileAbsolute);
    while (dir.startsWith(root) && dir !== root) {
      if (existsSync(dir)) {
        try {
          const entries = readdirSync(dir).sort();
          for (const name of entries) {
            if (!name.endsWith(".abstract.md") && name !== "AGENTS.md" && name !== "CLAUDE.md") continue;
            const full = path.join(dir, name);
            const body = readFileSync(full, "utf8").trim();
            if (!body) continue;
            found.push({
              source: path.relative(root, full).replace(/\\/g, "/"),
              realPath: realOf(full),
              hash: sha256(body),
              body,
            });
          }
        } catch {
          return found;
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return found.reverse();
  }

  static #loadConditionalRules(workspaceRoot: string): ConditionalRule[] {
    const rules: ConditionalRule[] = [];
    const dirs = [
      { dir: path.join(workspaceRoot, ".claude", "rules"), ext: ".md" },
      { dir: path.join(workspaceRoot, ".cursor", "rules"), ext: ".mdc" },
    ];
    const walk = (dir: string, ext: string) => {
      if (!existsSync(dir)) return;
      for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full, ext);
          continue;
        }
        if (!entry.name.endsWith(ext)) continue;
        try {
          const raw = readFileSync(full, "utf8");
          const match = frontmatterPattern.exec(raw);
          if (!match) continue;
          const frontmatter = match[1] ?? "";
          if (/^alwaysApply\s*:\s*true\b/m.test(frontmatter)) continue;
          const patterns = parsePatterns(frontmatter);
          if (!patterns.length) continue;
          const body = (match[2] ?? "").trim();
          if (!body) continue;
          const include: Bun.Glob[] = [];
          const exclude: Bun.Glob[] = [];
          for (const rawPattern of patterns) {
            const negated = rawPattern.startsWith("!");
            const bodyPattern = negated ? rawPattern.slice(1) : rawPattern;
            for (const expanded of expandBraces(bodyPattern)) {
              const glob = new Bun.Glob(expanded);
              if (negated) exclude.push(glob);
              else include.push(glob);
            }
          }
          if (!include.length) continue;
          rules.push({
            source: path.relative(workspaceRoot, full).replace(/\\/g, "/"),
            realPath: realOf(full),
            hash: sha256(body),
            include,
            exclude,
            body,
          });
        } catch {}
      }
    };
    for (const item of dirs) walk(item.dir, item.ext);
    return rules;
  }
}
