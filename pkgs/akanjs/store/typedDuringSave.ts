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
  /** The fields that the save named. */
  named: string[];
  /** What the form held beside that as the answer came, `null` where another one was open by then. */
  typed: object | null;
  /** The record as the answer has it. */
  answered: object;
  updatedAt: string | null;
}

/** Keeps what was typed into the form of a record since its save began, as a draft of the record that was saved. */
export const keepTypedDuringSave = (refName: string, savedForm: SavedForm) => {
  const { draft, opened, sent, named, typed, answered, updatedAt } = savedForm;
  if (!draft || !opened?.draft || opened.isOfAnother) return;
  const { key } = opened.draft;
  const kept = draftRecordAt(key);
  const modelRef = ConstantRegistry.getDatabase(refName).full;
  const saved = new OpenedForm(DraftStore.encodeForm(refName, sent), modelRef);
  //? Typed over what somebody else has saved meanwhile, it is to be offered as they open it and not restored unasked.
  const baseOf = (changed: string[]) => {
    const moved = new OpenedForm(sent, modelRef).changedIn(plainFieldsOf(answered));
    return changed.some((field) => moved.includes(field) && !named.includes(field)) ? draft.baseUpdatedAt : updatedAt;
  };
  if (typed) {
    const form = DraftStore.encodeForm(refName, { ...plainFieldsOf(sent), ...typed });
    const changed = saved.changedIn(form);
    if (!changed.length) return;
    const baseUpdatedAt = baseOf(changed);
    const record: DraftRecord = { v: 1, savedAt: new Date().toISOString(), baseUpdatedAt, form, changed };
    //? The save took this tab's own draft along, so one that is still there is another tab's.
    if (kept) keepAside(key, record);
    else void DraftStore.write(key, record);
    return;
  }
  const isOwn = DraftStore.ownSavedAt({ ...draft, key }) !== null;
  if (!kept?.changed || !isOwn || (kept.baseUpdatedAt ?? "") > (updatedAt ?? "")) return;
  const drafted = new Set(kept.changed);
  const changed = saved.changedIn(kept.form).filter((field) => drafted.has(field));
  //? With an older draft in it that nobody chose yet, it is to be offered again and not restored unasked.
  const baseUpdatedAt = draft.pending ? kept.baseUpdatedAt : baseOf(changed);
  void (changed.length ? DraftStore.write(key, { ...kept, baseUpdatedAt, changed }) : DraftStore.remove(key));
};
