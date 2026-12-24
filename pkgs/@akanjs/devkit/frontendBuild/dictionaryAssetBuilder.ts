import path from "node:path";
import { type Dictionary, Translator } from "akanjs/client";
import type { AkanI18nConfig } from "akanjs/common";
import type { DictAsset } from "akanjs/server/buildContract";
import type { App } from "../command";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { DictionaryFileSource } from "./dictionaryFileSource";
import { type DictionaryPack as RoutePack, DictionaryPacking } from "./dictionaryPacking";
import { DictionaryTextGroups } from "./dictionaryTextGroups";
import { dictionaryBrotliBytesOf, dictionaryServedBytesOf } from "./precompressArtifacts";

export interface DictionaryAssetBuildOptions {
  /** Each locale's API descriptions go to a file of their own, loaded where shown. */
  splitApi?: boolean;
  /** The groups each route can show; a route left out loads the whole page file. */
  routes?: ReadonlyMap<string, readonly string[]>;
  /** Development: one file per group, as each route's groups are read when it builds. */
  everyGroupAlone?: boolean;
}

export interface DictionaryAssets {
  assets: Record<string, DictAsset>;
  /** The `routeParts.files` each route loads, by index, the same for every locale. */
  routes?: Record<string, number[]>;
  /** With `everyGroupAlone`: the `routeParts.files` index of each group. */
  groups?: Record<string, number>;
}

interface LocalePack extends RoutePack {
  //? Files no route's list holds, which the files of their modules' labels name for later.
  laterParts: string[][];
}

interface LocalePages {
  lang: string;
  page: Dictionary;
  api: Dictionary;
  //? The page's texts by the group a key of them is loaded with (`dictionaryTextGroupOf`).
  texts: Dictionary;
}

export class DictionaryAssetBuilder {
  static readonly urlPrefix = "/_akan/dict";
  static readonly apiPart = DictionaryFileSource.apiPart;
  static readonly splitApi = DictionaryFileSource.splitApi;
  static readonly source = DictionaryFileSource.of;
  //? How a route's groups name the API description file: no module's group is spelled so.
  static readonly apiGroup = "@api";
  readonly #app: App;
  readonly #absArtifactDir: string;

  constructor(app: App, absArtifactDir: string) {
    this.#app = app;
    this.#absArtifactDir = absArtifactDir;
  }

  async build(i18n: AkanI18nConfig, options: DictionaryAssetBuildOptions = {}): Promise<Record<string, DictAsset>> {
    return (await this.buildAll(i18n, options)).assets;
  }

  async buildAll(
    i18n: AkanI18nConfig,
    { splitApi = false, routes, everyGroupAlone = false }: DictionaryAssetBuildOptions = {},
  ): Promise<DictionaryAssets> {
    const allDictionary = await DictionaryFileSource.loadAll(this.#app);
    if (!allDictionary) return { assets: {} };
    const locales: LocalePages[] = i18n.locales.map((lang) => {
      const dictionary = Translator.fillFromDefault(allDictionary, lang, i18n.defaultLocale);
      const split = splitApi ? DictionaryAssetBuilder.splitApi(dictionary) : { page: dictionary, api: {} };
      return { lang, ...split, texts: DictionaryTextGroups.of(split.page) };
    });
    const groups = [...new Set(locales.flatMap(({ texts }) => Object.keys(texts)))].sort();
    const shown = new Map(
      [...(routes ?? [])].map(([routeId, held]) => [routeId, DictionaryTextKinds.expand(held, groups)] as const),
    );
    const packed = shown.size ? DictionaryAssetBuilder.#pack(shown, locales, i18n.defaultLocale, groups) : null;
    if (packed?.wholeRoutes.length)
      this.#app.verbose(
        `[dictionary] ${packed.wholeRoutes.length} route(s) load the whole page dictionary: their own files would not be smaller. Routes: ${packed.wholeRoutes.join(", ")}`,
      );
    if (packed?.ownParts.length)
      this.#app.verbose(
        `[dictionary] ${packed.ownParts.length} file(s) hold the texts of a route past its ${DictionaryPacking.bound} files`,
      );
    const pack: LocalePack | null =
      packed && Object.keys(packed.partsByRoute).length
        ? packed
        : everyGroupAlone
          ? { parts: groups.map((group) => [group]), ownParts: [], laterParts: [], partsByRoute: {} }
          : null;
    const measured = !!packed && pack === packed;
    const assets = await Promise.all(locales.map((locale) => this.#writeLocale(locale, pack, measured)));
    const files = assets.flatMap(([, asset]) => [
      asset,
      ...Object.values(asset.parts ?? {}),
      ...(asset.routeParts ? [asset.routeParts.table, ...asset.routeParts.files] : []),
    ]);
    this.#app.verbose(`[base-artifact] dictionaries -> ${files.map((asset) => asset.relPath).join(", ")}`);
    if (!pack?.parts.length) return { assets: Object.fromEntries(assets) };
    const { apiPart, apiGroup } = DictionaryAssetBuilder;
    const fileCount = pack.parts.length + pack.ownParts.length + pack.laterParts.length;
    const apiFile = assets.every(([, asset]) => asset.parts?.[apiPart]) ? fileCount : null;
    if (!everyGroupAlone || routes?.size) {
      const withApi = (routeId: string, files: number[]) =>
        apiFile !== null && routes?.get(routeId)?.includes(apiGroup) ? [...files, apiFile] : files;
      const routed = Object.entries(pack.partsByRoute).map(([routeId, files]) => [routeId, withApi(routeId, files)]);
      return { assets: Object.fromEntries(assets), routes: Object.fromEntries(routed) };
    }
    const groupFiles = Object.fromEntries(groups.map((group, idx) => [group, idx]));
    return {
      assets: Object.fromEntries(assets),
      groups: apiFile === null ? groupFiles : { ...groupFiles, [apiGroup]: apiFile },
    };
  }

  //? Sized on the default locale, whose texts every other locale's fill from: the same files hold the same groups.
  static #pack(
    routes: ReadonlyMap<string, readonly string[]>,
    locales: LocalePages[],
    defaultLocale: string,
    groups: string[],
  ) {
    const { lang = defaultLocale, texts: sizing = {} } =
      locales.find((locale) => locale.lang === defaultLocale) ?? locales[0] ?? {};
    //? The exports a file carries are counted too, its table's name at its longest: the build's names are not known yet.
    const table = `${DictionaryAssetBuilder.urlPrefix}/${lang}-groups-${"x".repeat(13)}.js`;
    const servedBytesOf = (held: readonly string[]) => {
      const texts = DictionaryTextGroups.assemble(sizing, held);
      const whole = held.length === groups.length;
      const exports = whole ? { table } : { table, groups: [...held] };
      return dictionaryBrotliBytesOf(DictionaryAssetBuilder.source(lang, texts, undefined, exports));
    };
    const bytesOf = (group: string) => JSON.stringify(sizing[group] ?? {}).length;
    const pack = DictionaryPacking.packUnderWhole(routes, bytesOf, groups, servedBytesOf);
    return { ...pack, laterParts: DictionaryAssetBuilder.#laterPartsOf([...pack.parts, ...pack.ownParts], groups) };
  }

  //? Errors a route shows are packed with that route's other texts, a file no other page is to load later: the pages
  //? holding their modules' labels without them get them in a file of their own, one per file of labels.
  static #laterPartsOf(packed: readonly string[][], known: readonly string[]): string[][] {
    const { isLabels, isOf, named } = DictionaryTextKinds;
    const apart = new Set(packed.filter((groups) => groups.every((group) => isOf(group, "error"))).flat());
    return packed.flatMap((groups) => {
      const errors = groups
        .filter(isLabels)
        .map((group) => named(group, "error"))
        .filter((group) => known.includes(group) && !groups.includes(group) && !apart.has(group));
      for (const group of errors) apart.add(group);
      return errors.length ? [errors] : [];
    });
  }

  async #writeLocale(
    { lang, page, api, texts }: LocalePages,
    pack: LocalePack | null,
    measured: boolean,
  ): Promise<readonly [string, DictAsset]> {
    const { source, apiPart } = DictionaryAssetBuilder;
    const packed = pack?.parts.length ? [...pack.parts, ...pack.ownParts, ...pack.laterParts] : null;
    const apiSource = source(lang, api, undefined, packed ? { part: apiPart } : {});
    const apiAsset = Object.keys(api).length ? await this.#write(`${lang}-api`, apiSource) : null;
    const parts = apiAsset ? { [apiPart]: apiAsset.url } : undefined;
    const withParts = apiAsset ? { parts: { [apiPart]: apiAsset } } : {};
    if (!pack || !packed) return [lang, { ...(await this.#write(lang, source(lang, page, parts))), ...withParts }];
    //? Named for what decides every file it lists, not for their names: each part names the table it belongs to.
    const tableName = `${lang}-groups-${Bun.hash(JSON.stringify([page, packed, parts ?? null])).toString(36)}.js`;
    const table = `${DictionaryAssetBuilder.urlPrefix}/${tableName}`;
    const writeFile = (groups: string[], idx: number, later?: string[]) =>
      this.#write(
        `${lang}-${idx}`,
        source(lang, DictionaryTextGroups.assemble(texts, groups), parts, { table, groups, later }),
        undefined,
        measured,
      );
    const laterFiles = DictionaryAssetBuilder.#laterFilesOf(packed);
    const errorFiles = new Map(
      await Promise.all(
        [...new Set(laterFiles.flat())].map(async (idx) => [idx, await writeFile(packed[idx] ?? [], idx)] as const),
      ),
    );
    const groupFiles = await Promise.all(
      packed.map(
        (groups, idx) =>
          errorFiles.get(idx) ??
          writeFile(
            groups,
            idx,
            laterFiles[idx]?.flatMap((later) => errorFiles.get(later)?.url ?? []),
          ),
      ),
    );
    const files = apiAsset ? [...groupFiles, apiAsset] : groupFiles;
    //? A route's own file holds groups a shared file holds too: a group missed is fetched from the shared one.
    const groupIndex = Object.fromEntries(pack.parts.flatMap((groups, idx) => groups.map((group) => [group, idx])));
    const tableSource = `export const lang = ${JSON.stringify(lang)};\nexport const files = ${JSON.stringify(files.map(({ url }) => url))};\nexport default ${JSON.stringify(groupIndex)};\n`;
    const tableAsset = await this.#write(lang, tableSource, tableName);
    const whole = await this.#write(lang, source(lang, page, parts, { table }), undefined, measured);
    return [lang, { ...whole, ...withParts, routeParts: { table: tableAsset, files } }];
  }

  //? Per file, the files holding only errors, and one of a module whose labels it holds.
  static #laterFilesOf(packed: readonly string[][]): number[][] {
    const { isOf, named } = DictionaryTextKinds;
    const isErrors = packed.map((groups) => groups.every((group) => isOf(group, "error")));
    const errorFileOf = new Map(
      packed.flatMap((groups, idx) => (isErrors[idx] ? groups.map((group) => [group, idx] as const) : [])),
    );
    return packed.map((groups, idx) => {
      if (isErrors[idx]) return [];
      const files = groups.flatMap((group) => errorFileOf.get(named(group, "error")) ?? []);
      return [...new Set(files)].sort((a, b) => a - b);
    });
  }

  async #write(stem: string, source: string, fileName?: string, measured = false): Promise<DictAsset> {
    const name = fileName ?? `${stem}-${Bun.hash(source).toString(36)}.js`;
    const relPath = `dict/${name}`;
    const [bytes] = await Promise.all([
      measured ? dictionaryServedBytesOf(source) : undefined,
      Bun.write(path.join(this.#absArtifactDir, relPath), source),
    ]);
    return { url: `${DictionaryAssetBuilder.urlPrefix}/${name}`, relPath, ...(bytes === undefined ? {} : { bytes }) };
  }
}
