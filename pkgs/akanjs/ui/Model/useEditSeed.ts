"use client";
import { isRscNavigationFromCache } from "akanjs/client";
import { type DynamicRecord, lowerlize, modelNames } from "akanjs/common";
import { ConstantRegistry, immerify } from "akanjs/constant";
import type { ServerEdit, SliceMeta } from "akanjs/fetch";
import { st, StoreRegistry } from "akanjs/store";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { seedOpen } from "../../store/openSeq";
import { type DraftProp, editDraftScope, newDraftScope } from "./draftScope";
import { EditSeed } from "./editSeed";

const EDIT_PAYLOAD_MAX_AGE_MS = 60_000;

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
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const isEditPayloadStale = useCallback((viewAt?: Date | null) => {
    if (isRscNavigationFromCache()) return true;
    return (
      viewAt instanceof Date &&
      !Number.isNaN(viewAt.getTime()) &&
      Date.now() - viewAt.getTime() > EDIT_PAYLOAD_MAX_AGE_MS
    );
  }, []);
  const filledSeedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!modelEdit) return;
    const served = (modelEdit as ServerEdit<string, Full>).refName;
    const editType: "edit" | "new" = served && (modelEdit as DynamicRecord)[names.modelObj] ? "edit" : "new";
    const seedKey = EditSeed.keyOf(modelEdit as DynamicRecord, names.modelObj, names.modelViewAt);
    const state = st.get() as unknown as DynamicRecord;
    // `edit<Model>` may have read this very version already, for a page replayed from the navigation cache.
    const filled =
      seedKey === filledSeedRef.current ||
      EditSeed.isHeld(modelEdit as DynamicRecord, names.modelObj, state[names.modelForm] as Full | null);
    // While any form of the model is open it may hold typing, this editor's or another's; a closed one reopens as before.
    if (filled && state[names.modelModal]) return;
    filledSeedRef.current = seedKey;
    const cnst = ConstantRegistry.getDatabase(modelName);
    const modelRef = cnst.full;
    if (editType === "edit") {
      const modelObj = (modelEdit as DynamicRecord)[names.modelObj] as Full;
      const viewAt = (modelEdit as DynamicRecord)[names.modelViewAt] as Date;
      const crystal = new modelRef().set(modelObj) as unknown as Full;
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
      if (isEditPayloadStale(viewAt))
        void storeDo[names.editModel](modelObj.id, { modal, draftScope }).catch(() => {
          st.set({ [names.modelFormLoading]: false });
        });
      // A fresh payload skips `edit<Model>`, so the draft load it would have ended with happens here.
      else void storeDo[names.loadModelFormDraft](draftScope);
    } else {
      const crystal = new modelRef().set(modelEdit as Full) as unknown as Full;
      const draftScope = newDraftScope(draft, {
        seed: modelEdit as object,
        modal: modal ?? "edit",
        sliceName,
        routePath: path,
      });
      void storeDo[names.newModel](crystal, { modal, setDefault: true, sliceName, draftScope });
    }
  }, [modelEdit, isEditPayloadStale]);
};
