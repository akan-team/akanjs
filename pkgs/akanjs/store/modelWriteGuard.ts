import { AbortSignals } from "akanjs/common";
import { askingToken, isOfFormerPerson } from "../client/sessionIdentity";
import { actionErrorDataOf, actionErrorTextKey } from "./actionErrorMessage";
import type { ErrorReportOption } from "./actionOption";
import { modelStateAt } from "./modelState";
import { markOpenedIn, type OpenSeq, openSeqIn } from "./openSeq";
import type { SetGet } from "./types";

type StateRecord = { [key: string]: unknown };
interface WriteGuardNames {
  model: string;
  modelForm: string;
  modelModal: string;
  modelLoading: string;
  modelViewAt: string;
}

export const makeModelWriteGuard = (names: WriteGuardNames) => {
  const flagOwners = new WeakMap<SetGet, Map<string, object>>();
  const openSeqOf = (ctx: SetGet) => openSeqIn(ctx, names.model);
  const markOpened = (ctx: SetGet, opens: { form: boolean }) => markOpenedIn(ctx, names.model, opens);
  // A view, edit or new form opened during a write's request owns the modal and the open model when the write lands.
  const isOvertaken = (ctx: SetGet, seen: OpenSeq) => openSeqOf(ctx).open !== seen.open;
  // Only an edit or new form takes the form over: a save that a view overtook still resets the form it saved.
  const isSavedFormOpen = (ctx: SetGet, seen: OpenSeq, savedForm: { id?: string }) =>
    openSeqOf(ctx).form === seen.form && modelStateAt(ctx.get(), names, "modelForm").id === savedForm.id;
  // A write owns its loading flag while the flag holds its value and no later write has set the flag since.
  const withFlag = async <T>(
    ctx: SetGet,
    {
      flag,
      opening = {},
      failed,
      onError,
      request,
      land,
    }: {
      flag: { key: string; value: string | true } | null;
      opening?: StateRecord;
      failed?: () => StateRecord;
      onError?: ErrorReportOption["onError"];
      request: () => Promise<T>;
      /** `undefined` for an answer about somebody whom the page no longer acts for, which is not to be shown. */
      land: (answer: T | undefined, ownsFlag: boolean) => void;
    },
  ) => {
    const owner = {};
    let answered = false;
    const ownsFlag = () => !!flag && flagOwners.get(ctx)?.get(flag.key) === owner && ctx.get()[flag.key] === flag.value;
    try {
      if (flag) {
        const owners = flagOwners.get(ctx) ?? new Map<string, object>();
        flagOwners.set(ctx, owners.set(flag.key, owner));
      }
      if (flag || Object.keys(opening).length) ctx.set({ ...opening, ...(flag ? { [flag.key]: flag.value } : {}) });
      const asker = askingToken();
      const answer = await request();
      answered = true;
      land(isOfFormerPerson(asker) ? undefined : answer, ownsFlag());
      return answer;
    } catch (error) {
      const released = { ...(flag && ownsFlag() ? { [flag.key]: false } : {}), ...failed?.() };
      if (Object.keys(released).length) ctx.set(released);
      // A landing that throws after the server took the write is not the caller's failed request to report.
      if (!answered && !AbortSignals.isAbort(error)) onError?.(actionErrorTextKey(error), actionErrorDataOf(error));
      throw error;
    }
  };
  // A failed latest open would leave its modal over another record; a payload-seeded one already shows the right record.
  const closedUnlessShown = (ctx: SetGet, seen: OpenSeq, shownKey: string, id: string): StateRecord =>
    isOvertaken(ctx, seen) || modelStateAt(ctx.get(), { model: shownKey }, "model")?.id === id
      ? {}
      : { [names.modelModal]: null };
  const createdModelPatchOf = (model: object | undefined, modal: string | null | undefined) =>
    model !== undefined
      ? { [names.model]: model, [names.modelViewAt]: new Date(), [names.modelModal]: modal ?? null }
      : { [names.modelModal]: null };
  const openModelPatchOf = (
    latest: StateRecord,
    updatedModel: { id: string } | undefined,
    ownsFlag: boolean,
    opened: StateRecord = {},
  ) => ({
    ...(updatedModel !== undefined && modelStateAt(latest, names, "model")?.id === updatedModel.id
      ? { [names.model]: updatedModel, ...opened }
      : {}),
    ...(ownsFlag ? { [names.modelLoading]: false } : {}),
  });
  return {
    openSeqOf,
    markOpened,
    isOvertaken,
    isSavedFormOpen,
    withFlag,
    closedUnlessShown,
    createdModelPatchOf,
    openModelPatchOf,
  };
};
