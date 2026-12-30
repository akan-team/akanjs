import { DataList } from "akanjs/base";
import type { DynamicRecord } from "akanjs/common";
import { type BaseObject, type ConstantModel, withSharedInstances } from "akanjs/constant";
import type { LiveEventPayload, SerializedSlice } from "akanjs/signal";
import { lastPageOf } from "./lastPageOf";
import { modelStateAt } from "./modelState";
import type { sliceKeysOf } from "./sliceKeys";
import type { SetGet } from "./types";

type ModelRow = BaseObject;
export interface PatchedSlice {
  sliceName: string;
  keys: ReturnType<typeof sliceKeysOf>;
  slice: SerializedSlice;
}
interface ListPatchSource {
  cnst: ConstantModel;
  slices: PatchedSlice[];
}

/** Whether the row held was written later; a copy that lost its dates, as a spread makes one, is taken as it is. */
const isLater = ({ updatedAt: heldAt }: ModelRow, { updatedAt }: ModelRow) =>
  Number(updatedAt) > 0 && Number(heldAt) > Number(updatedAt);

export const makeModelListPatches = ({ cnst, slices }: ListPatchSource) => {
  const lightOf = (model: ModelRow) => new cnst.light().set(model) as unknown as ModelRow;
  const sliceNamed = (sliceName: string) => slices.find((entry) => entry.sliceName === sliceName);
  const countPatchOf = ({ keys }: PatchedSlice, state: { [key: string]: unknown }, change: 1 | -1) => {
    const modelInsight = modelStateAt(state, keys.state, "modelInsight");
    const count = modelInsight.count + change;
    return {
      [keys.state.modelInsight]: new cnst.insight().set({ ...modelInsight, count }),
      [keys.state.lastPageOfModel]: lastPageOf(count, modelStateAt(state, keys.state, "limitOfModel")),
    };
  };
  // A live slice places the row through `applyLive`, so the server's echo of this create is not counted twice.
  const createdListPatchOf = (sliceName: string, model: ModelRow, seen: { [key: string]: unknown }) => {
    const target = sliceNamed(sliceName);
    if (!target || target.slice.live || seen[target.keys.state.modelListLoading]) return {};
    const { modelList } = target.keys.state;
    return {
      [modelList]: new DataList([model, ...(seen[modelList] as DataList<ModelRow>)]),
      ...countPatchOf(target, seen, 1),
    };
  };
  const tellLive = (self: SetGet, target: PatchedSlice, event: LiveEventPayload) => {
    if (!target.slice.live) return;
    const applyLive = (self as unknown as DynamicRecord)[target.keys.action.applyLiveModel] as
      | ((event: LiveEventPayload, option: { isOwn: boolean }) => void)
      | undefined;
    applyLive?.(event, { isOwn: true });
  };
  function applyLiveCreate(this: SetGet, sliceName: string, model: ModelRow) {
    const target = sliceNamed(sliceName);
    if (!target?.slice.live) return;
    tellLive(this, target, { op: "enter", id: model.id, light: lightOf(model) });
  }
  const removedListPatchOf = (state: { [key: string]: unknown }, id: string) => {
    const holding = slices.filter(
      ({ keys }) => !state[keys.state.modelListLoading] && (state[keys.state.modelList] as DataList<ModelRow>).has(id),
    );
    const patch: { [key: string]: unknown } = {};
    for (const target of holding) {
      const { modelList, modelSelection } = target.keys.state;
      const selection = state[modelSelection] as DataList<ModelRow>;
      patch[modelList] = new DataList(state[modelList] as DataList<ModelRow>).delete(id);
      if (selection.has(id)) patch[modelSelection] = new DataList(selection).delete(id);
      Object.assign(patch, countPatchOf(target, state, -1));
    }
    return { patch, holding };
  };
  function applyLiveRemove(this: SetGet, holding: PatchedSlice[], id: string) {
    for (const target of holding) tellLive(this, target, { op: "leave", id });
  }
  //? A sorted value that changed is told before the row on screen takes it, or its event finds nothing that moved.
  function applyLiveUpdate(this: SetGet, model: ModelRow) {
    const state = this.get() as { [key: string]: unknown };
    for (const target of slices) {
      if (!target.slice.live || state[target.keys.state.modelListLoading]) continue;
      const held = (state[target.keys.state.modelList] as DataList<ModelRow>).get(model.id);
      if (!held || isLater(held, model)) continue;
      tellLive(this, target, { op: "update", id: model.id, light: lightOf(model) });
    }
  }
  const updatedListPatchOf = (state: { [key: string]: unknown }, ...updatedModels: ModelRow[]) => {
    const lightModels = withSharedInstances(() => updatedModels.map(lightOf));
    const patch: { [key: string]: DataList<ModelRow> } = {};
    for (const { keys, slice } of slices) {
      const namesOfSlice = keys.state;
      const modelList = state[namesOfSlice.modelList] as DataList<ModelRow>;
      if (state[namesOfSlice.modelListLoading] || !lightModels.some(({ id }) => modelList.has(id))) continue;
      const nextList = new DataList(modelList);
      for (const lightModel of lightModels) {
        const held = nextList.get(lightModel.id);
        // The event of somebody's later write can come before the answer to one's own.
        if (held && !(slice.live && isLater(held, lightModel))) nextList.set(lightModel);
      }
      patch[namesOfSlice.modelList] = nextList;
    }
    return patch;
  };
  return {
    createdListPatchOf,
    applyLiveCreate,
    applyLiveUpdate,
    updatedListPatchOf,
    removedListPatchOf,
    applyLiveRemove,
  };
};
