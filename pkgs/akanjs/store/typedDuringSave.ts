import { plainFieldsOf } from "akanjs/common";
import { ConstantRegistry } from "akanjs/constant";
import { type DraftRecord, draftRecordAt, DraftStore } from "./draftStore";
import { keepAside } from "./olderDraft";
import { OpenedForm } from "./openedForm";
import type { DraftState } from "./state";

interface SavedForm {
  draft: DraftState | null;
  opened: OpenedForm | undefined;
  sent: object;
  /** What the form held beside that as the answer came, `null` where another one was open by then. */
  typed: object | null;
  /** That of the record as the answer has it. */
  updatedAt: string | null;
}

/** Keeps what was typed into the form of a record since its save began, as a draft of the record that was saved. */
export const keepTypedDuringSave = (refName: string, { draft, opened, sent, typed, updatedAt }: SavedForm) => {
  if (!draft || !opened?.draft || opened.isOfAnother) return;
  const { key } = opened.draft;
  const kept = draftRecordAt(key);
  const saved = new OpenedForm(DraftStore.encodeForm(refName, sent), ConstantRegistry.getDatabase(refName).full);
  if (typed) {
    const form = DraftStore.encodeForm(refName, { ...plainFieldsOf(sent), ...typed });
    const changed = saved.changedIn(form);
    if (!changed.length) return;
    const record: DraftRecord = { v: 1, savedAt: new Date().toISOString(), baseUpdatedAt: updatedAt, form, changed };
    //? The save took this tab's own draft along, so one that is still there is another tab's.
    if (kept) keepAside(key, record);
    else void DraftStore.write(key, record);
    return;
  }
  const isOwn = DraftStore.ownSavedAt({ ...draft, key }) !== null;
  if (!kept?.changed || !isOwn || (kept.baseUpdatedAt ?? "") > (updatedAt ?? "")) return;
  const named = new Set(kept.changed);
  const changed = saved.changedIn(kept.form).filter((field) => named.has(field));
  //? With an older draft in it that nobody chose yet, it is to be offered again and not restored unasked.
  const baseUpdatedAt = draft.pending ? kept.baseUpdatedAt : updatedAt;
  void (changed.length ? DraftStore.write(key, { ...kept, baseUpdatedAt, changed }) : DraftStore.remove(key));
};
