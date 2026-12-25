import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AllDictionary } from "akanjs/client";
import { isRecord } from "akanjs/common";
import { type TextPart, textPartsOf } from "akanjs/common/textParts";

/** The texts under one key, by language. */
export type KeyTexts = ReadonlyMap<string, string>;

interface TextNames {
  names: Set<string>;
  unread: string[];
}

//* The texts an app or a library shows, by key, as its generated `lib/dict.ts` puts them together.
export class DictionaryTexts {
  static readonly #timeoutMs = 10_000;
  static readonly #listed = 10;
  //? What ICU MessageFormat knows; `{ id, name }` in a sentence about code is no try at one.
  static readonly #formatted =
    /^\s*[^\s{},]+\s*,\s*(?:number|plural|select|selectordinal|date|time|ordinal|spellout|duration)\s*(?:,|$)/;
  static readonly #name = /^\s*([\p{L}_$][\p{L}\p{N}_$.]*)\s*$/u;
  readonly #byKey: ReadonlyMap<string, KeyTexts>;

  constructor(dictionary: AllDictionary) {
    const byKey = new Map<string, Map<string, string>>();
    for (const [lang, modules] of Object.entries(dictionary))
      DictionaryTexts.#collect(modules, [], (key, text) => {
        const texts = byKey.get(key) ?? new Map<string, string>();
        byKey.set(key, texts.set(lang, text));
      });
    this.#byKey = byKey;
  }

  //? In a process of its own: this one would keep the first reading of each dictionary, and a dev server syncs again.
  static async read(sysRoot: string, workspaceRoot: string): Promise<DictionaryTexts | null> {
    const dictFile = path.join(sysRoot, "lib/dict.ts");
    if (!(await Bun.file(dictFile).exists())) return null;
    const script = `const { getAllDictionary } = await import(${JSON.stringify(pathToFileURL(dictFile).href)});
await Bun.write(Bun.stdout, "\\n" + JSON.stringify(getAllDictionary()));`;
    const child = Bun.spawn([process.execPath, "--no-env-file", "--eval", script], {
      cwd: workspaceRoot,
      stdout: "pipe",
      stderr: "ignore",
      timeout: DictionaryTexts.#timeoutMs,
      killSignal: "SIGKILL",
    });
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (code !== 0) return null;
    return new DictionaryTexts(JSON.parse(output.slice(output.lastIndexOf("\n") + 1)) as AllDictionary);
  }

  /** What `akan sync` warns of, or `null`: a placeholder one language lacks, and one that is shown as written. */
  warning(): string | null {
    const found = [...this.#byKey].flatMap(([key, texts]) => DictionaryTexts.#problemsOf(key, texts));
    if (!found.length) return null;
    const { [DictionaryTexts.#listed]: more } = found;
    const listed = found.slice(0, DictionaryTexts.#listed).map((problem) => `  ${problem}`);
    const rest = more ? [`  … and ${found.length - DictionaryTexts.#listed} more`] : [];
    return ["Check these dictionary texts:", ...listed, ...rest].join("\n");
  }

  static #problemsOf(key: string, texts: KeyTexts): string[] {
    const read = [...texts].map(([lang, text]) => [lang, DictionaryTexts.#namesIn(textPartsOf(text))] as const);
    const every = new Set(read.flatMap(([, { names }]) => [...names]));
    return read.flatMap(([lang, { names, unread }]) => {
      const lacking = [...every].filter((name) => !names.has(name)).map((name) => `{${name}}`);
      return [
        ...unread.map((written) => `${key} (${lang}): "${written}" cannot be read, so it is shown as written`),
        ...(lacking.length ? [`${key} (${lang}): no ${lacking.join(", ")}, which another language of it has`] : []),
      ];
    });
  }

  static #namesIn(parts: readonly TextPart[]): TextNames {
    const found: TextNames = { names: new Set(), unread: [] };
    for (const part of parts) {
      if (typeof part === "string") continue;
      const isUnread = !part.kind && DictionaryTexts.#formatted.test(part.name);
      if (isUnread) found.unread.push(part.written);
      const name = DictionaryTexts.#name.exec(isUnread ? part.name.replace(/,.*/s, "") : part.name)?.[1];
      if (name) found.names.add(name);
      for (const inner of Object.values(part.forms ?? {}).map(DictionaryTexts.#namesIn)) {
        for (const innerName of inner.names) found.names.add(innerName);
        found.unread.push(...inner.unread);
      }
    }
    return found;
  }

  //? A description is shown as it is and given no values, so a brace in one is a brace.
  static #collect(node: Record<string, unknown>, at: string[], put: (key: string, text: string) => void) {
    if (typeof node.t === "string") put(at.join("."), node.t);
    for (const [key, value] of Object.entries(node))
      if (isRecord(value) && key !== "desc" && key !== "arg") DictionaryTexts.#collect(value, [...at, key], put);
  }
}
