"use client";
import { isRscNavigationFromCache, usePageActivityState } from "akanjs/client";
import { type DynamicRecord, lowerlize, modelNames, sliceNames, stateSetterName } from "akanjs/common";
import { ConstantRegistry, immerify } from "akanjs/constant";
import type { ServerEdit, SliceMeta } from "akanjs/fetch";
import { st, StoreRegistry } from "akanjs/store";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import { noteGiven } from "../../store/newFormOf";
import { broughtIn, isBroughtElsewhere, markBroughtIn, markStepIn, openSeqIn, seedOpen } from "../../store/openSeq";
import { seedDatesOf } from "../../store/seedDates";
import { modelStateNow, namedStore } from "../namedStore";
import { usePageAddress, usePageKey } from "../usePageAddress";
import { type DraftProp, editDraftScope, newDraftScope } from "./draftScope";
import { EditSeed } from "./editSeed";
import { NewFormOrigin } from "./newFormOrigin";

const EDIT_PAYLOAD_MAX_AGE_MS = 60_000;

interface EditSeedOptions<Full> {
  slice: SliceMeta;
  modelEdit: ServerEdit<string, Full> | Full | undefined;
  modal?: string;
  draft?: DraftProp;
  path: string;
  modelModal: string | null;
  isModalOpen: boolean;
  kind: "page" | "dialog" | "step";
}

export const useEditSeed = <Full extends { id: string }>({
  slice,
  modelEdit,
  modal,
  draft,
  path,
  modelModal,
  isModalOpen,
  kind,
}: EditSeedOptions<Full>) => {
  const { refName, sliceName } = slice;
  const modelName = lowerlize(refName);
  const names = useMemo(() => modelNames(modelName), []);
  const isEditPayloadStale = useCallback((viewAt?: Date | null) => {
    if (isRscNavigationFromCache()) return true;
    return (
      viewAt instanceof Date &&
      !Number.isNaN(viewAt.getTime()) &&
      Date.now() - viewAt.getTime() > EDIT_PAYLOAD_MAX_AGE_MS
    );
  }, []);
  const filledSeedRef = useRef<string | null>(null);
  const address = usePageAddress();
  const page = usePageKey();
  const { activity } = usePageActivityState();
  const isFront = activity === "current";
  const isNext = activity === "prev";
  const isUnder = isNext || activity === "hidden";
  const isAhead = activity === "pending";
  const standingRef = useRef({ isFront, isClosed: false });
  const isShutRef = useRef(false);
  useLayoutEffect(() => {
    if (kind !== "step" || !isFront || isShutRef.current) return;
    return markStepIn(st, names.model, { by: filledSeedRef, modal: modal ?? "edit", page });
  }, [kind, isFront]);
  //? A page that an app hides has its effects taken down and set up again later, with its refs as they were.
  useEffect(
    () => () => {
      standingRef.current = { ...standingRef.current, isFront: false };
    },
    [],
  );
  useEffect(() => {
    const { isFront: wasFront, isClosed } = standingRef.current;
    const isBack = isFront && !wasFront;
    if (wasFront !== isFront) {
      const isShut = isShutRef.current || !modelStateNow(names, "modelModal");
      standingRef.current = { isFront, isClosed: wasFront && isShut };
      //? Nothing of a page changes as another one comes over it, and a form closed on it stays closed as it comes back.
      if (wasFront || isClosed) return;
    }
    const modalName = modal ?? "edit";
    const { step } = openSeqIn(st, names.model);
    const isAskedFor = isNext && step?.modal === modalName && !modelStateNow(names, "modelModal");
    //? A new account has the pages under the one in front mount again, whose forms only a next step in front goes on with.
    if (!modelEdit || (isUnder && !isAskedFor)) return;
    const served = (modelEdit as ServerEdit<string, Full>).refName;
    const editType: "edit" | "new" = served && (modelEdit as DynamicRecord)[names.modelObj] ? "edit" : "new";
    const formKey = EditSeed.keyOf(modelEdit, names.modelObj, names.modelViewAt);
    //? A new form may open on the same values at every address of the page, and what is typed belongs to one of them.
    const seedKey = address ? `${address} ${formKey}` : formKey;
    const own = isUnder && step ? step : { by: filledSeedRef, page };
    const markOwn = () =>
      markBroughtIn(st, names.model, { from: filledSeedRef, by: own.by, modal: modalName, page: own.page, isAhead });
    const isFilled = filledSeedRef.current === seedKey;
    const brought = broughtIn(st, names.model);
    const openModal = modelStateNow(names, "modelModal");
    const isOpen = !!openModal;
    const isStill = isFilled && brought?.from === filledSeedRef;
    const isCovered = isOpen && isFront && (brought?.by !== filledSeedRef || (isBack && openModal !== modalName));
    //? An app keeps a page under the next one and shows it again as it was, with what was typed in its form.
    if (isStill && (brought.isLeft || isCovered)) {
      markOwn();
      void namedStore.do[stateSetterName(names.modelModal)](modalName);
      return;
    }
    // `edit<Model>` may have read this very version already, for a page replayed from the navigation cache.
    // With a detail page before this one it is the view that is open, and the form held beside it is out of sight.
    const isHeld = () =>
      !openSeqIn(st, names.model).isView &&
      EditSeed.isHeld(modelEdit, names.modelObj, namedStore.get()[names.modelForm] as Full | null);
    //? What the page over this one left open, as it went, is not the form that its person comes back to.
    const filled = (isFilled || isHeld()) && (!isBack || (!!brought && brought.page === page));
    // While any form of the model is open it may hold typing, this editor's or another's; a closed one reopens as before.
    // The form that a page over this one left open is none of them: this page has its own back.
    const isOthers = isFront && isBroughtElsewhere(brought, page);
    if (filled && !isOthers && isOpen) {
      //? A page that comes upon its own record, open in a dialog of the page before, goes on with that form.
      if (!filledSeedRef.current) markOwn();
      return;
    }
    const cnst = ConstantRegistry.getDatabase(modelName);
    const modelRef = cnst.full;
    if (editType === "edit") {
      const modelObj = (modelEdit as DynamicRecord)[names.modelObj] as Full;
      const viewAt = (modelEdit as DynamicRecord)[names.modelViewAt] as Date;
      const crystal: Full = new modelRef().set(modelObj);
      const draftScope = editDraftScope(draft, modelObj.id);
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
      //? A page over this one may have saved the record since.
      const staleAt = namedStore.get()[sliceNames(modelName).state.modelStaleAt] as Date | undefined;
      const isSavedSince = isBack && !!staleAt && staleAt > viewAt;
      if (isSavedSince || isEditPayloadStale(viewAt))
        void namedStore.do[names.editModel](modelObj.id, { modal, draftScope })
          .catch(() => {
            st.set({ [names.modelFormLoading]: false });
          })
          .then(async () => {
            //? A failed read armed no draft. Words typed meanwhile would count as opened with, and a save leave them out.
            const isAsOpened =
              namedStore.get()[names.modelForm] === form && broughtIn(st, names.model)?.by === filledSeedRef;
            if (isAsOpened && !modelStateNow(names, "modelDraft"))
              await namedStore.do[names.loadModelFormDraft](draftScope);
          });
      // A fresh payload skips `edit<Model>`, so the draft load it would have ended with happens here.
      else void namedStore.do[names.loadModelFormDraft](draftScope);
    } else {
      const crystal: Full = noteGiven(new modelRef().set(modelEdit), modelEdit);
      const seedDates = seedDatesOf(modelRef, modelEdit, crystal);
      const draftScope = newDraftScope(draft, {
        seed: modelEdit,
        modal: modalName,
        sliceName,
        routePath: path,
      });
      NewFormOrigin.clear(modelName);
      void namedStore.do[names.newModel](crystal, { modal, setDefault: true, sliceName, draftScope, seedDates });
    }
    filledSeedRef.current = seedKey;
    markOwn();
  }, [modelEdit, isEditPayloadStale, isFront, isUnder, isNext]);
  //? The next page opens its own while this one is still in front, so the modal alone does not tell it at that point.
  useEffect(() => {
    if (!isFront || isBroughtElsewhere(broughtIn(st, names.model), page)) return;
    if (isModalOpen) isShutRef.current = false;
    else if (!modelStateNow(names, "modelModal")) isShutRef.current = true;
  }, [isFront, isModalOpen, modelModal]);
  return filledSeedRef;
};
