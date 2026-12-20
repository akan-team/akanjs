import path from "node:path";

const appRoot = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(appRoot, "../..");

interface NameSource {
  file: string;
  text: string;
}

export class CheckDocsNames {
  static readonly dir = "page/(docs)";

  static readOptions() {
    const argv = process.argv.slice(2);
    return { changelog: argv.includes("--changelog"), strict: argv.includes("--strict") };
  }

  static async readSources(changelog: boolean): Promise<NameSource[]> {
    if (changelog) {
      const file = "pkgs/akanjs/CHANGELOG.md";
      const text = await Bun.file(path.join(repoRoot, file)).text();
      const starts = [...text.matchAll(/^## .+$/gm)].map((match) => match.index ?? 0);
      return [{ file, text: text.slice(starts[0] ?? 0, starts[1] ?? text.length) }];
    }
    const sources: NameSource[] = [];
    for await (const file of new Bun.Glob(".changeset/*.md").scan({ cwd: repoRoot })) {
      if (file.endsWith("README.md")) continue;
      sources.push({ file, text: await Bun.file(path.join(repoRoot, file)).text() });
    }
    return sources.sort((a, b) => a.file.localeCompare(b.file));
  }

  static nameOf(raw: string): string | null {
    const code = raw.trim();
    if (/^akan [a-z][\w-]*$/.test(code)) return code;
    const flag = code.match(/^(--[a-z][\w-]*)/);
    if (flag) return flag[1] ?? null;
    if (/^AKAN_[A-Z0-9_]+$/.test(code)) return code;
    const head = code.match(/^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(.*\)|<.*>)?(?:\.\.\.)?$/);
    const name = head?.[1];
    if (!name) return null;
    if (/\.(ts|tsx|js|json|md|css|yml|yaml|mdx|html|lock)$/.test(name)) return null;
    if (/^[a-z]+$/.test(name)) return null;
    const isCamel = /[a-z][A-Z]/.test(name) || /^[A-Z][a-z]+[A-Z]/.test(name);
    const isDotted = name.includes(".");
    const isSnake = /_/.test(name) && /[A-Za-z]/.test(name);
    const isPascal = /^[A-Z][a-z]+\d*$/.test(name) && /\(|</.test(code);
    if (!isCamel && !isDotted && !isSnake && !isPascal) return null;
    return name;
  }

  static namesIn(source: NameSource): string[] {
    const body = source.text.replace(/^---[\s\S]*?---/, "");
    const names = new Set<string>();
    for (const match of body.matchAll(/`([^`\n]+)`/g)) {
      const name = CheckDocsNames.nameOf(match[1] ?? "");
      if (name) names.add(name);
    }
    return [...names];
  }

  static async readDocs() {
    let corpus = "";
    for await (const file of new Bun.Glob(`${CheckDocsNames.dir}/**/*`).scan({ cwd: appRoot }))
      corpus += `${await Bun.file(path.join(appRoot, file)).text()}\n`;
    return `${corpus}${await Bun.file(path.join(appRoot, "common/errorCodes.ts")).text()}`;
  }

  static async readAllowlist(): Promise<Record<string, string>> {
    return await Bun.file(path.join(import.meta.dir, "docsNamesAllowlist.json")).json();
  }

  static async run() {
    const options = CheckDocsNames.readOptions();
    const [sources, corpus, allowlist] = await Promise.all([
      CheckDocsNames.readSources(options.changelog),
      CheckDocsNames.readDocs(),
      CheckDocsNames.readAllowlist(),
    ]);
    const origin = new Map<string, string>();
    for (const source of sources)
      for (const name of CheckDocsNames.namesIn(source)) if (!origin.has(name)) origin.set(name, source.file);

    let documented = 0;
    let allowed = 0;
    const missing: string[] = [];
    for (const [name, file] of origin) {
      if (corpus.includes(name)) documented++;
      else if (name in allowlist) allowed++;
      else missing.push(`${file}  ${name}`);
    }
    if (missing.length > 0) console.info(missing.join("\n"));
    console.info(
      `\n${origin.size} names, ${documented} documented, ${allowed} allowed, ${missing.length} missing (${options.changelog ? "newest changelog entry" : `${sources.length} changeset(s)`})`,
    );
    if (missing.length > 0 && options.strict) process.exit(1);
  }
}

void CheckDocsNames.run();
