import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Dictionary } from "akanjs/client";
import type { AkanI18nConfig } from "akanjs/common";
import { CSR_CHUNK_DIR } from "akanjs/server/csrChunks";
import type { App } from "../command";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { DictionaryFileSource } from "./dictionaryFileSource";
import { DictionaryTextGroups } from "./dictionaryTextGroups";

interface CsrDictionaryFile {
  name: string;
  source: string;
}

//? A sign-in form asks for one description: what its page then reads is a part, not every module's.
const partBytes = 16 * 1024;

//* A split CSR build's dictionaries: a file per locale beside its chunks, with the descriptions in parts of their own:
//* the API's in one, the modules' (`user#desc`) in a few, which a page that can show one waits for. Each is named by its
//* content hash, as a chunk is, so one page's chunk walk (`CsrChunks.reachedFrom`) reaches it through the URL the entry
//* or the locale's file names, and a file that did not change keeps its URL across builds.
export class CsrDictionaryFiles {
  static readonly define = { "process.env.AKAN_CSR_DICTIONARY": JSON.stringify("files") };
  /** Each locale's file, as the URL `bootCsr` loads it by. */
  readonly urls: Record<string, string>;
  readonly #files: CsrDictionaryFile[];

  constructor(urls: Record<string, string>, files: CsrDictionaryFile[]) {
    this.urls = urls;
    this.#files = files;
  }

  /** `null` for an app with no dictionary, whose bundle then has nothing to leave out. */
  static async of(app: App, i18n: AkanI18nConfig): Promise<CsrDictionaryFiles | null> {
    const allDictionary = await DictionaryFileSource.loadAll(app);
    if (!allDictionary) return null;
    const { of: source, ofLocale, splitApi, apiPart } = DictionaryFileSource;
    const files: CsrDictionaryFile[] = [];
    const add = (fileSource: string) => {
      const name = `${Bun.hash(fileSource).toString(36)}.js`;
      files.push({ name, source: fileSource });
      return `/${CSR_CHUNK_DIR}/${name}`;
    };
    const urls = Object.fromEntries(
      i18n.locales.map((lang) => {
        //? Filled from the default locale: a page reads one locale's file, so the fallback texts ride in each.
        const { page, api } = splitApi(ofLocale(allDictionary, lang, i18n.defaultLocale));
        const { labels, descriptions } = CsrDictionaryFiles.#splitDescriptions(page);
        const parts: Record<string, string> = {};
        if (Object.keys(api).length) parts[apiPart] = add(source(lang, api, undefined, { part: apiPart }));
        for (const { groups, texts } of descriptions) {
          const url = add(source(lang, texts));
          for (const group of groups) parts[group] = url;
        }
        return [lang, add(source(lang, labels, Object.keys(parts).length ? parts : undefined))];
      }),
    );
    return new CsrDictionaryFiles(urls, files);
  }

  static #splitDescriptions(page: Dictionary) {
    const texts = DictionaryTextGroups.of(page);
    const isDescription = (group: string) => DictionaryTextKinds.isOf(group, "desc");
    const packs: string[][] = [];
    let room = 0;
    for (const group of Object.keys(texts).filter(isDescription).sort()) {
      const bytes = Buffer.byteLength(JSON.stringify(texts[group]));
      if (bytes > room) {
        packs.push([]);
        room = partBytes;
      }
      packs.at(-1)?.push(group);
      room -= bytes;
    }
    const labels = Object.keys(texts).filter((group) => !isDescription(group));
    return {
      labels: packs.length ? DictionaryTextGroups.assemble(texts, labels) : page,
      descriptions: packs.map((groups) => ({ groups, texts: DictionaryTextGroups.assemble(texts, groups) })),
    };
  }

  async write(csrDir: string) {
    const dir = path.join(csrDir, CSR_CHUNK_DIR);
    await mkdir(dir, { recursive: true });
    await Promise.all(this.#files.map(({ name, source }) => Bun.write(path.join(dir, name), source)));
  }
}
