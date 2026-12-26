import path from "node:path";
import { ForeignNames } from "./foreignNames";

const appRoot = path.resolve(import.meta.dir, "..");
const repoRoot = path.resolve(appRoot, "../..");

interface NameSource {
  file: string;
  text: string;
  known?: Set<string>;
}

export class CheckDocsNames {
  static readonly dir = "page/(docs)";
  static readonly upgradePage = `${CheckDocsNames.dir}/docs/intro/upgrade.tsx`;

  static readOptions() {
    const argv = process.argv.slice(2);
    const base = argv.includes("--base") ? argv[argv.indexOf("--base") + 1] : undefined;
    return { changelog: argv.includes("--changelog"), strict: argv.includes("--strict") || !!base, base };
  }

  static async readSources({ changelog, base }: { changelog: boolean; base?: string }): Promise<NameSource[]> {
    if (base) return await CheckDocsNames.readAdded(base);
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

  //? Only what the branch itself wrote: a name another change left undocumented must not fail this one.
  static async readAdded(base: string): Promise<NameSource[]> {
    const git = (...args: string[]) => Bun.$`git -C ${repoRoot} ${args}`.quiet();
    const from = (await git("merge-base", base, "HEAD")).text().trim();
    const changed = (
      await git("diff", "--name-only", "--diff-filter=AMR", from, "HEAD", "--", ".changeset/*.md")
    ).text();
    return await Promise.all(
      changed
        .split("\n")
        .filter((file) => file && !file.endsWith("README.md"))
        .map(async (file) => {
          const before = (await git("show", `${from}:${file}`).nothrow()).text();
          const text = (await git("show", `HEAD:${file}`)).text();
          return { file, text, known: new Set(CheckDocsNames.namesIn({ file, text: before })) };
        }),
    );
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

  //? An `API-compatible:` note is written for the API report's gate and names types an app never writes.
  static namesIn(source: NameSource): string[] {
    const body = source.text
      .replace(/^---[\s\S]*?---/, "")
      .replace(/API-compatible:[\s\S]*?(?=API-breaking:|\n\s*\n|$)/g, "");
    const names = new Set<string>();
    for (const match of body.matchAll(/`([^`\n]+)`/g)) {
      const name = CheckDocsNames.nameOf(match[1] ?? "");
      if (name && !source.known?.has(name)) names.add(name);
    }
    return [...names];
  }

  static brokenNamesIn(source: NameSource): string[] {
    return [...source.text.matchAll(/^(?:- )?API-breaking:[^`]*`([^`]+)`/gm)].map(([, code = ""]) =>
      code.replace(/\(.*$/, "").trim(),
    );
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
    const [sources, corpus, allowlist, upgrade] = await Promise.all([
      CheckDocsNames.readSources(options),
      CheckDocsNames.readDocs(),
      CheckDocsNames.readAllowlist(),
      Bun.file(path.join(appRoot, CheckDocsNames.upgradePage)).text(),
    ]);
    const origin = new Map<string, string>();
    for (const source of sources)
      for (const name of CheckDocsNames.namesIn(source)) if (!origin.has(name)) origin.set(name, source.file);

    const undocumented = [...origin].filter(([name]) => !corpus.includes(name));
    const unlisted = undocumented.filter(([name]) => !(name in allowlist));
    const foreign = ForeignNames.in(unlisted.map(([name]) => name));
    const missing = unlisted.filter(([name]) => !foreign.has(name)).map(([name, file]) => `${file}  ${name}`);
    const unexplained = sources.flatMap((source) =>
      CheckDocsNames.brokenNamesIn(source)
        .filter((name) => !upgrade.includes(name))
        .map((name) => `${source.file}  ${name}`),
    );
    if (missing.length > 0) {
      console.info(missing.join("\n"));
      console.info(
        "  on no docs page: write a sentence where an app author needs it, or a line in docsNamesAllowlist.json",
      );
    }
    if (unexplained.length > 0) {
      console.info(unexplained.join("\n"));
      console.info(
        "  marked API-breaking and not on the upgrade page (docs/intro/upgrade.tsx): add what to write instead",
      );
    }
    const scope = options.changelog ? "newest changelog entry" : `${sources.length} changeset(s)`;
    console.info(
      `\n${origin.size} names, ${origin.size - undocumented.length} documented, ${undocumented.length - unlisted.length} allowed, ${foreign.size} not Akan's, ${missing.length} missing, ${unexplained.length} breaking without an upgrade row (${scope})`,
    );
    if (options.strict && missing.length + unexplained.length > 0) process.exit(1);
  }
}

if (import.meta.main) await CheckDocsNames.run();
