import { biomeRuleCounterparts } from "./biomeRuleCounterparts";

export interface LintFinding {
  line: number;
  rule: string;
}

export type BiomeIgnoreLeftover = "no-finding" | "not-adjacent";

export interface BiomeIgnoreNote {
  line: number;
  biomeRule: string;
  why: BiomeIgnoreLeftover;
}

export interface BiomeIgnoreRewrite {
  text: string;
  converted: number;
  left: BiomeIgnoreNote[];
}

interface IgnoreComment {
  index: number;
  indent: string;
  jsx: boolean;
  block: boolean;
  wholeFile: boolean;
  biomeRules: string[];
  reason: string;
}

//* A `biome-ignore` names a Biome rule, `bun lint` reads `eslint-disable` naming its own; one Biome rule maps to
//* several rules or to none, so the rule written is the one a `bun lint` run reports on the line the comment covers.
export class BiomeIgnoreMigration {
  static readonly #comment = /^(\s*)(\/\/|\{\/\*|\/\*)\s*biome-ignore(-all)?\s+([^:]+?)\s*:\s*(.*?)\s*(?:\*\/\}?)?\s*$/;
  static readonly #lintCategory = /^lint(?:\/([\w/]+))?$/;
  //? The formatter keeps this rule, so its suppression stays a Biome comment.
  static readonly #keptRule = "nursery/useSortedClasses";
  //? Biome covers the statement under the comment; past this many lines a finding belongs to something else.
  static readonly #reach = 8;

  static rewrite(source: string, findings: LintFinding[]): BiomeIgnoreRewrite {
    const lines = source.split("\n");
    const comments = lines.flatMap((text, index) => BiomeIgnoreMigration.#commentAt(text, index) ?? []);
    const left: BiomeIgnoreNote[] = [];
    let converted = 0;
    //? Bottom-up: a stack of comments becomes one directive, which moves the lines under it.
    for (const stack of BiomeIgnoreMigration.#stacksOf(comments).reverse()) {
      const last = stack.at(-1);
      if (!last) continue;
      const target = last.index + 2;
      const kept: string[] = [];
      const rules: string[] = [];
      const reasons: string[] = [];
      for (const comment of stack) {
        const matching = findings.filter(({ rule }) =>
          comment.biomeRules.some((name) => BiomeIgnoreMigration.#covers(name, rule)),
        );
        const covered = comment.wholeFile ? matching : matching.filter(({ line }) => line === target);
        if (covered.length) {
          rules.push(...covered.map(({ rule }) => rule));
          if (comment.reason) reasons.push(comment.reason);
          converted += 1;
          continue;
        }
        const below = matching.some(({ line }) => line > target && line < target + BiomeIgnoreMigration.#reach);
        left.push({
          line: comment.index + 1,
          biomeRule: comment.biomeRules.map((name) => (name ? `lint/${name}` : "lint")).join(" "),
          why: below ? "not-adjacent" : "no-finding",
        });
        kept.push(lines[comment.index] ?? "");
      }
      const directive = rules.length
        ? [BiomeIgnoreMigration.#directiveOf(last, [...new Set(rules)], reasons.join("; "))]
        : [];
      lines.splice(stack[0]?.index ?? last.index, stack.length, ...kept, ...directive);
    }
    return { text: lines.join("\n"), converted, left: left.sort((a, b) => a.line - b.line) };
  }

  //? Biome reads comments stacked on one statement together; `eslint-disable-next-line` covers only the line below it.
  static #stacksOf(comments: IgnoreComment[]) {
    const stacks: IgnoreComment[][] = [];
    for (const comment of comments) {
      const stack = stacks.at(-1);
      const above = stack?.at(-1);
      if (stack && above && !above.wholeFile && !comment.wholeFile && above.index + 1 === comment.index)
        stack.push(comment);
      else stacks.push([comment]);
    }
    return stacks;
  }

  static #commentAt(text: string, index: number): IgnoreComment | null {
    const [, indent = "", opener, all, categories = "", reason = ""] = text.match(BiomeIgnoreMigration.#comment) ?? [];
    const rules = categories.split(/\s+/).map((category) => category.match(BiomeIgnoreMigration.#lintCategory));
    if (!opener || rules.some((rule) => !rule || rule[1] === BiomeIgnoreMigration.#keptRule)) return null;
    return {
      index,
      indent,
      jsx: opener === "{/*",
      block: opener === "/*",
      wholeFile: Boolean(all),
      biomeRules: rules.map((rule) => rule?.[1] ?? ""),
      reason,
    };
  }

  //? `lint/plugin` silenced every GritQL rule on the line and a bare `lint` every rule; neither names one.
  static #covers(biomeRule: string, rule: string) {
    if (biomeRule === "") return true;
    if (biomeRule === "plugin") return rule.startsWith("akan/");
    return biomeRuleCounterparts[biomeRule]?.includes(rule) ?? false;
  }

  static #directiveOf({ indent, jsx, block, wholeFile }: IgnoreComment, rules: string[], reason: string) {
    const body = `${wholeFile ? "eslint-disable" : "eslint-disable-next-line"} ${rules.join(", ")}${reason ? ` -- ${reason}` : ""}`;
    if (jsx) return `${indent}{/* ${body} */}`;
    //? A whole-file `eslint-disable` is read only from a block comment.
    return block || wholeFile ? `${indent}/* ${body} */` : `${indent}// ${body}`;
  }
}
