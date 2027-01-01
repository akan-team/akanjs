import { type DynamicRecord, lowerlize, modelNames } from "akanjs/common";
import { ConstantRegistry, immerify } from "akanjs/constant";
import type { ServerEdit, SliceMeta } from "akanjs/fetch";
import { st, StoreRegistry } from "akanjs/store";

import { noteGiven } from "../../store/newFormOf";
import { broughtIn, seedOpen } from "../../store/openSeq";
import { seedDatesOf } from "../../store/seedDates";
import { modelStateNow, namedStore } from "../namedStore";
import { type DraftProp, editDraftScope, newDraftScope } from "./draftScope";
import { NewFormOrigin } from "./newFormOrigin";

export interface PageForm<Full> {
  slice: SliceMeta;
  modelEdit: ServerEdit<string, Full> | Full;
  modal?: string;
  draft?: DraftProp;
  path: string;
  /** Names the editor in the record of opens. */
  editor: object;
}

interface RecordRead<Full> {
  model: Full;
  viewAt: Date;
  /** Shown at once, and read again behind it. */
  isStale: boolean;
}

/** Opens the form a page brings: that of `record`, or a new one with the values the page gives it. */
export const openPageForm = <Full extends { id: string }>(
  { slice, modelEdit, modal, draft, path, editor }: PageForm<Full>,
  record: RecordRead<Full> | null,
) => {
  const { refName, sliceName } = slice;
  const modelName = lowerlize(refName);
  const names = modelNames(modelName);
  const modalName = modal ?? "edit";
  const modelRef = ConstantRegistry.getDatabase(modelName).full;
  if (!record) {
    const crystal: Full = noteGiven(new modelRef().set(modelEdit), modelEdit);
    const seedDates = seedDatesOf(modelRef, modelEdit, crystal);
    const draftScope = newDraftScope(draft, { seed: modelEdit, modal: modalName, sliceName, routePath: path });
    NewFormOrigin.clear(modelName);
    void namedStore.do[names.newModel](crystal, { modal, setDefault: true, sliceName, draftScope, seedDates });
    return;
  }
  const { model, viewAt, isStale } = record;
  const crystal: Full = new modelRef().set(model);
  const draftScope = editDraftScope(draft, model.id);
  // Left armed, the previous slot would save this fill as typing; flush its pending write before dropping it.
  StoreRegistry.instance.flushDrafts();
  const form = immerify(modelRef, crystal);
  seedOpen(st, names.model, "form", {
    [names.model]: crystal,
    [names.modelLoading]: false,
    [names.modelForm]: form,
    [names.modelFormLoading]: false,
    [names.modelModal]: modalName,
    [names.modelViewAt]: viewAt,
    [names.modelDraft]: null,
  });
  if (isStale)
    void namedStore.do[names.editModel](model.id, { modal, draftScope })
      .catch(() => {
        st.set({ [names.modelFormLoading]: false });
      })
      .then(async () => {
        //? A failed read armed no draft. Words typed meanwhile would count as opened with, and a save leave them out.
        const isAsOpened = namedStore.get()[names.modelForm] === form && broughtIn(st, names.model)?.by === editor;
        if (isAsOpened && !modelStateNow(names, "modelDraft"))
          await namedStore.do[names.loadModelFormDraft](draftScope);
      });
  // A fresh payload skips `edit<Model>`, so the draft load it would have ended with happens here.
  else void namedStore.do[names.loadModelFormDraft](draftScope);
};

/** The record a page brings the form of, `null` for a new one. */
export const recordOfEdit = <Full extends { id: string }>(
  modelEdit: ServerEdit<string, Full> | Full,
  { modelObj, modelViewAt }: { modelObj: string; modelViewAt: string },
): Pick<RecordRead<Full>, "model" | "viewAt"> | null => {
  const edit = modelEdit as ServerEdit<string, Full> & DynamicRecord;
  if (!edit.refName || !edit[modelObj]) return null;
  return { model: edit[modelObj] as Full, viewAt: edit[modelViewAt] as Date };
};
