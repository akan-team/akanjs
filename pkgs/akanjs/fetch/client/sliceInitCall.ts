import type { sliceNames } from "akanjs/common";
import { type BaseInsight, type BaseObject, ConstantRegistry } from "akanjs/constant";
import type { SerializedSlice } from "akanjs/signal";
import type { ClientHandlers } from "./clientHandlers";
import type { FetchHandler } from "./fetchClientTypes";
import { SliceInitHandle } from "./sliceInitHandle";
import { expandQueryArgs, normalizeQueryArgs } from "./sliceQueryArgs";

type SliceNames = ReturnType<typeof sliceNames>;

export const sliceInitOf =
  (
    handlers: ClientHandlers,
    { slice: sliceName, endpoint: names }: SliceNames,
    { refName, suffix, slice }: { refName: string; suffix: string; slice: SerializedSlice },
  ): FetchHandler =>
  (...argData) => {
    const argLength = slice.args.length;
    const cnst = ConstantRegistry.getDatabase(refName);
    const queryArgs = normalizeQueryArgs(
      Array.from({ length: Math.min(argData.length, argLength) }, (_, idx) => argData[idx]),
      slice.args,
    );
    const fetchQueryArgs = expandQueryArgs(queryArgs, slice.args);
    const option = (argData[argLength] ?? {}) as { page?: number; limit?: number; sort?: string; insight?: boolean };
    const { page = 1, limit = 20, sort = "latest", insight: fetchInsight = true } = option;
    const skip = (page - 1) * limit;
    const listFn = handlers.require<(...args: unknown[]) => Promise<unknown[]>>(names.list, names.init);
    const insightFn = handlers.require<(...args: unknown[]) => Promise<unknown>>(names.insight, names.init);

    // Both calls leave now, before anything reads a field — splitting the result must not serialize them.
    const listRequest = listFn(...fetchQueryArgs, skip, limit, sort, {
      ...option,
      crystalize: false,
    }) as Promise<BaseObject[]>;
    const insightRequest = (
      fetchInsight ? insightFn(...fetchQueryArgs, { ...option, crystalize: false }) : Promise.resolve(null)
    ) as Promise<BaseInsight | null>;
    return new SliceInitHandle({
      refName,
      suffix,
      sliceName,
      argLength,
      queryArgs,
      page,
      limit,
      sort,
      listRequest,
      insightRequest,
      light: cnst.light as unknown as new (obj?: unknown) => BaseObject,
      insight: cnst.insight as unknown as new (obj?: unknown) => object,
    }).build();
  };

export const sliceGetInitOf =
  (handlers: ClientHandlers, { endpoint: names }: SliceNames): FetchHandler =>
  async (...args) => {
    const initFn = handlers.require<(...args: unknown[]) => Record<string, Promise<unknown>>>(
      names.init,
      names.getInit,
    );
    return (await initFn(...args))[names.initResult];
  };
