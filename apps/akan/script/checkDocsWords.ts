import { createHash } from "node:crypto";
import path from "node:path";
import { parseSource, ts } from "../../../pkgs/@akanjs/devkit/util/typescript";
import { textOf } from "./docsText";

const appRoot = path.resolve(import.meta.dir, "..");
const baselineFile = path.join(import.meta.dir, "docsWordsBaseline.json");

interface WordEntry {
  key: string;
  where: string;
  words: number;
  text: string;
}

export class CheckDocsWords {
  static readOptions() {
    const argv = process.argv.slice(2);
    const value = (name: string) => {
      const index = argv.indexOf(`--${name}`);
      return index >= 0 ? argv[index + 1] : undefined;
    };
    return {
      max: Number(value("max") ?? 60) || 60,
      dir: value("dir") ?? "page/(docs)",
      update: argv.includes("--update"),
      allowGrowth: argv.includes("--allow-growth"),
      list: argv.includes("--list"),
    };
  }

  static countWords(text: string) {
    return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  }

  static async scan(dir: string): Promise<WordEntry[]> {
    const entries: WordEntry[] = [];
    for await (const file of new Bun.Glob(`${dir}/**/*.tsx`).scan({ cwd: appRoot })) {
      const sourceText = await Bun.file(path.join(appRoot, file)).text();
      if (!sourceText.includes("en:")) continue;
      const sourceFile = parseSource(file, sourceText, ts.ScriptKind.TSX);
      const visit = (node: ts.Node) => {
        node.forEachChild(visit);
        if (!ts.isPropertyAssignment(node) || node.name.getText(sourceFile) !== "en") return;
        const text = textOf(node.initializer, sourceFile).trim();
        if (!text) return;
        const hash = createHash("sha1").update(text).digest("hex").slice(0, 8);
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        entries.push({
          key: `${file}#${hash}`,
          where: `${file}:${line}`,
          words: CheckDocsWords.countWords(text),
          text,
        });
      };
      visit(sourceFile);
    }
    return entries;
  }

  static async run() {
    const options = CheckDocsWords.readOptions();
    const baseline: Record<string, number> = await Bun.file(baselineFile).json();
    const entries = await CheckDocsWords.scan(options.dir);
    const over = entries.filter((entry) => entry.words > options.max);
    const failures = over.filter((entry) => {
      const recorded = baseline[entry.key];
      return recorded === undefined || entry.words > recorded;
    });

    if (options.list) {
      for (const entry of [...over].sort((a, b) => b.words - a.words))
        console.info(`${entry.words}\t${entry.where}\t${entry.text.slice(0, 80)}`);
    }

    if (options.update) {
      const next: Record<string, number> = {};
      for (const entry of over) next[entry.key] = entry.words;
      if (failures.length > 0 && !options.allowGrowth) {
        for (const entry of failures)
          console.info(`${entry.where}  ${entry.words} words, over ${options.max}: ${entry.text.slice(0, 90)}…`);
        console.info("\nrefusing to add an entry or raise a count; shorten them or pass --allow-growth");
        process.exit(1);
      }
      const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
      await Bun.write(baselineFile, `${JSON.stringify(sorted, null, 2)}\n`);
      console.info(`baseline ${Object.keys(baseline).length} -> ${Object.keys(sorted).length} entries`);
      return;
    }

    for (const entry of failures) {
      const recorded = baseline[entry.key];
      console.info(
        `${entry.where}  ${entry.words} words${recorded === undefined ? "" : ` (recorded ${recorded})`}, limit ${options.max}: ${entry.text.slice(0, 90)}…`,
      );
    }
    console.info(
      `\n${entries.length} entries · ${over.length} over ${options.max} words (baseline ${Object.keys(baseline).length}) · ${failures.length} new or longer`,
    );
    if (failures.length > 0) process.exit(1);
  }
}

void CheckDocsWords.run();
