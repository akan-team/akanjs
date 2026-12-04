import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Translator } from "akanjs/client";
import type { AkanI18nConfig } from "akanjs/common";
import { CSR_CHUNK_DIR } from "akanjs/server/csrChunks";
import type { App } from "../commandDecorators";
import { DictionaryAssetBuilder } from "./dictionaryAssetBuilder";

interface CsrDictionaryFile {
  name: string;
  source: string;
}

//* A split CSR build's dictionaries: a file per locale beside its chunks, with the API descriptions in a part of their
//* own. Each is named by its content hash, as a chunk is, so one page's chunk walk (`CsrChunks.reachedFrom`) reaches
//* it through the URL the entry names, and a file that did not change keeps its URL across builds.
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
    const allDictionary = await DictionaryAssetBuilder.loadAllDictionary(app);
    if (!allDictionary) return null;
    const { source, splitApi, apiPart } = DictionaryAssetBuilder;
    const files: CsrDictionaryFile[] = [];
    const add = (fileSource: string) => {
      const name = `${Bun.hash(fileSource).toString(36)}.js`;
      files.push({ name, source: fileSource });
      return `/${CSR_CHUNK_DIR}/${name}`;
    };
    const urls = Object.fromEntries(
      i18n.locales.map((lang) => {
        //? Filled from the default locale: a page reads one locale's file, so the fallback texts ride in each.
        const { page, api } = splitApi(Translator.fillFromDefault(allDictionary, lang, i18n.defaultLocale));
        const parts = Object.keys(api).length
          ? { [apiPart]: add(source(lang, api, undefined, { part: apiPart })) }
          : undefined;
        return [lang, add(source(lang, page, parts))];
      }),
    );
    return new CsrDictionaryFiles(urls, files);
  }

  async write(csrDir: string) {
    const dir = path.join(csrDir, CSR_CHUNK_DIR);
    await mkdir(dir, { recursive: true });
    await Promise.all(this.#files.map(({ name, source }) => Bun.write(path.join(dir, name), source)));
  }
}
