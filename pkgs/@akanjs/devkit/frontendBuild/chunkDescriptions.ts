import { DictionaryKeyKinds } from "../routeAnalysis/dictionaryKeyKinds";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { forEachChild, parseSource, ts } from "../util/typescript";

const description = /desc["'`]/;
const { everyModule, isOf, named } = DictionaryTextKinds;

//* Which modules' descriptions the chunks of a build can show, by the keys their strings spell. Read off the chunks,
//* which hold what the bundler left of each file, so nothing has to be known of the files a page is made of.
export class ChunkDescriptions {
  static readonly #ofEveryModule = named(everyModule, "desc");
  readonly #byChunk: ReadonlyMap<string, readonly string[]>;

  constructor(chunks: ReadonlyMap<string, string>) {
    this.#byChunk = new Map([...chunks].map(([name, code]) => [name, ChunkDescriptions.read(code)]));
  }

  /** The groups `names` can show beyond those the chunks of `started` can, as `CsrDictionary` of akanjs is asked for them. */
  shownBy(names: Iterable<string>, started: readonly string[] = []): string | undefined {
    const atStart = new Set(this.#groupsOf(started));
    const groups = new Set([...this.#groupsOf(names)].filter((group) => !atStart.has(group)));
    if (groups.has(ChunkDescriptions.#ofEveryModule)) return ChunkDescriptions.#ofEveryModule;
    return [...groups].sort().join(",") || undefined;
  }

  #groupsOf(names: Iterable<string>) {
    return [...names].flatMap((name) => this.#byChunk.get(name) ?? []);
  }

  static read(code: string): string[] {
    if (!description.test(code)) return [];
    const kinds = new DictionaryKeyKinds(() => false);
    const pending: ts.Node[] = [parseSource("chunk.js", code)];
    for (let node = pending.pop(); node; node = pending.pop()) {
      //? A table's name is a key `Object.keys` lists: handed over without its place, where it would count as no text.
      if (ts.isStringLiteralLike(node)) kinds.add(node.text, ts.isPropertyAssignment(node.parent) ? undefined : node);
      else if (ts.isTemplateExpression(node))
        kinds.add([node.head.text, ...node.templateSpans.map(({ literal }) => literal.text)].join("*"), node);
      forEachChild(node, (child) => void pending.push(child));
    }
    const { groups, ofAnyModule } = kinds.read();
    return ofAnyModule.includes("desc")
      ? [ChunkDescriptions.#ofEveryModule]
      : groups.filter((group) => isOf(group, "desc"));
  }
}
