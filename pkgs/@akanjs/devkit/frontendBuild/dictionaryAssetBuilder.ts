import path from "node:path";
import { type Dictionary, Translator } from "akanjs/client";
import { currentTextsUrlOf } from "akanjs/client/dictionaryTextGroup";
import type { AkanI18nConfig } from "akanjs/common";
import type { DictAsset } from "akanjs/server/buildContract";
import type { App } from "../command";
import { DictionaryTextKinds } from "../routeAnalysis/dictionaryTextKinds";
import { DictionaryFileSource } from "./dictionaryFileSource";
import { type DictionaryPack as RoutePack, DictionaryPacking } from "./dictionaryPacking";
import { type DictionaryLatePart, type DictionaryPageList, DictionaryPageLists } from "./dictionaryPageLists";
import { DictionaryTextGroups } from "./dictionaryTextGroups";
import { dictionaryBrotliBytesOf, dictionaryServedBytesOf } from "./precompressArtifacts";

export interface DictionaryAssetBuildOptions {
  /** Each locale's API descriptions go to a file of their own, loaded where shown. */
  splitApi?: boolean;
  /** The groups each route can show; a route left out loads the whole page file. */
  routes?: ReadonlyMap<string, readonly string[]>;
  /** The files opened by `import()`, by the id they ask by: a route's files leave out what only these show. */
  late?: ReadonlyMap<string, DictionaryLatePart>;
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
  //? Every file by its groups: those routes load by themselves, then those only a page's list names.
  files: string[][];
  lists: DictionaryPageList[];
  listByRoute: Record<string, number>;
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
    { splitApi = false, routes, late, everyGroupAlone = false }: DictionaryAssetBuildOptions = {},
  ): Promise<DictionaryAssets> {
    const allDictionary = await DictionaryFileSource.loadAll(this.#app);
    if (!allDictionary) return { assets: {} };
    const locales: LocalePages[] = i18n.locales.map((lang) => {
      const dictionary = Translator.fillFromDefault(allDictionary, lang, i18n.defaultLocale);
      const split = splitApi ? DictionaryAssetBuilder.splitApi(dictionary) : { page: dictionary, api: {} };
      return { lang, ...split, texts: DictionaryTextGroups.of(split.page) };
    });
    const groups = [...new Set(locales.flatMap(({ texts }) => Object.keys(texts)))].sort();
    const sizing = locales.find(({ lang }) => lang === i18n.defaultLocale) ?? locales[0];
    const shown = new Map(
      [...(routes ?? [])].map(([id, held]) => [id, DictionaryTextKinds.expand(held, groups)] as const),
    );
    const packed = shown.size && sizing ? DictionaryAssetBuilder.#pack(shown, sizing, groups) : null;
    if (packed?.wholeRoutes.length)
      this.#app.verbose(
        `[dictionary] ${packed.wholeRoutes.length} route(s) load the whole page dictionary: their own files would not be smaller. Routes: ${packed.wholeRoutes.join(", ")}`,
      );
    if (packed?.ownParts.length)
      this.#app.verbose(
        `[dictionary] ${packed.ownParts.length} file(s) hold the texts of a route past its ${DictionaryPacking.bound} files`,
      );
    const { apiGroup } = DictionaryAssetBuilder;
    const hasApi = !!groups.length && locales.every(({ api }) => Object.keys(api).length > 0);
    const apiOf = (id: string) => (hasApi && routes?.get(id)?.includes(apiGroup) ? [apiGroup] : []);
    const measured = !!packed && Object.keys(packed.partsByRoute).length > 0;
    const pack: LocalePack | null =
      measured && sizing
        ? DictionaryAssetBuilder.#withLists(packed, { shown, late, groups, sizing, apiOf, hasApi })
        : everyGroupAlone
          ? {
              parts: groups.map((group) => [group]),
              ownParts: [],
              partsByRoute: {},
              files: groups.map((group) => [group]),
              lists: [],
              listByRoute: {},
            }
          : null;
    const apiFile = pack && hasApi ? pack.files.length + pack.lists.length : null;
    const filesOf = (id: string) => {
      const list = pack?.listByRoute[id];
      return [
        ...(pack?.partsByRoute[id] ?? []),
        ...(apiFile !== null && apiOf(id).length ? [apiFile] : []),
        ...(pack && list !== undefined ? [pack.files.length + list] : []),
      ];
    };
    const assets = await Promise.all(locales.map((locale) => this.#writeLocale(locale, pack, measured)));
    const files = assets.flatMap(([, asset]) => [
      asset,
      ...Object.values(asset.parts ?? {}),
      ...(asset.routeParts ? [asset.routeParts.table, ...asset.routeParts.files] : []),
    ]);
    this.#app.verbose(`[base-artifact] dictionaries -> ${files.map((asset) => asset.relPath).join(", ")}`);
    if (!pack?.parts.length) return { assets: Object.fromEntries(assets) };
    if (!everyGroupAlone || routes?.size) {
      const routed = Object.keys(pack.partsByRoute);
      return {
        assets: Object.fromEntries(assets),
        routes: Object.fromEntries(routed.map((routeId) => [routeId, filesOf(routeId)])),
      };
    }
    const groupFiles = Object.fromEntries(groups.map((group, idx) => [group, idx]));
    return {
      assets: Object.fromEntries(assets),
      groups: apiFile === null ? groupFiles : { ...groupFiles, [apiGroup]: apiFile },
    };
  }

  //? Sized on the default locale, whose texts every other locale's fill from: the same files hold the same groups.
  static #pack(routes: ReadonlyMap<string, readonly string[]>, { lang, texts }: LocalePages, groups: string[]) {
    //? The exports a file carries are counted too, its table's name at its longest: the build's names are not known yet.
    const table = `${DictionaryAssetBuilder.urlPrefix}/${lang}-groups-${"x".repeat(13)}.js`;
    const servedBytesOf = (held: readonly string[]) => {
      const whole = held.length === groups.length;
      const exports = whole ? { table } : { table, groups: [...held] };
      const source = DictionaryAssetBuilder.source(
        lang,
        DictionaryTextGroups.assemble(texts, held),
        undefined,
        exports,
      );
      return dictionaryBrotliBytesOf(source);
    };
    return DictionaryPacking.packUnderWhole(routes, DictionaryAssetBuilder.#bytesIn(texts), groups, servedBytesOf);
  }

  static #bytesIn(texts: Dictionary) {
    return (group: string) => JSON.stringify(texts[group] ?? {}).length;
  }

  static #withLists(
    pack: RoutePack,
    {
      shown,
      late = new Map(),
      groups,
      sizing,
      apiOf,
      hasApi,
    }: {
      shown: ReadonlyMap<string, readonly string[]>;
      late?: ReadonlyMap<string, DictionaryLatePart>;
      groups: string[];
      sizing: LocalePages;
      apiOf: (id: string) => string[];
      hasApi: boolean;
    },
  ): LocalePack {
    const { apiGroup } = DictionaryAssetBuilder;
    const own = [...pack.parts, ...pack.ownParts];
    const routes = Object.entries(pack.partsByRoute).map(([id, held]) => {
      const has = new Set([...held.flatMap((idx) => own[idx] ?? []), ...apiOf(id)]);
      return [id, { shown: shown.get(id) ?? [], held: has }] as const;
    });
    const { lists, listByRoute } = new DictionaryPageLists({
      routes: new Map(routes),
      parts: late,
      known: groups,
      bytesOf: DictionaryAssetBuilder.#bytesIn(sizing.texts),
      ...(hasApi ? { alone: apiGroup } : {}),
    }).build();
    const written = new Set([apiGroup, ...own.map(String)]);
    const named = lists.flatMap((list) => [
      ...list.errors,
      ...Object.values(list.late).flatMap((files) => files ?? []),
      ...Object.values(list.lateErrors).flat(),
    ]);
    const files = [...own, ...named.filter((held) => !written.has(String(held)) && !!written.add(String(held)))];
    return { ...pack, files, lists, listByRoute };
  }

  async #writeLocale(
    { lang, page, api, texts }: LocalePages,
    pack: LocalePack | null,
    measured: boolean,
  ): Promise<readonly [string, DictAsset]> {
    const { source, apiPart, apiGroup } = DictionaryAssetBuilder;
    const packed = pack?.files.length ? pack.files : null;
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
    const laterFiles = measured ? [] : DictionaryAssetBuilder.#laterFilesOf(packed);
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
    //? A route's own file holds groups a shared file holds too: a group missed is fetched from the shared one.
    const groupIndex = Object.fromEntries(pack.parts.flatMap((groups, idx) => groups.map((group) => [group, idx])));
    const shared = groupFiles.slice(0, pack.parts.length).map(({ url }) => url);
    const tableSource = `export const lang = ${JSON.stringify(lang)};\nexport const files = ${JSON.stringify(shared)};\nexport default ${JSON.stringify(groupIndex)};\n`;
    const tableAsset = await this.#write(lang, tableSource, tableName);
    const whole = await this.#write(lang, source(lang, page, parts, { table }), undefined, measured);
    const urlByGroups = new Map([
      ...(apiAsset ? [[apiGroup, apiAsset.url] as const] : []),
      ...packed.map((groups, idx) => [String(groups), groupFiles[idx]?.url ?? ""] as const),
    ]);
    const urlsOf = (files: string[][]) => files.map((groups) => urlByGroups.get(String(groups)) ?? "");
    const urlsByPart = (files: Record<string, string[][] | null>) =>
      Object.fromEntries(Object.entries(files).map(([part, held]) => [part, held ? urlsOf(held) : [whole.url]]));
    const lists = await Promise.all(
      pack.lists.map(({ errors, late, lateErrors }, idx) =>
        this.#write(
          `${lang}-list-${idx}`,
          DictionaryFileSource.listOf(lang, {
            table,
            later: urlsOf(errors),
            late: urlsByPart(late),
            lateErrors: urlsByPart(lateErrors),
          }),
          undefined,
          measured,
        ),
      ),
    );
    //? Rewritten by each build at an address none changes, with the texts themselves: a cache may hold it and no longer
    //? have a file it named.
    if (pack.lists.some(({ late }) => Object.keys(late).length))
      await this.#write(lang, JSON.stringify(page), path.basename(currentTextsUrlOf(lang)));
    const files = [...groupFiles, ...lists, ...(apiAsset ? [apiAsset] : [])];
    return [lang, { ...whole, ...withParts, routeParts: { table: tableAsset, files } }];
  }

  //? Development, whose routes have no list: per file, the files holding only errors, and one of a module whose labels it
  //? holds.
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
