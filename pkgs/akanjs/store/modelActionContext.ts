import { capitalize, type FetchPolicy, modelNames } from "akanjs/common";
import { type BaseObject, ConstantRegistry } from "akanjs/constant";
import { type FetchProxy, restoreRemoteError } from "akanjs/fetch";
import type { SerializedSlice } from "akanjs/signal";
import type { ErrorReportOption } from "./actionOption";
import { createOnce } from "./createOnce";
import { begunSaveKey, makeFormDrafts, nameSave } from "./formDrafts";
import { makeModelListPatches } from "./modelListPatch";
import { modelStateAt } from "./modelState";
import { makeModelWriteGuard } from "./modelWriteGuard";
import { forgetLeftIn } from "./openSeq";
import { servedEndpointOf } from "./servedEndpointOf";
import { sliceKeysOf } from "./sliceKeys";
import type { DraftState } from "./state";
import type { SetGet } from "./types";
import { UnchosenDates } from "./UnchosenDates";

export type ReportingFetchPolicy = Omit<FetchPolicy, "onError"> & ErrorReportOption;

export const modelActionContextOf = (
  refName: string,
  slice: { [key: string]: SerializedSlice },
  fetch: FetchProxy<any>,
) => {
  const className = capitalize(refName);
  const cnst = ConstantRegistry.getDatabase(refName);
  const modelRef = cnst.full;
  const slices = Object.entries(slice).map(([suffix, serializedSlice]) => {
    const keys = sliceKeysOf(refName, suffix);
    return { sliceName: keys.slice, keys, slice: serializedSlice };
  });
  const names = { ...modelNames(refName), Model: className };
  // A save while a file is still uploading would store the form without it.
  const isUploadingIn = (state: { [key: string]: unknown }) =>
    Object.keys(modelStateAt(state, names, "modelFormUploading")).length > 0;
  const defaultKeyOf = (sliceName: string) => capitalize(sliceName).replace(names.Model, names.defaultModel);
  const defaultModelOf = (state: { [key: string]: unknown }, sliceName: string) =>
    modelStateAt(state, { defaultModel: defaultKeyOf(sliceName) }, "defaultModel");
  const purified = (form: object): BaseObject | null =>
    UnchosenDates.missingIn(refName, form).length ? null : cnst.input.purify(form);
  const inputToSend = (form: object) => {
    const input = purified(form);
    if (input && process.env.NODE_ENV !== "production") UnchosenDates.tell(refName, form);
    return input;
  };
  // A back-navigation replays the pre-write RSC payload; this stamp makes `Load.Units` refetch on re-hydration.
  const staleAtOfSlices = () => {
    const staleAt = new Date();
    return Object.fromEntries(slices.map(({ keys }) => [keys.state.modelStaleAt, staleAt]));
  };
  const updatedAtOf = (model: BaseObject): string | null => {
    const { updatedAt }: { updatedAt?: { toISOString?: () => string } } = model;
    return typeof updatedAt?.toISOString === "function" ? updatedAt.toISOString() : null;
  };
  const servedFetch = <T>(key: string) => {
    const fn = servedEndpointOf<(...args: any[]) => Promise<T>>(fetch, key);
    if (fn) return fn;
    throw restoreRemoteError({ error: "base.error.endpointClosed", data: { endpoint: key } }, 404);
  };
  const formDrafts = makeFormDrafts(refName, names);
  const clearDraft = (ctx: SetGet, draft: DraftState | null) => {
    forgetLeftIn(ctx, names.model);
    return formDrafts.clearDraft(ctx, draft);
  };
  //? An app that closed the generated create may declare its own by that name, whose next argument is no policy.
  const createFormOnce = (form: object, input: object, draft: DraftState | null) => {
    const create = servedFetch<BaseObject>(names.createModel);
    const isOwn = !!fetch.serializedSignal?.[refName]?.endpoint?.[names.createModel];
    if (isOwn) return create(input);
    return createOnce(form, (...named) => create(input, ...named), {
      base: fetch.instance?.http?.baseUrl ?? "",
      begun: () => begunSaveKey(refName, draft, form),
      onBegin: (saveKey) => nameSave(refName, draft, form, saveKey),
    });
  };
  return {
    refName,
    fetch,
    cnst,
    modelRef,
    slices,
    names,
    isUploadingIn,
    defaultKeyOf,
    defaultModelOf,
    purified,
    inputToSend,
    staleAtOfSlices,
    updatedAtOf,
    servedFetch,
    createFormOnce,
    ...makeModelWriteGuard(names),
    ...formDrafts,
    clearDraft,
    ...makeModelListPatches({ cnst, slices }),
  };
};

export type ModelActionContext = ReturnType<typeof modelActionContextOf>;
export type SliceEntry = ModelActionContext["slices"][number];
