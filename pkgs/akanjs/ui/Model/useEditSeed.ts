"use client";
import { type DynamicRecord, lowerlize, modelNames } from "akanjs/common";
import { ConstantRegistry, immerify } from "akanjs/constant";
import type { ServerEdit, SliceMeta } from "akanjs/fetch";
import { st, StoreRegistry } from "akanjs/store";
import { useEffect, useMemo, useRef } from "react";

import { noteGiven } from "../../store/newFormOf";
import { seedOpen } from "../../store/openSeq";
import { seedDatesOf } from "../../store/seedDates";
import { modelStateNow, namedStore } from "../namedStore";
import { type DraftProp, editDraftScope, newDraftScope } from "./draftScope";
import { EditSeed } from "./editSeed";
import { leftFormMark } from "./leftForm";

interface EditSeedOptions<Full> {
  slice: SliceMeta;
  modelEdit: ServerEdit<string, Full> | Full | undefined;
  modal?: string;
  draft?: DraftProp;
  path: string;
}

export const useEditSeed = <Full extends { id: string }>({
  slice,
  modelEdit,
  modal,
  draft,
  path,
}: EditSeedOptions<Full>) => {
  const { refName, sliceName } = slice;
  const modelName = lowerlize(refName);
  const names = useMemo(() => modelNames(modelName), []);
  const filledSeedRef = useRef<string | null>(null);
  const leftRef = useRef<string | null>(null);
  // A page the stack brings back fills its form again, unless it finds the one it left.
  useEffect(() => {
    if (leftRef.current !== leftFormMark(names.model)) filledSeedRef.current = null;
    return () => {
      leftRef.current = leftFormMark(names.model);
    };
  }, []);
  useEffect(() => {
    if (!modelEdit) return;
    const served = (modelEdit as ServerEdit<string, Full>).refName;
    const editType: "edit" | "new" = served && (modelEdit as DynamicRecord)[names.modelObj] ? "edit" : "new";
    const seedKey = EditSeed.keyOf(modelEdit, names.modelObj, names.modelViewAt);
    // `edit<Model>` may have read this very version already, for a page replayed from the navigation cache.
    const held = namedStore.get()[names.modelForm] as Full | null;
    const awaited = modelStateNow(names, "modelFormLoading");
    const filled =
      seedKey === filledSeedRef.current ||
      ((!awaited || awaited === held?.id) && EditSeed.isHeld(modelEdit, names.modelObj, held));
    // While any form of the model is open it may hold typing, this editor's or another's; a closed one reopens as before.
    if (filled && modelStateNow(names, "modelModal")) return;
    filledSeedRef.current = seedKey;
    const cnst = ConstantRegistry.getDatabase(modelName);
    const modelRef = cnst.full;
    if (editType === "edit") {
      const modelObj = (modelEdit as DynamicRecord)[names.modelObj] as Full;
      const viewAt = (modelEdit as DynamicRecord)[names.modelViewAt] as Date;
      const crystal: Full = new modelRef().set(modelObj);
      const draftScope = editDraftScope(draft, modelObj.id);
      // Left armed, the previous slot would save this fill as typing; flush its pending write before dropping it.
      StoreRegistry.instance.flushDrafts();
      seedOpen(st, names.model, "form", {
        [names.model]: crystal,
        [names.modelLoading]: false,
        [names.modelForm]: immerify(modelRef, crystal),
        [names.modelFormLoading]: false,
        [names.modelModal]: modal ?? "edit",
        [names.modelViewAt]: viewAt,
        [names.modelDraft]: null,
      });
      if (EditSeed.isStale(viewAt))
        void namedStore.do[names.editModel](modelObj.id, { modal, draftScope }).catch(() => {
          st.set({ [names.modelFormLoading]: false });
        });
      // A fresh payload skips `edit<Model>`, so the draft load it would have ended with happens here.
      else void namedStore.do[names.loadModelFormDraft](draftScope);
    } else {
      const crystal: Full = noteGiven(new modelRef().set(modelEdit), modelEdit);
      const seedDates = seedDatesOf(modelRef, modelEdit, crystal);
      const draftScope = newDraftScope(draft, {
        seed: modelEdit,
        modal: modal ?? "edit",
        sliceName,
        routePath: path,
      });
      void namedStore.do[names.newModel](crystal, { modal, setDefault: true, sliceName, draftScope, seedDates });
    }
  }, [modelEdit]);
};
