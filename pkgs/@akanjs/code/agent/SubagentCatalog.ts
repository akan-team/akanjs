import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { akanCodePaths } from "@akanjs/devkit/codeAgent";
import type { CodeAgentModelRef } from "./akanCodeModel";

export type SubagentCategory = "quick" | "explore" | "deep" | "visual" | "review";

export interface SubagentCategorySpec {
  id: SubagentCategory;
  description: string;
  readOnly: boolean;
  fallbackChain: CodeAgentModelRef[];
}

export interface CustomSubagentSpec {
  name: string;
  description: string;
  readOnly: boolean;
  model?: CodeAgentModelRef;
  category?: SubagentCategory;
  systemPrompt: string;
  source: string;
}

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

const parseModelString = (raw: string | undefined): CodeAgentModelRef | undefined => {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  const slash = trimmed.indexOf("/");
  if (slash <= 0 || slash === trimmed.length - 1) return undefined;
  return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
};

export class SubagentCatalog {
  static readonly categories: Record<SubagentCategory, SubagentCategorySpec> = {
    quick: {
      id: "quick",
      description: "fast, low-cost mechanical single-file edits or formatting",
      readOnly: false,
      fallbackChain: [
        { provider: "deepseek", id: "deepseek-flash" },
        { provider: "google", id: "gemini-2.5-flash" },
        { provider: "anthropic", id: "claude-haiku-4-5" },
        { provider: "openai", id: "gpt-4.1-mini" },
      ],
    },
    explore: {
      id: "explore",
      description: "read-only codebase search, file discovery and Q&A",
      readOnly: true,
      fallbackChain: [
        { provider: "deepseek", id: "deepseek-flash" },
        { provider: "google", id: "gemini-2.5-flash" },
        { provider: "anthropic", id: "claude-haiku-4-5" },
        { provider: "openai", id: "gpt-4.1-mini" },
      ],
    },
    deep: {
      id: "deep",
      description: "complex multi-file architecture, debugging and implementation",
      readOnly: false,
      fallbackChain: [
        { provider: "anthropic", id: "claude-sonnet-4-5" },
        { provider: "openai", id: "gpt-5" },
        { provider: "deepseek", id: "deepseek-v4-pro" },
        { provider: "google", id: "gemini-2.5-pro" },
      ],
    },
    visual: {
      id: "visual",
      description: "frontend UI/UX, layout, CSS and visual component work",
      readOnly: false,
      fallbackChain: [
        { provider: "google", id: "gemini-2.5-pro" },
        { provider: "anthropic", id: "claude-sonnet-4-5" },
        { provider: "openai", id: "gpt-5" },
      ],
    },
    review: {
      id: "review",
      description: "independent read-only plan or diff reviewer",
      readOnly: true,
      fallbackChain: [
        { provider: "openai", id: "gpt-5" },
        { provider: "anthropic", id: "claude-sonnet-4-5" },
        { provider: "deepseek", id: "deepseek-v4-pro" },
      ],
    },
  };

  static resolveCategoryModel(
    category: SubagentCategory,
    authorizedProviders: ReadonlySet<string>,
    fallback?: CodeAgentModelRef,
  ): CodeAgentModelRef | undefined {
    const spec = SubagentCatalog.categories[category];
    for (const candidate of spec.fallbackChain) {
      if (authorizedProviders.has(candidate.provider)) return candidate;
    }
    return fallback;
  }

  static availableCategories(authorizedProviders: ReadonlySet<string>): SubagentCategorySpec[] {
    if (!authorizedProviders.size) return Object.values(SubagentCatalog.categories);
    return Object.values(SubagentCatalog.categories).filter((spec) =>
      spec.fallbackChain.some((candidate) => authorizedProviders.has(candidate.provider)),
    );
  }

  static resolvePrewalkModels(
    authorizedProviders: ReadonlySet<string>,
    fallback?: CodeAgentModelRef,
  ): { planModel: CodeAgentModelRef | undefined; editModel: CodeAgentModelRef | undefined } {
    return {
      planModel: SubagentCatalog.resolveCategoryModel("deep", authorizedProviders, fallback),
      editModel: SubagentCatalog.resolveCategoryModel("quick", authorizedProviders, fallback),
    };
  }

  static discoverAgents(workspaceRoot: string): CustomSubagentSpec[] {
    const dirs = [
      path.join(workspaceRoot, ".akan", "code", "agents"),
      path.join(akanCodePaths.globalDir(), "agents"),
      path.join(workspaceRoot, ".claude", "agents"),
    ];
    const seen = new Set<string>();
    const found: CustomSubagentSpec[] = [];
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir).sort()) {
        if (!file.endsWith(".md")) continue;
        const full = path.join(dir, file);
        const parsed = SubagentCatalog.#parseAgentFile(full, workspaceRoot);
        if (!parsed || seen.has(parsed.name)) continue;
        seen.add(parsed.name);
        found.push(parsed);
      }
    }
    return found;
  }

  static #parseAgentFile(filePath: string, workspaceRoot: string): CustomSubagentSpec | undefined {
    try {
      const raw = readFileSync(filePath, "utf8");
      const match = frontmatterPattern.exec(raw);
      const fm = match?.[1] ?? "";
      const body = (match?.[2] ?? raw).trim();
      if (!body) return undefined;
      const field = (key: string) =>
        new RegExp(`^${key}\\s*:\\s*(.+)$`, "m")
          .exec(fm)?.[1]
          ?.trim()
          .replace(/^["']|["']$/g, "");
      const name = field("name") ?? path.basename(filePath, ".md");
      const description = field("description") ?? `Custom sub-agent (${name})`;
      const readOnly = field("readonly") === "true" || field("readOnly") === "true";
      const model = parseModelString(field("model"));
      const cat = field("category") as SubagentCategory | undefined;
      const category = cat && cat in SubagentCatalog.categories ? cat : undefined;
      return {
        name,
        description,
        readOnly,
        ...(model ? { model } : {}),
        ...(category ? { category } : {}),
        systemPrompt: body,
        source: path.relative(workspaceRoot, filePath).replace(/\\/g, "/"),
      };
    } catch {
      return undefined;
    }
  }
}
