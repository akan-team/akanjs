import { ConstantRegistry } from "akanjs/constant";
import { draftKeysUnder, type DraftRecord, draftRecordAt, DraftStore } from "./draftStore";
import { OpenedForm } from "./openedForm";
import type { DraftState } from "./state";

type Pending = NonNullable<DraftState["pending"]>;

/** Where a draft waits while other words for the same form are kept under its key. */
const asideKeyOf = (key: string, { form }: DraftRecord) => `${key}~${DraftStore.contentHash(form)}`;

/** The drafts that wait beside a key, the newest first. */
export const asideOf = (key: string): DraftRecord[] =>
  draftKeysUnder(`${key}~`)
    .flatMap((aside) => draftRecordAt(aside) ?? [])
    .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime());

export const keepAside = (key: string, record: DraftRecord) => void DraftStore.write(asideKeyOf(key, record), record);

export const setAside = (key: string, record: DraftRecord) => {
  //? Taken away first, as a full storage may have no room for it twice.
  void DraftStore.remove(key);
  keepAside(key, record);
};

export const offerOf = ({ savedAt, baseUpdatedAt, changed, saveKey }: DraftRecord, form: object): Pending => ({
  savedAt: new Date(savedAt),
  form,
  baseUpdatedAt,
  ...(changed ? { changed } : {}),
  ...(saveKey ? { saveKey } : {}),
});

/** What a kept draft of this person has beside the form on screen: the fields typed then that are not there now. */
export const olderOffer = (refName: string, record: DraftRecord, form: object, opened: OpenedForm): Pending | null => {
  if ((record.form.id || null) !== ((form as { id?: string }).id || null)) return null;
  const modelRef = ConstantRegistry.getDatabase(refName).full;
  try {
    const older = DraftStore.decodeForm(refName, record.form);
    const typed = (record.form.id ? record.changed : undefined) ?? opened.anew().changedIn(older);
    const missing = new OpenedForm(form, modelRef).changedIn(older);
    const changed = typed.filter((field) => field in record.form && missing.includes(field));
    return changed.length ? offerOf({ ...record, changed }, older) : null;
  } catch {
    // The model changed shape under it.
    return null;
  }
};

/** Called before anything is written or cleared under the key of a form: an older draft on offer there stays as it is. */
export const keepOlder = (opened: OpenedForm | undefined) => {
  const { key = "", older } = opened?.draft ?? {};
  if (older && JSON.stringify(draftRecordAt(key)) === JSON.stringify(older)) setAside(key, older);
};

/** They restored or discarded it. */
export const dropOlder = (opened: OpenedForm | undefined) => {
  if (!opened?.draft?.older) return;
  keepOlder(opened);
  void DraftStore.remove(asideKeyOf(opened.draft.key, opened.draft.older));
  opened.draft.older = undefined;
};

/** The newest draft that waits beside this form with anything that the form does not hold. */
export const nextOlder = (refName: string, form: object, opened: OpenedForm | undefined): Pending | null => {
  if (!opened?.draft) return null;
  for (const record of asideOf(opened.draft.key)) {
    const offer = olderOffer(refName, record, form, opened);
    if (offer) {
      opened.draft.older = record;
      return offer;
    }
    void DraftStore.remove(asideKeyOf(opened.draft.key, record));
  }
  return null;
};
