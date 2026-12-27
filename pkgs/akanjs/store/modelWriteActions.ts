import { DataList, type Dayjs, type GetStateObject } from "akanjs/base";
import type { DynamicRecord } from "akanjs/common";
import type { BaseObject } from "akanjs/constant";
import type { CreateOption } from "./actionOption";
import { FormDefaults } from "./formDefaults";
import type { ModelActionContext, ReportingFetchPolicy } from "./modelActionContext";
import { modelStateAt } from "./modelState";
import type { SetGet } from "./types";

type Input = BaseObject;
type Full = BaseObject;

export const formSaveActionsOf = (ctx: ModelActionContext) => {
  const { modelRef, names, isUploadingIn, defaultModelOf, purified, inputToSend, staleAtOfSlices, servedFetch } = ctx;
  const { openSeqOf, isOvertaken, isSavedFormOpen, withFlag, openModelPatchOf } = ctx;
  const { clearDraft, savingDraft, namingChanges, createdListPatchOf, applyLiveCreate, updatedListPatchOf } = ctx;
  return {
    [names.createModelInForm]: async function (
      this: SetGet,
      { path, modal, sliceName = names.model, onError, onSuccess }: CreateOption<Full> = {},
    ) {
      const currentState = this.get();
      const modelForm = modelStateAt(currentState, names, "modelForm");
      const defaultModel = defaultModelOf(currentState, sliceName);
      const modelInput = inputToSend(modelForm);

      if (!modelInput || isUploadingIn(currentState)) return;
      const openSeq = openSeqOf(this);
      const draft = modelStateAt(currentState, names, "modelDraft");
      const model = await withFlag(this, {
        flag: { key: names.modelLoading, value: true },
        onError,
        request: () => savingDraft(this, draft, modelForm, () => servedFetch<Full>(names.createModel)(modelInput)),
        land: (model, ownsFlag) => {
          this.set({
            ...(isSavedFormOpen(this, openSeq, modelForm)
              ? {
                  [names.modelForm]: FormDefaults.formOf(modelRef, defaultModel),
                  [names.modelDraft]: clearDraft(this, draft),
                }
              : {}),
            ...(isOvertaken(this, openSeq)
              ? {}
              : { [names.model]: model, [names.modelViewAt]: new Date(), [names.modelModal]: modal ?? null }),
            ...(ownsFlag ? { [names.modelLoading]: false } : {}),
            ...staleAtOfSlices(),
            ...(typeof path === "string" && path ? { [path]: model } : {}),
            ...createdListPatchOf(sliceName, model, this.get()),
          });
        },
      });
      applyLiveCreate.call(this, sliceName, model);
      await onSuccess?.(model);
    },
    [names.updateModelInForm]: async function (
      this: SetGet,
      { path, modal, sliceName = names.model, refuseOverwrite, onError, onSuccess }: CreateOption<Full> = {},
    ) {
      const currentState = this.get();
      const model = modelStateAt(currentState, names, "model");
      const modelForm = modelStateAt(currentState, names, "modelForm");
      const defaultModel = defaultModelOf(currentState, sliceName);
      const modelInput = inputToSend(modelForm);
      if (!modelInput || isUploadingIn(currentState)) return;
      const openSeq = openSeqOf(this);
      const draft = modelStateAt(currentState, names, "modelDraft");
      const updatedModel = await withFlag(this, {
        flag: model?.id === modelForm.id ? { key: names.modelLoading, value: modelForm.id } : null,
        onError,
        request: () =>
          savingDraft(this, draft, modelForm, () =>
            namingChanges(this, modelForm, { refuseOverwrite }, (named) =>
              servedFetch<Full>(names.updateModel)(modelForm.id, modelInput, ...named),
            ),
          ),
        land: (updatedModel, ownsFlag) => {
          const latest = this.get();
          this.set({
            ...openModelPatchOf(latest, updatedModel, ownsFlag, { [names.modelViewAt]: new Date() }),
            ...(isSavedFormOpen(this, openSeq, modelForm)
              ? {
                  [names.modelForm]: FormDefaults.formOf(modelRef, defaultModel),
                  [names.modelDraft]: clearDraft(this, draft),
                }
              : {}),
            ...(isOvertaken(this, openSeq) ? {} : { [names.modelModal]: modal ?? null }),
            ...staleAtOfSlices(),
            ...(typeof path === "string" && path ? { [path]: updatedModel } : {}),
            ...updatedListPatchOf(latest, updatedModel),
          });
        },
      });
      await onSuccess?.(updatedModel);
    },
    [names.checkModelSubmitable]: function (this: SetGet, disabled?: boolean) {
      const currentState = this.get();
      const modelSubmit = modelStateAt(currentState, names, "modelSubmit");
      const modelInput = purified(modelStateAt(currentState, names, "modelForm"));
      const isDisabled = !modelInput || isUploadingIn(currentState) || disabled;
      this.set({ [names.modelSubmit]: { ...modelSubmit, disabled: isDisabled } });
    },
    [names.submitModel]: async function (this: SetGet, option?: CreateOption<Full>) {
      const submitting = (patch: (submit: { times: number }) => object) => {
        const modelSubmit = modelStateAt(this.get(), names, "modelSubmit");
        this.set({ [names.modelSubmit]: { ...modelSubmit, ...patch(modelSubmit) } });
      };
      const modelForm = modelStateAt(this.get(), names, "modelForm");
      const save = (this as unknown as DynamicRecord)[
        modelForm.id ? names.updateModelInForm : names.createModelInForm
      ] as (option?: CreateOption<Full>) => Promise<void>;
      submitting(() => ({ loading: true }));
      try {
        await save(option);
      } catch (error) {
        submitting(() => ({ loading: false }));
        throw error;
      }
      submitting(({ times }) => ({ loading: false, times: times + 1 }));
    },
  };
};

export const modelWriteActionsOf = (ctx: ModelActionContext) => {
  const { cnst, slices, names, inputToSend, staleAtOfSlices, servedFetch } = ctx;
  const { openSeqOf, isOvertaken, withFlag, openModelPatchOf } = ctx;
  const { createdListPatchOf, applyLiveCreate, updatedListPatchOf } = ctx;
  return {
    [names.createModel]: async function (
      this: SetGet,
      data: GetStateObject<Input>,
      { path, modal, sliceName = names.model, onError, onSuccess }: CreateOption<Full> = {},
    ) {
      const modelInput = inputToSend(data);
      if (!modelInput) return;
      const openSeq = openSeqOf(this);
      const model = await withFlag(this, {
        flag: { key: names.modelLoading, value: true },
        onError,
        request: () => servedFetch<Full>(names.createModel)(modelInput),
        land: (model, ownsFlag) => {
          this.set({
            ...(isOvertaken(this, openSeq)
              ? {}
              : { [names.model]: model, [names.modelViewAt]: new Date(), [names.modelModal]: modal ?? null }),
            ...(ownsFlag ? { [names.modelLoading]: false } : {}),
            ...staleAtOfSlices(),
            ...(typeof path === "string" && path ? { [path]: model } : {}),
            ...createdListPatchOf(sliceName, model, this.get()),
          });
        },
      });
      applyLiveCreate.call(this, sliceName, model);
      await onSuccess?.(model);
    },
    [names.updateModel]: async function (
      this: SetGet,
      id: string,
      data: GetStateObject<Input>,
      { path, modal, onError, onSuccess }: CreateOption<Full> = {},
    ) {
      const model = modelStateAt(this.get(), names, "model");
      const modelInput = inputToSend(data);
      if (!modelInput) return;
      const openSeq = openSeqOf(this);
      const updatedModel = await withFlag(this, {
        flag: model?.id === id ? { key: names.modelLoading, value: id } : null,
        onError,
        request: () => servedFetch<Full>(names.updateModel)(id, modelInput),
        land: (updatedModel, ownsFlag) => {
          const latest = this.get();
          this.set({
            ...openModelPatchOf(latest, updatedModel, ownsFlag, { [names.modelViewAt]: new Date() }),
            ...(isOvertaken(this, openSeq) ? {} : { [names.modelModal]: modal ?? null }),
            ...staleAtOfSlices(),
            ...(typeof path === "string" && path ? { [path]: updatedModel } : {}),
            ...updatedListPatchOf(latest, updatedModel),
          });
        },
      });
      await onSuccess?.(updatedModel);
    },
    [names.removeModel]: async function (
      this: SetGet,
      id: string,
      options?: ReportingFetchPolicy & { modal?: string | null },
    ) {
      const { modal, onError, ...fetchPolicyOptions } = options ?? {};
      await withFlag(this, {
        flag: null,
        onError,
        request: () => servedFetch<Full & { removedAt: Dayjs | null }>(names.removeModel)(id, fetchPolicyOptions),
        land: (model) => {
          const currentState = this.get();
          if (!model.removedAt) {
            const listPatch = updatedListPatchOf(currentState, model);
            this.set({
              ...listPatch,
              ...(modal !== undefined && Object.keys(listPatch).length ? { [names.modelModal]: modal } : {}),
              ...staleAtOfSlices(),
            });
            return;
          }
          const removedPatch: { [key: string]: unknown } = {};
          for (const { keys } of slices) {
            const namesOfSlice = keys.state;
            const modelList = modelStateAt(currentState, namesOfSlice, "modelList");
            const modelSelection = modelStateAt(currentState, namesOfSlice, "modelSelection");
            const modelInsight = modelStateAt(currentState, namesOfSlice, "modelInsight");
            if (currentState[namesOfSlice.modelListLoading] || !modelList.has(model.id)) continue;
            removedPatch[namesOfSlice.modelList] = new DataList(modelList).delete(id);
            removedPatch[namesOfSlice.modelInsight] = new cnst.insight().set({
              ...modelInsight,
              count: modelInsight.count - 1,
            });
            if (modelSelection.has(model.id))
              removedPatch[namesOfSlice.modelSelection] = new DataList(modelSelection).delete(id);
            if (modal !== undefined) removedPatch[names.modelModal] = modal;
          }
          this.set({ ...removedPatch, ...staleAtOfSlices() });
        },
      });
    },
    [names.mergeModel]: async function (
      this: SetGet,
      modelOrId: Full | string,
      data: Partial<Full>,
      options?: ReportingFetchPolicy,
    ) {
      const { onError, ...fetchPolicyOptions } = options ?? {};
      const id = typeof modelOrId === "string" ? modelOrId : modelOrId.id;
      const model = modelStateAt(this.get(), names, "model");
      await withFlag(this, {
        flag: id === model?.id ? { key: names.modelLoading, value: id } : null,
        onError,
        request: () => servedFetch<Full>(names.mergeModel)(modelOrId, data, fetchPolicyOptions),
        land: (updatedModel, ownsFlag) => {
          const latest = this.get();
          this.set({
            ...openModelPatchOf(latest, updatedModel, ownsFlag),
            ...staleAtOfSlices(),
            ...updatedListPatchOf(latest, updatedModel),
          });
        },
      });
    },
  };
};
