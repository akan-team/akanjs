"use client";
import { cn, usePageActivityState } from "akanjs/client";
import { type DynamicRecord, modelNames, sliceNames } from "akanjs/common";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import type { ClientView, ServerView } from "akanjs/fetch";
import { st } from "akanjs/store";
import { useScreenScope } from "akanjs/webkit";
import { type ReactNode, useEffect, useMemo, useReducer, useRef, useState } from "react";

import { endAheadIn, giveUpAheadIn, isAheadIn, markFrontIn, openSeqIn, seedOpen } from "../../store/openSeq";
import { Empty } from "../Empty";
import { Loading } from "../Loading";
import { modelStateNow, namedStore, useModelState } from "../namedStore";
import { KeptRecord } from "./KeptRecord";
import Stream from "./Stream";
import type { StreamError } from "./StreamBoundary";

interface DefaultProps<_T extends string, M> {
  className?: string;
  /** Renders the model without the default wrapper div. */
  noDiv?: boolean;
  loading?: ReactNode;
  empty?: ReactNode;
  error?: StreamError;
  renderView: (model: M) => ReactNode;
}

interface ViewProps<T extends string, Full extends { id: string }> extends DefaultProps<T, Full> {
  view: ClientView<T, Full>;
}

interface RenderProps<T extends string, Full extends { id: string }> extends DefaultProps<T, Full> {
  view: ServerView<T, Full>;
}

function Render<T extends string, Full extends { id: string }>({
  className,
  view,
  noDiv,
  loading,
  renderView,
}: RenderProps<T, Full>) {
  const loadedId = useRef<string | null>(null);
  const { activity } = usePageActivityState();
  const isFront = activity === "current";
  const isAhead = activity === "pending";
  const isUnder = activity === "prev" || activity === "hidden";
  const wasFrontRef = useRef(isFront);
  const isAheadRef = useRef(isAhead);
  const [kept] = useState(() => new KeptRecord<Full>());
  const [, redraw] = useReducer((turn: number) => turn + 1, 0);
  const { refName } = view;
  const names = modelNames(refName);
  const model = useModelState(names, "model") as Full | null;
  const cnst = ConstantRegistry.getDatabase(refName);
  const modelLoading = useModelState(names, "modelLoading");
  const modelObj = (view as DynamicRecord)[names.modelObj] as Full;
  const modelViewAt = (view as DynamicRecord)[names.modelViewAt] as Date;
  if (
    !modelLoading &&
    model?.id === modelObj.id &&
    modelStateNow(names, "modelViewAt").getTime() >= modelViewAt.getTime()
  )
    loadedId.current = modelObj.id;
  const isOpen = model?.id === modelObj.id;
  if (loadedId.current === modelObj.id && isOpen) kept.note(model, modelStateNow(names, "modelViewAt"));

  const modelInit = useMemo((): Full => {
    const seen = kept.of(modelObj.id);
    if (seen && seen.viewAt >= modelViewAt) return seen.model;
    const served: Full = new cnst.full().set(modelObj);
    kept.note(served, modelViewAt);
    return served;
  }, [view]);

  const openedNow = () => ({ open: openSeqIn(st, names.model).open, model: modelStateNow(names, "model") });
  const isOtherOpen = () =>
    modelStateNow(names, "model")?.id !== modelObj.id ||
    //? One that is still to land opens as it does.
    [modelStateNow(names, "modelLoading"), modelStateNow(names, "modelFormLoading")].some(
      (asked) => typeof asked === "string" && asked !== modelObj.id,
    );
  const isTakenOver = () =>
    isOtherOpen() && (!modelStateNow(names, "modelModal") || !kept.isOwnDoing(openedNow(), isAheadIn(st, names.model)));
  const openOwn = (isBack: boolean) => {
    const isLoaded = loadedId.current === modelObj.id;
    const seen = isBack && isLoaded ? kept.of(modelObj.id) : null;
    const viewAt = seen?.viewAt ?? modelViewAt;
    if (isLoaded && !(seen && isTakenOver())) {
      if (modelStateNow(names, "modelLoading") || modelStateNow(names, "model")?.id !== modelObj.id) return;
      if (modelStateNow(names, "modelViewAt").getTime() >= viewAt.getTime()) return;
      // Not `seedOpen`: the page refreshed under whatever is open, an edit form of this record included.
      st.set({ [refName]: seen?.model ?? new cnst.full().set(modelObj), [names.modelViewAt]: viewAt });
      return;
    }
    //? A new account has the pages under the one in front mount again, and the record open then is that of the one in front.
    if (isUnder && (modelStateNow(names, "modelModal") || modelStateNow(names, "model"))) return;
    seedOpen(
      st,
      names.model,
      "view",
      {
        [refName]: seen?.model ?? modelInit,
        [names.modelLoading]: false,
        //? A viewer dialog of the page in front opens on that word, which a page under it does not say.
        [names.modelModal]: isUnder ? null : "view",
        [names.modelViewAt]: viewAt,
      },
      { isAhead },
    );
    loadedId.current = modelObj.id;
  };
  const readStale = (isBack: boolean) => {
    // A payload older than the last local write is an RSC-cache replay, so the model hydrated above is stale.
    // `<refName>StaleAt` is the root slice's stamp, absent only when the signal declares no slice.
    const modelStaleAt = namedStore.get()[sliceNames(refName).state.modelStaleAt] as Date | undefined;
    if (!modelStaleAt || modelStateNow(names, "modelViewAt").getTime() >= modelStaleAt.getTime()) return;
    if (modelStateNow(names, "modelLoading") || !isFront) return;
    //? `view<Model>` would close a form that the page was left with, and take the place of another record.
    if (isBack && (isOtherOpen() || ![null, "view"].includes(modelStateNow(names, "modelModal")))) return;
    void namedStore.do[names.viewModel](modelObj.id);
  };
  useEffect(() => {
    const isBack = isFront && !wasFrontRef.current;
    wasFrontRef.current = isFront;
    isAheadRef.current = isAhead;
    openOwn(isBack);
    readStale(isBack);
    if (!isFront) return;
    kept.comeBack();
    if (isBack) {
      endAheadIn(st, names.model);
      //? Another view of this page may have its record open by now, with nothing changed in the store to draw this one for.
      redraw();
    }
    const reopen = () => {
      openOwn(true);
      readStale(true);
    };
    return markFrontIn(st, names.model, { reopen });
  }, [modelViewAt, modelObj.id, isFront]);
  //? Somebody who goes back before the page is drawn is still on the one in front, and presses what acts on its record.
  useEffect(
    () => () => {
      if (!isAheadRef.current) return;
      giveUpAheadIn(st, names.model);
      loadedId.current = null;
    },
    [],
  );
  //? Cleanups run ahead of what the next page opens, also as an app hides this one, whose refs stay as they are.
  useEffect(() => {
    if (!isFront) return;
    return () => {
      wasFrontRef.current = false;
      kept.leave(isAheadIn(st, names.model) ? null : openedNow());
    };
  }, [isFront]);

  const isSettled = isFront && wasFrontRef.current;
  //? In front it follows the store, as on the web, but for what the next page opens there on its way in.
  const isCovered = !isOpen && (isSettled ? isAheadIn(st, names.model) : isTakenOver());
  const shown = isCovered ? (kept.of(modelObj.id)?.model ?? null) : model;
  const renderModel = loadedId.current === modelObj.id ? shown : modelInit;
  const scopePath = useScreenScope({
    id: `${refName}-view`,
    kind: refName,
    label: renderModel ? labelOf(cnst.full, renderModel) : undefined,
  });

  return noDiv && renderModel ? (
    renderView(renderModel)
  ) : renderModel ? (
    <div className={cn("w-full", className)} data-agent-scope={scopePath}>
      {renderView(renderModel)}
    </div>
  ) : null;
}

export default function View<T extends string, Full extends { id: string }>({
  view,
  empty,
  ...props
}: ViewProps<T, Full>) {
  return (
    <Stream
      of={view}
      error={props.error}
      fallback={
        props.loading === undefined ? (
          <div className="size-full">
            <Loading.Skeleton active />
          </div>
        ) : (
          props.loading
        )
      }
    >
      {(serverView) =>
        serverView ? (
          <Render {...props} view={serverView} />
        ) : (
          (empty ?? (
            <div className="size-full">
              <Empty />
            </div>
          ))
        )
      }
    </Stream>
  );
}
