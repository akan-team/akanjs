import { type ChangedFields, Err, isRecord, Logger } from "akanjs/common";
import { ConstantRegistry, immerify } from "akanjs/constant";
import { namesOfChanged } from "../common/changedFields";
import { actionErrorKey } from "./actionErrorKey";
import { type DraftFlushing, flushDraftsKey } from "./draftFlush";
import { type DraftRecord, DraftStore } from "./draftStore";
import { OpenedForm, type OpenedFormsHolder, openedFormsKey } from "./openedForm";
import type { DraftState } from "./state";
import type { SetGet } from "./types";

interface DraftSave {
  restore: boolean;
}

//? A draft kept by a release before 4.0.1 names no field, so it still stands for the whole form.
const draftedOf = <Form extends object>(form: Form, { changed }: { changed?: string[] }): Partial<Form> =>
  changed
    ? (Object.fromEntries(Object.entries(form).filter(([field]) => changed.includes(field))) as Partial<Form>)
    : form;

const isShownBy = (refName: string, form: object, record: DraftRecord) => {
  const shown = DraftStore.encodeForm(refName, form);
  return DraftStore.contentHash({ ...shown, ...draftedOf(record.form, record) }) === DraftStore.contentHash(shown);
};

/** Whether a form holds what it opened with, or what the draft restored into it once did. */
export const isUntyped = (refName: string, draft: DraftState, form: object, opened?: OpenedForm) =>
  DraftStore.formHash(refName, form) === draft.baseHash ||
  DraftStore.formHash(refName, draftedOf(form, { changed: opened?.keptIn(form, draft) })) === draft.draftedHash;

export const draftRecordOf = (refName: string, draft: DraftState, form: object, opened?: OpenedForm): DraftRecord => {
  const kept = opened?.keptIn(form, draft);
  const changed = opened && (form as { id?: string }).id ? opened.changedIn(form) : kept;
  return {
    v: 1,
    savedAt: new Date().toISOString(),
    baseUpdatedAt: draft.baseUpdatedAt,
    baseHash:
      draft.draftedHash ??
      (opened && kept ? DraftStore.formHash(refName, draftedOf(opened.form, { changed: kept })) : draft.baseHash),
    form: DraftStore.encodeForm(refName, form),
    ...(changed ? { changed } : {}),
  };
};

export const makeFormDrafts = (refName: string, names: { modelDraft: string; modelForm: string }) => {
  const modelRef = ConstantRegistry.getDatabase(refName).full;
  const draftSaves = new WeakMap<SetGet, Map<string, Set<DraftSave>>>();
  // Deliberately not store state: a secret field in the opened form must not reach a subscribed component.
  const openedFormsOf = (ctx: SetGet) => (ctx as SetGet & Partial<OpenedFormsHolder>)[openedFormsKey];
  const openedForm = (ctx: SetGet) => openedFormsOf(ctx)?.get(names.modelForm);
  /** Called as a form opens, before the `set` that shows it. */
  function armDraft(
    this: SetGet,
    draftScope: string | undefined,
    form: object,
    baseUpdatedAt: string | null,
    seedDates?: object,
  ) {
    //? What is still to be written was typed into the form opened before, and only that one tells what was typed.
    if (draftScope) (this as SetGet & Partial<DraftFlushing>)[flushDraftsKey]?.();
    openedFormsOf(this)?.set(names.modelForm, new OpenedForm(form, modelRef, seedDates));
    if (!draftScope) return null;
    // Catches a sign-out and sign-in that happened without a reload.
    void DraftStore.reconcileIdentity();
    return {
      key: DraftStore.keyOf(refName, draftScope),
      baseHash: DraftStore.formHash(refName, form),
      baseUpdatedAt,
      pending: null,
      appliedAt: null,
    };
  }
  async function applyDraft(this: SetGet, { auto }: { auto: boolean }) {
    const draft = (this.get() as { [key: string]: any })[names.modelDraft] as DraftState | null;
    // While a form under this key saves, the record holds the form being saved.
    if (!draft || draftSaves.get(this)?.has(draft.key)) return;
    const record = await DraftStore.read(draft.key);
    if (!record) return;
    // The editor moved on while the read was in flight.
    const current = (this.get() as { [key: string]: any })[names.modelDraft] as DraftState | null;
    if (current?.key !== draft.key) return;
    // Same content is not offered back: an autosaving form moves `updatedAt`, so its draft always reads as stale.
    const shownForm = (this.get() as { [key: string]: any })[names.modelForm] as object;
    if (isShownBy(refName, shownForm, record)) {
      await DraftStore.remove(draft.key);
      return;
    }
    // Earlier releases could save another record's form under this key, which must never fill this one's.
    const draftedId = record.form.id;
    if (typeof draftedId === "string" && draftedId && draftedId !== (shownForm as { id?: unknown }).id) {
      await DraftStore.remove(draft.key);
      return;
    }
    let form: object;
    try {
      form = DraftStore.decodeForm(refName, record.form);
    } catch {
      // The model changed shape under the draft; keeping it would fail again on every open.
      await DraftStore.remove(draft.key);
      return;
    }
    const savedAt = new Date(record.savedAt);
    const pending = { savedAt, form, ...(record.changed ? { changed: record.changed } : {}) };
    const offered = {
      ...draft,
      pending,
      ...(record.changed && draftedId ? {} : { draftedHash: record.baseHash, drafted: record.changed }),
    };
    if (auto || record.baseUpdatedAt === draft.baseUpdatedAt) restoreDraft(this, offered);
    else this.set({ [names.modelDraft]: offered });
  }
  const restoreDraft = (ctx: SetGet, draft: DraftState) => {
    if (!draft.pending) return;
    const { savedAt, form } = draft.pending;
    const shownForm = (ctx.get() as { [key: string]: any })[names.modelForm] as object;
    ctx.set({
      [names.modelForm]: draft.pending.changed
        ? immerify(modelRef, { ...shownForm, ...draftedOf(form, draft.pending) })
        : form,
      [names.modelDraft]: { ...draft, pending: null, appliedAt: savedAt },
    });
  };
  // A discard or reset during a save wins over that save's restore when it fails.
  const forgetDraft = (ctx: SetGet, key: string) => {
    for (const save of draftSaves.get(ctx)?.get(key) ?? []) save.restore = false;
    void DraftStore.remove(key);
  };
  const clearDraft = (ctx: SetGet, draft: DraftState | null) => {
    openedFormsOf(ctx)?.delete(names.modelForm);
    if (draft) forgetDraft(ctx, draft.key);
    return null;
  };
  const holdsSavedForm = (record: DraftRecord, form: object) =>
    DraftStore.contentHash(record.form) === DraftStore.contentHash(DraftStore.encodeForm(refName, form));
  const restoreSavedDraft = async (draft: DraftState, form: object, opened: OpenedForm | undefined) => {
    // A record still there is the saved form's or one a form opened meanwhile wrote; an unchanged form never had one.
    if ((await DraftStore.read(draft.key)) || isUntyped(refName, draft, form, opened)) return;
    await DraftStore.write(draft.key, draftRecordOf(refName, draft, form, opened));
  };
  // The record stays in storage until the request succeeds, so a reload mid-save that never reached the server keeps it.
  const savingDraft = async <T>(ctx: SetGet, draft: DraftState | null, form: object, save: () => Promise<T>) => {
    if (!draft) return await save();
    // A debounce left pending past submit fires on whatever form is open by then, and drops the record if it is blank.
    (ctx as SetGet & Partial<DraftFlushing>)[flushDraftsKey]?.();
    const saves = draftSaves.get(ctx) ?? new Map<string, Set<DraftSave>>();
    draftSaves.set(ctx, saves);
    const keySaves = saves.get(draft.key) ?? new Set<DraftSave>();
    saves.set(draft.key, keySaves);
    const thisSave: DraftSave = { restore: true };
    keySaves.add(thisSave);
    const opened = openedForm(ctx);
    const own = DraftStore.read(draft.key);
    try {
      const answer = await save();
      // A form opened under the key during the save may have written its own record since.
      const record = await DraftStore.read(draft.key);
      const isOwn =
        !!record && JSON.stringify(record) === JSON.stringify(await own) && isShownBy(refName, form, record);
      if (record && (isOwn || holdsSavedForm(record, form))) await DraftStore.remove(draft.key);
      return answer;
    } catch (error) {
      if (thisSave.restore)
        await restoreSavedDraft(draft, form, opened).catch((restoreError: unknown) => {
          Logger.warn(`Failed to restore the ${refName} form draft: ${String(restoreError)}`);
        });
      throw error;
    } finally {
      keySaves.delete(thisSave);
      if (!keySaves.size) saves.delete(draft.key);
    }
  };
  // A form nobody opened through the store, or that the app set to another record since, is saved whole.
  const namingChanges = async <T>(
    ctx: SetGet,
    form: { id: string },
    option: { refuseOverwrite?: boolean },
    save: (named: [policy?: { changed: ChangedFields }]) => Promise<T>,
  ) => {
    const opened = openedForm(ctx);
    if (!opened || (opened.form as { id?: string }).id !== form.id) return await save([]);
    const changed = opened.namedIn(form, option);
    try {
      return await save([{ changed }]);
    } catch (error) {
      const isOverwrite = actionErrorKey(error) === "base.error.changedMeanwhile";
      opened.failed(namesOfChanged(changed), { isOverwrite });
      if (!isOverwrite || Array.isArray(changed)) throw error;
      const data = isRecord(error) && isRecord(error.data) ? error.data : undefined;
      throw new Err.Conflict("base.error.changedWhileEditing", data);
    }
  };
  return { openedForm, namingChanges, armDraft, applyDraft, restoreDraft, forgetDraft, clearDraft, savingDraft };
};
