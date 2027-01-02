import { Any, type Cls, FIELD_META, Float, ID, Int, SLICE_META } from "akanjs/base";
import { capitalize, moduleNames, sliceNames } from "akanjs/common";
import { type ConstantField, MAX_PAGE_SIZE, resolvePageLimit, resolvePageSkip } from "akanjs/constant";
import { baseDocumentColumns, documentQueryHelper, getFilterSortByKey } from "akanjs/document";
import { type EndpointCls, sliceEndpoint } from "../../signal/endpoint";
import type { EndpointInfo } from "../../signal/endpointInfo";
import { OwnFieldsAnswer } from "../../signal/ownFieldsAnswer";
import { RowAnswer } from "../../signal/rowAnswer";
import type { SliceCls } from "../../signal/slice";
import type { SliceInfo } from "../../signal/sliceInfo";
import type { LiveEndpointOption } from "../../signal/types";
import { invalidSignal as invalid } from "./invalidSignal";
import { ListRows } from "./listRows";
import { LivePause } from "./livePause";
import { LiveReads } from "./liveReads";
import { signalResolverLogger } from "./signalResolverLogger";
import { SliceCrud } from "./sliceCrud";

export class SliceResolver {
  static readonly #cappedListKeys = new Set<string>();
  static resolve(sliceCls: SliceCls): EndpointCls {
    const sliceMeta = sliceCls[SLICE_META] as { [key: string]: SliceInfo };
    const cnst = sliceCls.srv.cnst;
    if (!cnst) throw invalid("Constant is not set for slice");
    const refName = cnst.refName;
    const serviceName = moduleNames(refName).service;

    // Unchecked, an array fails deep in query compilation as the opaque "Unknown document field path: 0".
    const assertSliceQuery = (query: unknown, key: string) => {
      if (Array.isArray(query))
        throw invalid(
          `Slice "${refName}.${key}" exec returned an array instead of a query descriptor. ` +
            `Return a query from the slice's service (e.g. this.${refName}Service.queryBy...(...)), ` +
            `not an executed list (listBy.../findMany...), which resolves to an array.`,
        );
      return query;
    };

    // `builder as any` on purpose: its type derives from per-slice literal type args held here only at runtime.
    class SliceEndpoint extends sliceEndpoint(sliceCls.srv, (builder) => {
      const endpointObj: { [key: string]: EndpointInfo } = {};
      Object.entries(sliceMeta).forEach(([key, sliceInfo]) => {
        if (!sliceInfo.execFn) return;
        const { slice: sliceName, endpoint: namesOfSlice } = sliceNames(refName, key);
        const argLength = sliceInfo.args.length;

        const listKey = namesOfSlice.list;
        const listOf = async (self: any, requestArgs: any[]) => {
          const args = requestArgs.slice(0, argLength);
          const skip = resolvePageSkip(requestArgs[argLength]);
          const limit = SliceResolver.#clientPageLimit(listKey, capitalize(sliceName), requestArgs[argLength + 1]);
          const sort = requestArgs[argLength + 2] ?? "latest";
          const internalArgs = requestArgs.slice(argLength + 3);
          const query = assertSliceQuery(
            await sliceInfo.execFn?.apply(self, [...args, ...internalArgs, documentQueryHelper]),
            key,
          );
          return { query, option: { skip, limit, sort, select: SliceResolver.#selectForConstant(sliceInfo.light) } };
        };
        endpointObj[listKey] = RowAnswer.mark(
          SliceCrud.paged((builder as any).query([sliceInfo.light], sliceInfo.signalOption)._addArgs(sliceInfo.args))
            ._addInternalArgs(sliceInfo.internalArgs)
            .exec(async function (this: any, ...requestArgs: any) {
              const { query, option } = await listOf(this, requestArgs);
              const service = this[serviceName];
              return (await LiveReads.read(service, sliceInfo, query, () => service.__list(query, option))) as any;
            }),
          async function (this: any, ...requestArgs: any) {
            const { query, option } = await listOf(this, requestArgs);
            const service = this[serviceName];
            return await LiveReads.read(service, sliceInfo, query, async () => {
              const text = await ListRows.textOf(service, sliceInfo.light, query as any, option);
              return text === null ? await service.__list(query, option) : new RowAnswer(text);
            });
          },
        );
        if (sliceInfo.liveOption)
          OwnFieldsAnswer.mark(
            endpointObj[listKey],
            (ids) =>
              async function (this: any, ...requestArgs: any) {
                const { query, option } = await listOf(this, requestArgs);
                const queries = [query ?? {}, { id: documentQueryHelper.oneOf(ids) }];
                return await this[serviceName].__list(
                  { kind: "all", queries },
                  { ...option, skip: 0, limit: ids.length },
                );
              },
          );

        // The live exec returns the query itself: the router tests each write against it for room membership.
        if (sliceInfo.liveOption) {
          if (!key)
            throw invalid(
              `The root slice of "${refName}" cannot declare .live(): it is the admin CRUD API, guarded by Admin, ` +
                `and opening it would put every model on a live socket by default.`,
            );
          SliceResolver.#assertLiveSort(refName, key, sliceInfo);
          LivePause.assertDeclared(refName, key, sliceInfo);
          const liveKey = namesOfSlice.live;
          // The list's own guards (a room delivers its rows); `getGuards` would fail closed: rooms carry no doc id.
          const liveBuilder = (builder as any).pubsub(Any, {
            ...sliceInfo.signalOption,
            mcp: false,
            live: {
              refName,
              sliceKey: key,
              sort: sliceInfo.liveOption.sort,
              fallback: sliceInfo.liveOption.fallback,
              payload: sliceInfo.liveOption.payload,
              pauseOn: sliceInfo.liveOption.pauseOn,
            } satisfies LiveEndpointOption,
          });
          endpointObj[liveKey] = liveBuilder
            ._addRoomArgs(sliceInfo.args)
            ._addInternalArgs(sliceInfo.internalArgs)
            .exec(async function (this: any, ...requestArgs: any) {
              const args = requestArgs.slice(0, argLength);
              // Checked here too: a client bundle older than the pauseOn declaration would still subscribe.
              LivePause.assertNotPaused(liveKey, sliceInfo, args);
              const internalArgs = requestArgs.slice(argLength);
              return assertSliceQuery(
                await sliceInfo.execFn?.apply(this, [...args, ...internalArgs, documentQueryHelper]),
                key,
              );
            });
        }

        const insightKey = namesOfSlice.insight;
        endpointObj[insightKey] = (builder as any)
          .query(sliceInfo.insight, sliceInfo.signalOption)
          ._addArgs(sliceInfo.args)
          ._addInternalArgs(sliceInfo.internalArgs)
          .exec(async function (this: any, ...requestArgs: any) {
            const args = requestArgs.slice(0, argLength);
            const internalArgs = requestArgs.slice(argLength);
            const query = assertSliceQuery(
              await sliceInfo.execFn?.apply(this, [...args, ...internalArgs, documentQueryHelper]),
              key,
            );
            const service = this[serviceName];
            return await LiveReads.read(service, sliceInfo, query, () => service.__insight(query));
          });
      });

      Object.assign(endpointObj, SliceCrud.endpoints(builder, sliceCls, cnst));
      return endpointObj;
    }) {}
    return SliceEndpoint;
  }
  // A client places a row as SQLite and Postgres order these, NULL included; any other value is ordered by each
  // dialect's own JSON rules. That only warns, since whether it matters is the author's call.
  static readonly #clientOrderableTypes = new Set<unknown>([Int, Float, String, ID, Boolean, Date]);
  static #assertLiveSort(refName: string, key: string, sliceInfo: SliceInfo) {
    const lightFields =
      (sliceInfo.light as unknown as { [FIELD_META]?: Record<string, ConstantField> })[FIELD_META] ?? {};
    for (const sortKey of sliceInfo.liveOption?.sort ?? []) {
      const sort = getFilterSortByKey(sliceInfo.filter, sortKey);
      if (!sort)
        throw invalid(`Live slice "${refName}.${key}" declares sort "${sortKey}", which the model does not have.`);
      for (const path of Object.keys(sort)) {
        if (baseDocumentColumns.has(path)) continue;
        if (!(path in lightFields))
          throw invalid(
            `Live slice "${refName}.${key}" declares sort "${sortKey}" on "${path}", which is not in ` +
              `Light${capitalize(refName)}. A subscriber cannot order by a field it never receives.`,
          );
        const { modelRef, isArray, isMap } = lightFields[path].getProps();
        if (!isArray && !isMap && SliceResolver.#clientOrderableTypes.has(modelRef)) continue;
        signalResolverLogger.warn(
          `Live slice "${refName}.${key}" sorts "${sortKey}" by "${path}", which is not an Int, Float, String, ID, ` +
            `Boolean or Date field, so a client placing a new row may disagree with the server. Sort by one of ` +
            `those, or leave "${sortKey}" out of .live({ sort }) so the list refetches when a row arrives.`,
        );
      }
    }
  }
  // `limit: 0` is Mongo's "every row", which a client is never served: it gets the most one page may hold instead.
  // A warning, never a throw, in every environment: a page that works in production must not throw in local.
  static #clientPageLimit(listKey: string, storeKey: string, asked: unknown) {
    const isCapped = asked === 0 || Number(asked) > MAX_PAGE_SIZE;
    if (!isCapped) return resolvePageLimit(asked);
    if (!SliceResolver.#cappedListKeys.has(listKey)) {
      SliceResolver.#cappedListKeys.add(listKey);
      signalResolverLogger.warn(
        `${listKey} was asked for limit: ${String(asked)} and served at most ${MAX_PAGE_SIZE} rows, the most a client may take; ` +
          `any row past them is dropped and the client is not told. Page with skip/limit at ${MAX_PAGE_SIZE} or fewer per request ` +
          `(st.do.loadMoreOf${storeKey}() while hasMoreOf${storeKey}), or aggregate on the server in an insight or a dedicated endpoint`,
      );
    }
    return MAX_PAGE_SIZE;
  }
  static #selectCache = new WeakMap<Cls, Record<string, true>>();
  static #selectForConstant(constant: Cls): Record<string, true> | undefined {
    const cached = SliceResolver.#selectCache.get(constant);
    if (cached) return cached;
    const fields = (constant as { [FIELD_META]?: Record<string, unknown> })[FIELD_META];
    if (!fields) return undefined;
    const select = Object.fromEntries(Object.keys(fields).map((field) => [field, true] as const));
    SliceResolver.#selectCache.set(constant, select);
    return select;
  }
}
