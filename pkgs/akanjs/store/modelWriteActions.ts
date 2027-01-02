import type { Dayjs, GetStateObject } from "akanjs/base";
import { type DynamicRecord, plainFieldsOf } from "akanjs/common";
import type { BaseObject } from "akanjs/constant";
import type { CreateOption } from "./actionOption";
import { type DraftFlushing, flushDraftsKey } from "./draftFlush";
import type { ModelActionContext, ReportingFetchPolicy } from "./modelActionContext";
import { modelStateAt } from "./modelState";
import { newFormOf } from "./newFormOf";
import { OpenedForm } from "./openedForm";
import type { OpenSeq } from "./openSeq";
import { keepTypedDuringSave } from "./typedDuringSave";
import type { SetGet } from "./types";

type Input = BaseObject;
type Full = BaseObject;

interface FormSaveOption extends CreateOption<Full> {
  /** Called at once as the saved form leaves the store, with what has been typed in it since the save began. */
  onFormSaved?: (model: Full, typed: object) => void;
}

export const formSaveActionsOf = (ctx: ModelActionContext) => {
  const { modelRef, names, isUploadingIn, defaultModelOf, purified, inputToSend, staleAtOfSlices, servedFetch } = ctx;
  const { openSeqOf, isOvertaken, isSavedFormOpen, withFlag, createdModelPatchOf, openModelPatchOf } = ctx;
  const { refName, updatedAtOf, openedForm, clearDraft, savingDraft, namingChanges, createFormOnce } = ctx;
  const { createdListPatchOf, applyLiveCreate, answeredListPatchOf } = ctx;
  /** What has been typed in the form since its save began, `null` once another one is open. */
  const typedSince = (ctx: SetGet, openSeq: OpenSeq, saved: Full, opened: OpenedForm | undefined) => {
    if (!isSavedFormOpen(ctx, openSeq, saved)) return null;
    const form = modelStateAt(ctx.get(), names, "modelForm");
    const present = openedForm(ctx);
    //? A discard puts back the very form that was opened, and nobody typed that.
    if (form === present?.form) return {};
    //? Opened anew by a read under way it has the values from before the save, and a new one those its model made for it.
    const typed = present === opened && saved.id ? null : present?.changedIn(form);
    const changed = new OpenedForm(saved, modelRef).changedIn(form).filter((field) => typed?.includes(field) ?? true);
    const fields = plainFieldsOf(form);
    return Object.fromEntries(changed.map((field) => [field, fields[field]]));
  };
  return {
    [names.createModelInForm]: async function (
      this: SetGet,
      { path, modal, sliceName = names.model, onError, onSuccess, onFormSaved }: FormSaveOption = {},
    ) {
      const currentState = this.get();
      const modelForm = modelStateAt(currentState, names, "modelForm");
      const defaultModel = defaultModelOf(currentState, sliceName);
      const modelInput = inputToSend(modelForm);

      if (!modelInput || isUploadingIn(currentState)) return;
      const openSeq = openSeqOf(this);
      const draft = modelStateAt(currentState, names, "modelDraft");
      const opened = openedForm(this);
      const model = await withFlag(this, {
        flag: { key: names.modelLoading, value: true },
        onError,
        request: () => savingDraft(this, draft, modelForm, () => createFormOnce(modelForm, modelInput, draft)),
        land: (model, ownsFlag) => {
          const typed = isOvertaken(this, openSeq) ? null : typedSince(this, openSeq, modelForm, opened);
          this.set({
            ...(isSavedFormOpen(this, openSeq, modelForm)
              ? { [names.modelForm]: newFormOf(modelRef, defaultModel), [names.modelDraft]: clearDraft(this, draft) }
              : {}),
            ...(isOvertaken(this, openSeq) ? {} : createdModelPatchOf(model, modal)),
            ...(ownsFlag ? { [names.modelLoading]: false } : {}),
            ...staleAtOfSlices(),
            ...(model !== undefined && typeof path === "string" && path ? { [path]: model } : {}),
            ...(model !== undefined ? createdListPatchOf(sliceName, model, this.get()) : {}),
          });
          if (model === undefined) return;
          applyLiveCreate.call(this, sliceName, model);
          if (typed) onFormSaved?.(model, typed);
        },
      });
      await onSuccess?.(model);
    },
    [names.updateModelInForm]: async function (
      this: SetGet,
      { path, modal, sliceName = names.model, refuseOverwrite, onError, onSuccess, onFormSaved }: FormSaveOption = {},
    ) {
      const currentState = this.get();
      const model = modelStateAt(currentState, names, "model");
      const modelForm = modelStateAt(currentState, names, "modelForm");
      const defaultModel = defaultModelOf(currentState, sliceName);
      const modelInput = inputToSend(modelForm);
      if (!modelInput || isUploadingIn(currentState)) return;
      const openSeq = openSeqOf(this);
      const draft = modelStateAt(currentState, names, "modelDraft");
      const opened = openedForm(this);
      const named = opened?.changedIn(modelForm) ?? [];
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
          const typed = typedSince(this, openSeq, modelForm, opened);
          const isLast = !isOvertaken(this, openSeq);
          this.set({
            ...openModelPatchOf(latest, updatedModel, ownsFlag, { [names.modelViewAt]: new Date() }),
            ...(typed
              ? { [names.modelForm]: newFormOf(modelRef, defaultModel), [names.modelDraft]: clearDraft(this, draft) }
              : {}),
            ...(isLast ? { [names.modelModal]: updatedModel === undefined ? null : (modal ?? null) } : {}),
            ...staleAtOfSlices(),
            ...(updatedModel !== undefined && typeof path === "string" && path ? { [path]: updatedModel } : {}),
            ...(updatedModel !== undefined ? answeredListPatchOf(latest, updatedModel) : {}),
          });
          if (updatedModel === undefined) return;
          if (typed && isLast) onFormSaved?.(updatedModel, typed);
          //? A form that is brought again holds what was typed.
          if (typed && openSeqOf(this).form !== openSeq.form) return;
          //? Of a form that was left, what was typed last may still wait to be written.
          if (!typed) (this as SetGet & Partial<DraftFlushing>)[flushDraftsKey]?.();
          keepTypedDuringSave(refName, {
            draft,
            opened,
            sent: modelForm,
            named,
            typed,
            answered: updatedModel,
            updatedAt: updatedAtOf(updatedModel),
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
    [names.submitModel]: async function (this: SetGet, option?: FormSaveOption) {
      const submitting = (patch: (submit: { times: number }) => object) => {
        const modelSubmit = modelStateAt(this.get(), names, "modelSubmit");
        this.set({ [names.modelSubmit]: { ...modelSubmit, ...patch(modelSubmit) } });
      };
      const modelForm = modelStateAt(this.get(), names, "modelForm");
      const save = (this as unknown as DynamicRecord)[
        modelForm.id ? names.updateModelInForm : names.createModelInForm
      ] as (option?: FormSaveOption) => Promise<void>;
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
  const { names, inputToSend, staleAtOfSlices, servedFetch } = ctx;
  const { openSeqOf, isOvertaken, withFlag, createdModelPatchOf, openModelPatchOf } = ctx;
  const { createdListPatchOf, applyLiveCreate } = ctx;
  const { answeredListPatchOf, removedListPatchOf, tellRemoved } = ctx;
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
            ...(isOvertaken(this, openSeq) ? {} : createdModelPatchOf(model, modal)),
            ...(ownsFlag ? { [names.modelLoading]: false } : {}),
            ...staleAtOfSlices(),
            ...(model !== undefined && typeof path === "string" && path ? { [path]: model } : {}),
            ...(model !== undefined ? createdListPatchOf(sliceName, model, this.get()) : {}),
          });
          if (model !== undefined) applyLiveCreate.call(this, sliceName, model);
        },
      });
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
            ...(isOvertaken(this, openSeq)
              ? {}
              : { [names.modelModal]: updatedModel === undefined ? null : (modal ?? null) }),
            ...staleAtOfSlices(),
            ...(updatedModel !== undefined && typeof path === "string" && path ? { [path]: updatedModel } : {}),
            ...(updatedModel !== undefined ? answeredListPatchOf(latest, updatedModel) : {}),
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
          if (model === undefined) {
            this.set(staleAtOfSlices());
            return;
          }
          if (!model.removedAt) {
            const listPatch = answeredListPatchOf(currentState, model);
            this.set({
              ...listPatch,
              ...(modal !== undefined && Object.keys(listPatch).length ? { [names.modelModal]: modal } : {}),
              ...staleAtOfSlices(),
            });
            return;
          }
          const { patch, holding } = removedListPatchOf(currentState, id);
          this.set({
            ...patch,
            ...(modal !== undefined && holding.length ? { [names.modelModal]: modal } : {}),
            ...staleAtOfSlices(),
          });
          tellRemoved.call(this, holding, id);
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
            ...(updatedModel !== undefined ? answeredListPatchOf(latest, updatedModel) : {}),
          });
        },
      });
    },
  };
};
