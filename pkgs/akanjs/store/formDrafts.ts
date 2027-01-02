import { type ChangedFields, Err, isRecord, Logger } from "akanjs/common";
import { type ConstantCls, ConstantRegistry, immerify } from "akanjs/constant";
import { namesOfChanged } from "../common/changedFields";
import { actionErrorKey } from "./actionErrorKey";
import { resumeSave } from "./createOnce";
import { type DraftFlushing, flushDraftsKey } from "./draftFlush";
import { type DraftRecord, draftRecordAt, DraftStore } from "./draftStore";
import { emptiedAsNone } from "./emptiedAsNone";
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

/** Whether a form holds what it opened with, or what the draft restored into it once did. */
export const isUntyped = (refName: string, draft: DraftState, form: object, opened?: OpenedForm) => {
  const settled = opened?.settled(form) ?? form;
  return (
    DraftStore.formHash(refName, settled) === draft.baseHash ||
    DraftStore.formHash(refName, draftedOf(settled, { changed: opened?.keptIn(form, draft) })) === draft.draftedHash
  );
};

export const draftRecordOf = (refName: string, draft: DraftState, form: object, opened?: OpenedForm): DraftRecord => {
  const kept = opened?.keptIn(form, draft);
  const changed = opened && (form as { id?: string }).id ? opened.changedIn(form) : kept;
  const record: DraftRecord = {
    v: 1,
    savedAt: new Date().toISOString(),
    baseUpdatedAt: draft.baseUpdatedAt,
    baseHash:
      draft.draftedHash ??
      (opened && kept ? DraftStore.formHash(refName, draftedOf(opened.form, { changed: kept })) : draft.baseHash),
    form: DraftStore.encodeForm(refName, form),
    ...(changed ? { changed } : {}),
  };
  return draft.pending ? besideOffered(refName, record, draft.pending) : record;
};

const holdsForm = (refName: string, record: DraftRecord, form: object) =>
  DraftStore.contentHash(record.form) === DraftStore.contentHash(DraftStore.encodeForm(refName, form));

const contentOf = (modelRef: unknown, encoded: Record<string, unknown>) =>
  DraftStore.contentHash(emptiedAsNone(modelRef, encoded) as Record<string, unknown>);

const offerOf = (
  { savedAt, baseUpdatedAt, changed, saveKey }: DraftRecord,
  form: object,
): NonNullable<DraftState["pending"]> => ({
  savedAt: new Date(savedAt),
  form,
  baseUpdatedAt,
  ...(changed ? { changed } : {}),
  ...(saveKey ? { saveKey } : {}),
});

const restoredOf = (
  { refName, modelRef }: { refName: string; modelRef: ConstantCls },
  shownForm: object,
  { form, changed }: NonNullable<DraftState["pending"]>,
): object => {
  if (!changed) return form;
  // A secret is named among the changed fields but never kept, so one typed since stays.
  const held = DraftStore.encodeForm(refName, form);
  const drafted = draftedOf(form, { changed: changed.filter((field) => field in held) });
  return immerify(modelRef, { ...shownForm, ...drafted });
};

/** What is typed beside a draft still on offer is kept with it: whoever leaves before they chose loses neither. */
const besideOffered = (
  refName: string,
  { form, changed: typed = [], ...record }: DraftRecord,
  { form: offered, changed, baseUpdatedAt = null }: NonNullable<DraftState["pending"]>,
): DraftRecord => ({
  ...record,
  baseUpdatedAt,
  form: {
    ...form,
    ...draftedOf(DraftStore.encodeForm(refName, offered), { changed }),
    ...draftedOf(form, { changed: typed }),
  },
  ...(changed ? { changed: [...new Set([...changed, ...typed])] } : {}),
});

/** Writes what somebody typed; a form that holds what it opened with leaves nothing. */
const keepTyped = async (refName: string, draft: DraftState, form: object, opened?: OpenedForm) => {
  if (opened?.isOfAnother || isUntyped(refName, draft, form, opened)) return;
  await DraftStore.write(draft.key, draftRecordOf(refName, draft, form, opened));
};

const recordHolding = (refName: string, draft: DraftState | null, form: object) => {
  const record = draft && draftRecordAt(draft.key);
  return record && holdsForm(refName, record, form) ? record : null;
};

/** The key that a save of this very form has in the draft, where another tab began it. */
export const begunSaveKey = (refName: string, draft: DraftState | null, form: object) =>
  recordHolding(refName, draft, form)?.saveKey;

/**
 * Puts the key of a save that begins into the draft of the form it sends, for the page that opens it next: at once, as
 * an app may discard the draft in the very step that saves.
 */
export const nameSave = (refName: string, draft: DraftState | null, form: object, saveKey: string) => {
  const record = recordHolding(refName, draft, form);
  if (draft && record) void DraftStore.write(draft.key, { ...record, saveKey });
};

// A form nobody opened through the store, or that the app set to another record since, is saved whole.
const namingChangesOf =
  (openedForm: (ctx: SetGet) => OpenedForm | undefined) =>
  async <T>(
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
    openedFormsOf(this)?.set(names.modelForm, new OpenedForm(form, modelRef, Object.keys(seedDates ?? {})));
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
    const shown = DraftStore.encodeForm(refName, shownForm);
    if (contentOf(modelRef, { ...shown, ...draftedOf(record.form, record) }) === contentOf(modelRef, shown)) {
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
    const offered = {
      ...draft,
      pending: offerOf(record, form),
      ...(record.changed && draftedId ? {} : { draftedHash: record.baseHash, drafted: record.changed }),
    };
    if (auto || record.baseUpdatedAt === draft.baseUpdatedAt) restoreDraft(this, offered);
    else this.set({ [names.modelDraft]: offered });
  }
  const restoreDraft = (ctx: SetGet, draft: DraftState) => {
    if (!draft.pending) return;
    const { savedAt, saveKey } = draft.pending;
    const formNow = () => (ctx.get() as { [key: string]: any })[names.modelForm] as object;
    ctx.set({
      [names.modelForm]: restoredOf({ refName, modelRef }, formNow(), draft.pending),
      [names.modelDraft]: { ...draft, pending: null, appliedAt: savedAt },
    });
    if (saveKey) resumeSave(formNow(), saveKey);
  };
  // Restoring and discarding move the slot, which schedules no write, and the form may hold more than the draft did.
  const keepShown = (ctx: SetGet) => {
    const state = ctx.get() as { [key: string]: unknown };
    const draft = state[names.modelDraft] as DraftState | null;
    if (draft) void keepTyped(refName, draft, state[names.modelForm] as object, openedForm(ctx));
  };
  // A discard or reset during a save wins over that save's restore when it fails.
  const forgetDraft = (ctx: SetGet, draft: DraftState) => {
    for (const save of draftSaves.get(ctx)?.get(draft.key) ?? []) save.restore = false;
    void DraftStore.removeOwn(draft);
  };
  const clearDraft = (ctx: SetGet, draft: DraftState | null) => {
    openedFormsOf(ctx)?.delete(names.modelForm);
    if (draft) forgetDraft(ctx, draft);
    return null;
  };
  const restoreSavedDraft = async (ctx: SetGet, draft: DraftState, saved: object, opened: OpenedForm | undefined) => {
    // A record still there is the saved form's or one a form opened meanwhile wrote; an unchanged form never had one.
    if (await DraftStore.read(draft.key)) return;
    // Still open, it may have been typed back since to what it opened with.
    const isOpen = !!opened && openedForm(ctx) === opened;
    const form = isOpen ? ((ctx.get() as { [key: string]: unknown })[names.modelForm] as object) : saved;
    await keepTyped(refName, draft, form, opened);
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
    // Beside a draft on offer the record holds more than the form does, so only its time tells that it is the same.
    const keptAt = draft.pending ? DraftStore.ownSavedAt(draft) : draft.appliedAt?.getTime();
    try {
      const answer = await save();
      // A form opened under the key during the save may have written its own record since.
      const record = await DraftStore.read(draft.key);
      const isKept = !!record && new Date(record.savedAt).getTime() === keptAt;
      if (record && (isKept || holdsForm(refName, record, form))) await DraftStore.remove(draft.key);
      return answer;
    } catch (error) {
      if (thisSave.restore)
        await restoreSavedDraft(ctx, draft, form, opened).catch((restoreError: unknown) => {
          Logger.warn(`Failed to restore the ${refName} form draft: ${String(restoreError)}`);
        });
      throw error;
    } finally {
      keySaves.delete(thisSave);
      if (!keySaves.size) saves.delete(draft.key);
    }
  };
  return {
    openedForm,
    namingChanges: namingChangesOf(openedForm),
    armDraft,
    applyDraft,
    restoreDraft,
    keepShown,
    forgetDraft,
    clearDraft,
    savingDraft,
  };
};
