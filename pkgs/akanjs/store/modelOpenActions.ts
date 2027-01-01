import { deepObjectify } from "akanjs/common";
import { type BaseObject, immerify } from "akanjs/constant";
import type { EditOption, NewOption } from "./actionOption";
import type { ModelActionContext, ReportingFetchPolicy } from "./modelActionContext";
import { newFormOf, noteLike } from "./newFormOf";
import { dropOlder } from "./olderDraft";
import type { DraftState } from "./state";
import type { SetGet } from "./types";

type Input = BaseObject;
type Full = BaseObject;

export const modelOpenActionsOf = (ctx: ModelActionContext) => {
  const { modelRef, names, defaultKeyOf, updatedAtOf, servedFetch } = ctx;
  const { markOpened, isOvertaken, withFlag, closedUnlessShown, armDraft, applyDraft } = ctx;
  return {
    [names.newModel]: function (
      this: SetGet,
      partial: Partial<Full> = {},
      { modal, setDefault, sliceName = names.model, draftScope, seedDates }: NewOption = {},
    ) {
      markOpened(this, { form: true });
      const defaultModelKey = defaultKeyOf(sliceName);
      const currentState = this.get() as { [key: string]: any };
      const defaultModel = currentState[defaultModelKey] as Full;
      const undated = newFormOf(modelRef, defaultModel, partial);
      const modelForm = { ...undated, ...seedDates };
      this.set({
        [names.modelForm]: modelForm,
        [defaultModelKey]: setDefault ? noteLike(defaultModel, immerify(modelRef, undated), partial) : defaultModel,
        [names.model]: null,
        [names.modelModal]: modal ?? "edit",
        [names.modelFormLoading]: false,
        [names.modelDraft]: armDraft.call(this, draftScope, modelForm, null, seedDates),
      });
      // A new form has nothing to conflict with, so its draft is applied without asking.
      if (draftScope) void applyDraft.call(this, { auto: true });
    },
    [names.editModel]: async function (
      this: SetGet,
      modelOrId: Full | string,
      { modal, onError, draftScope }: EditOption & ReportingFetchPolicy = {},
    ) {
      const id = typeof modelOrId === "string" ? modelOrId : modelOrId.id;
      const openSeq = markOpened(this, { form: true });
      await withFlag(this, {
        flag: { key: names.modelFormLoading, value: id },
        opening: { [names.modelModal]: modal ?? "edit" },
        failed: () => closedUnlessShown(this, openSeq, names.modelForm, id),
        onError,
        request: () => servedFetch<Full>(names.model)(id),
        land: (model, ownsFlag) => {
          const released = ownsFlag ? { [names.modelFormLoading]: false } : {};
          if (model === undefined || isOvertaken(this, openSeq)) {
            this.set({ ...released, ...closedUnlessShown(this, openSeq, names.modelForm, id) });
            return;
          }
          const modelForm = immerify(modelRef, deepObjectify<Input>(model as unknown as Input) as object) as Input;
          this.set({
            ...released,
            [names.model]: model,
            [names.modelViewAt]: new Date(),
            [names.modelForm]: modelForm,
            [names.modelDraft]: armDraft.call(this, draftScope, modelForm, updatedAtOf(model)),
          });
          // A record that moved keeps the draft pending: overwriting a server value the user sees is not recoverable.
          if (draftScope) void applyDraft.call(this, { auto: false });
        },
      });
    },
    [names.viewModel]: async function (
      this: SetGet,
      modelOrId: Full | string,
      { modal, onError }: { modal?: string | null } & ReportingFetchPolicy = {},
    ) {
      const id = typeof modelOrId === "string" ? modelOrId : modelOrId.id;
      const openSeq = markOpened(this, { form: false });
      await withFlag(this, {
        flag: { key: names.modelLoading, value: id },
        opening: { [names.modelModal]: modal ?? "view" },
        failed: () => closedUnlessShown(this, openSeq, names.model, id),
        onError,
        request: () => servedFetch<Full>(names.model)(id),
        land: (model, ownsFlag) => {
          this.set({
            ...(model === undefined || isOvertaken(this, openSeq)
              ? closedUnlessShown(this, openSeq, names.model, id)
              : { [names.model]: model, [names.modelViewAt]: new Date() }),
            ...(ownsFlag ? { [names.modelLoading]: false } : {}),
          });
        },
      });
    },
  };
};

export const modelStateActionsOf = (ctx: ModelActionContext) => {
  const { cnst, modelRef, names, staleAtOfSlices, updatedAtOf, updatedListPatchOf } = ctx;
  const { openedForm, armDraft, applyDraft, restoreDraft, keepShown, forgetDraft, clearDraft } = ctx;
  return {
    [names.setModel]: function (this: SetGet, ...fullOrLightModels: Full[]) {
      const currentState = this.get() as { [key: string]: any };
      if (fullOrLightModels.length === 0) return;
      const firstModel = fullOrLightModels[0];
      const model = currentState[names.model] as Full | null;
      const isFull = firstModel instanceof modelRef;
      const crystalizedModel = isFull
        ? (new cnst.full().set(firstModel) as unknown as Full)
        : model?.id === firstModel.id
          ? (new cnst.full().set(model).set(firstModel) as unknown as Full)
          : null;
      this.set({
        ...(crystalizedModel ? { [names.model]: crystalizedModel } : {}),
        ...updatedListPatchOf(currentState, ...fullOrLightModels),
        ...staleAtOfSlices(),
      });
    },
    [names.resetModel]: function (this: SetGet, model?: Full) {
      const currentState = this.get() as { [key: string]: any };
      const defaultModel = currentState[names.defaultModel] as Full;
      this.set({
        [names.model]: model ?? null,
        [names.modelViewAt]: new Date(0),
        [names.modelForm]: newFormOf(modelRef, defaultModel),
        [names.modelModal]: null,
        [names.modelDraft]: clearDraft(this, currentState[names.modelDraft] as DraftState | null),
      });
      return model ?? null;
    },
    [names.invalidateModel]: function (this: SetGet) {
      this.set(staleAtOfSlices());
    },
    // For a form seeded from an RSC payload: arms saving and offers the draft, as `edit<Model>` does after its fetch.
    [names.loadModelFormDraft]: async function (this: SetGet, draftScope?: string) {
      const currentState = this.get() as { [key: string]: any };
      const model = currentState[names.model] as Full | null;
      const modelForm = currentState[names.modelForm] as object;
      this.set({
        [names.modelDraft]: armDraft.call(this, draftScope, modelForm, model ? updatedAtOf(model) : null),
      });
      if (draftScope) await applyDraft.call(this, { auto: false });
    },
    [names.restoreModelFormDraft]: function (this: SetGet) {
      const draft = (this.get() as { [key: string]: any })[names.modelDraft] as DraftState | null;
      if (!draft) return;
      restoreDraft(this, draft);
      dropOlder(openedForm(this));
      keepShown(this);
    },
    [names.discardModelFormDraft]: function (this: SetGet) {
      const draft = (this.get() as { [key: string]: any })[names.modelDraft] as DraftState | null;
      if (!draft) return;
      const opened = openedForm(this);
      if (draft.pending && opened?.draft?.older) {
        dropOlder(opened);
        this.set({ [names.modelDraft]: { ...draft, pending: null } });
        return;
      }
      forgetDraft(this, draft);
      // Saving stays armed; dropping an applied draft puts back the form as the editor opened it.
      this.set({
        ...(draft.appliedAt && opened ? { [names.modelForm]: opened.form } : {}),
        [names.modelDraft]: { ...draft, pending: null, appliedAt: null, draftedHash: undefined },
      });
      if (draft.pending) keepShown(this);
    },
  };
};
