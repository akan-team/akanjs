import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ExtensionAPI, InlineExtension, ToolCallEvent } from "@earendil-works/pi-coding-agent";
import { FILE_WRITE_TOOLS } from "./CodeToolKind";
import { stringArg } from "./stringArg";

export interface AkanTtsrRule {
  id: string;
  description: string;
  pathGlobs: Bun.Glob[];
  excludeGlobs?: Bun.Glob[];
  pattern: RegExp;
  remediation: string;
}

export interface AkanTtsrOptions {
  workspaceRoot: string;
  cwd: string;
  enabled: boolean;
  maxInterruptsPerRule?: number;
}

const appOrLibTs = [new Bun.Glob("apps/**/*.{ts,tsx}"), new Bun.Glob("libs/**/*.{ts,tsx}")];
const appOrLibTsx = [new Bun.Glob("apps/**/*.tsx"), new Bun.Glob("libs/**/*.tsx")];
const testExcludes = [new Bun.Glob("**/*.test.{ts,tsx}"), new Bun.Glob("**/*.spec.{ts,tsx}")];

const builtinRules: AkanTtsrRule[] = [
  {
    id: "no-throw-raw-error",
    description: "Throwing raw Error instead of typed Akan Err",
    pathGlobs: appOrLibTs,
    excludeGlobs: testExcludes,
    pattern: /\bthrow\s+new\s+Error\s*\(/,
    remediation:
      'Throw `new Err("<module>.error.<key>")` registered in the module dictionary `.error({})` instead of `throw new Error(...)`.',
  },
  {
    id: "no-import-common-err",
    description: "Importing untyped Err from akanjs/common",
    pathGlobs: appOrLibTs,
    excludeGlobs: testExcludes,
    pattern: /\bimport\s*\{[^}]*\bErr\b[^}]*\}\s*from\s*["']akanjs\/common["']/,
    remediation:
      "Import the typed `Err` from your app/lib barrel (`lib/dict` or module context), never `akanjs/common`.",
  },
  {
    id: "no-raw-palette-class",
    description: "Using raw Tailwind palette color instead of semantic token",
    pathGlobs: appOrLibTsx,
    excludeGlobs: testExcludes,
    pattern:
      /\b(?:bg|text|border|ring|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400|500|600|700|800|900|950)\b/,
    remediation:
      "Use semantic theme tokens (`bg-primary`, `text-foreground`, `border-border`, `bg-destructive`, `text-muted-foreground`) instead of raw Tailwind palette classes.",
  },
  {
    id: "no-console-log",
    description: "Using console.log or console.debug in app/lib code",
    pathGlobs: appOrLibTs,
    excludeGlobs: testExcludes,
    pattern: /\bconsole\.(?:log|debug)\s*\(/,
    remediation:
      "Remove `console.log`/`console.debug` or use the Akan logger (`logger.info`/`logger.warn`/`logger.error`).",
  },
  {
    id: "no-web-storage",
    description: "Using localStorage, sessionStorage or document.cookie directly",
    pathGlobs: appOrLibTs,
    excludeGlobs: testExcludes,
    pattern: /\b(?:localStorage|sessionStorage)\b|\bdocument\.cookie\b/,
    remediation:
      "Use `storage`, `secretStorage`, `getCookie`, or `setCookie` from `akanjs/client` instead of browser globals.",
  },
];

const editPairsOf = (input: Record<string, unknown>): { oldText: string; newText: string }[] => {
  if (Array.isArray(input.edits)) {
    const out: { oldText: string; newText: string }[] = [];
    for (const entry of input.edits) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      const oldText =
        typeof rec.oldText === "string" ? rec.oldText : typeof rec.old_string === "string" ? rec.old_string : "";
      const newText =
        typeof rec.newText === "string" ? rec.newText : typeof rec.new_string === "string" ? rec.new_string : "";
      out.push({ oldText, newText });
    }
    return out;
  }
  const oldText =
    typeof input.oldText === "string" ? input.oldText : typeof input.old_string === "string" ? input.old_string : "";
  const newText =
    typeof input.newText === "string" ? input.newText : typeof input.new_string === "string" ? input.new_string : "";
  return oldText || newText ? [{ oldText, newText }] : [];
};

const extractWrittenText = (toolName: string, input: Record<string, unknown>): string => {
  if (toolName === "write") return typeof input.content === "string" ? input.content : "";
  if (toolName === "edit")
    return editPairsOf(input)
      .map((pair) => pair.newText)
      .join("\n");
  if (toolName === "hashline_edit" && Array.isArray(input.edits)) {
    return input.edits
      .map((entry) => (entry && typeof entry === "object" && "content" in entry ? String(entry.content ?? "") : ""))
      .join("\n");
  }
  return "";
};

const candidateBaselineJson = (
  toolName: string,
  input: Record<string, unknown>,
  absolutePath: string,
): string | undefined => {
  if (toolName === "write") return typeof input.content === "string" ? input.content : undefined;
  if (!existsSync(absolutePath)) return undefined;
  const current = readFileSync(absolutePath, "utf8");
  if (toolName === "edit") {
    const pairs = editPairsOf(input);
    if (!pairs.length) return undefined;
    let next = current;
    for (const { oldText, newText } of pairs) {
      if (oldText) next = next.replace(oldText, newText);
    }
    return next;
  }
  if (toolName === "hashline_edit" && Array.isArray(input.edits)) {
    const lines = current.split("\n");
    for (const op of input.edits) {
      if (!op || typeof op !== "object") continue;
      const rec = op as { anchor?: string; content?: string; op?: string };
      const ln = Number(rec.anchor?.split("#")[0]);
      if (Number.isInteger(ln) && ln >= 1 && ln <= lines.length && typeof rec.content === "string") {
        if (rec.op === "replace" || !rec.op) lines[ln - 1] = rec.content;
      }
    }
    return lines.join("\n");
  }
  return undefined;
};

const baselineGrowthViolation = (absolutePath: string, candidateText: string): string | undefined => {
  if (path.basename(absolutePath) !== "akan.baseline.json" || !existsSync(absolutePath)) return undefined;
  try {
    const before = JSON.parse(readFileSync(absolutePath, "utf8")) as Record<string, unknown>;
    const after = JSON.parse(candidateText) as Record<string, unknown>;
    const check = (prev: unknown, next: unknown, keyPath: string): string | undefined => {
      if (typeof prev === "number" && typeof next === "number" && next > prev)
        return `Entry "${keyPath}" grew from ${prev} to ${next}.`;
      if (
        prev &&
        next &&
        typeof prev === "object" &&
        typeof next === "object" &&
        !Array.isArray(prev) &&
        !Array.isArray(next)
      ) {
        const prevRec = prev as Record<string, unknown>;
        const nextRec = next as Record<string, unknown>;
        for (const [key, val] of Object.entries(nextRec)) {
          const nextPath = keyPath ? `${keyPath}.${key}` : key;
          if (!(key in prevRec) && typeof val === "number" && val > 0)
            return `New baseline entry "${nextPath}" (${val}) added.`;
          const nested = check(prevRec[key], val, nextPath);
          if (nested) return nested;
        }
      }
      return undefined;
    };
    return check(before, after, "");
  } catch {
    return undefined;
  }
};

export class AkanTtsr {
  readonly #options: AkanTtsrOptions;
  readonly #fired = new Map<string, number>();
  readonly #maxPerRule: number;

  constructor(options: AkanTtsrOptions) {
    this.#options = options;
    this.#maxPerRule = options.maxInterruptsPerRule ?? 1;
  }

  extension(): InlineExtension | undefined {
    if (!this.#options.enabled) return undefined;
    return {
      name: "akan-ttsr",
      factory: (pi: ExtensionAPI) => {
        pi.on("before_agent_start", () => {
          this.#fired.clear();
          return undefined;
        });
        pi.on("tool_call", (event) => this.#onToolCall(event));
      },
    };
  }

  inspect(
    relativePath: string,
    content: string,
    absolutePath?: string,
  ): { ruleId: string; message: string } | undefined {
    if (absolutePath && path.basename(absolutePath) === "akan.baseline.json") {
      const growth = baselineGrowthViolation(absolutePath, content);
      if (growth) {
        return {
          ruleId: "akan.baseline.growth",
          message: `<system-interrupt reason="akan_rule_violation" rule="akan.baseline.growth">\n${growth} \`akan.baseline.json\` only shrinks — split or fix the code instead of raising a baseline entry.\n</system-interrupt>`,
        };
      }
    }
    for (const rule of builtinRules) {
      if (!rule.pathGlobs.some((glob) => glob.match(relativePath))) continue;
      if (rule.excludeGlobs?.some((glob) => glob.match(relativePath))) continue;
      if (!rule.pattern.test(content)) continue;
      return {
        ruleId: rule.id,
        message: `<system-interrupt reason="akan_rule_violation" rule="${rule.id}">\nViolation of Akan rule \`${rule.id}\` (${rule.description}) in ${relativePath}.\nFix: ${rule.remediation}\n</system-interrupt>`,
      };
    }
    return undefined;
  }

  #onToolCall(event: ToolCallEvent) {
    if (!FILE_WRITE_TOOLS.has(event.toolName)) return undefined;
    const target = stringArg(event.input, "path");
    if (!target) return undefined;
    const absolute = path.resolve(this.#options.cwd, target.replace(/^@/, ""));
    const relative = path.relative(path.resolve(this.#options.workspaceRoot), absolute).replace(/\\/g, "/");
    if (relative.startsWith("..") || path.isAbsolute(relative)) return undefined;
    const content =
      path.basename(absolute) === "akan.baseline.json"
        ? (candidateBaselineJson(event.toolName, event.input, absolute) ??
          extractWrittenText(event.toolName, event.input))
        : extractWrittenText(event.toolName, event.input);
    if (!content) return undefined;
    const hit = this.inspect(relative, content, absolute);
    if (!hit) return undefined;
    const key = `${hit.ruleId}:${relative}`;
    const count = this.#fired.get(key) ?? 0;
    if (count >= this.#maxPerRule) return undefined;
    this.#fired.set(key, count + 1);
    return { block: true, reason: hit.message };
  }
}
