"use client";
import { cn, router, usePage } from "akanjs/client";
import { capitalize, deepObjectify, type DynamicRecord, lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { ClientEdit, ServerEdit, SliceMeta } from "akanjs/fetch";
import { type CreateOption, st } from "akanjs/store";
import { useDebounce } from "akanjs/webkit";
import {
  Fragment,
  type ReactNode,
  type Usable,
  use,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { askedDateChanges, onAskedDates } from "../../store/askedDates";
import { modelStateAt } from "../../store/modelState";
import { broughtIn, isBroughtAs } from "../../store/openSeq";
import { dictLabel } from "../Data/dataText";
import type { ModalSurfaceProps } from "../Dialog/modalSurface";
import { Modal } from "../Modal";
import { namedStore, useModelState } from "../namedStore";
import DraftBar from "./DraftBar";
import type { DraftProp } from "./draftScope";
import { NewFormOrigin } from "./newFormOrigin";
import { useEditSeed } from "./useEditSeed";
import { useEmptiedForm } from "./useEmptiedForm";
import { useFormAnew } from "./useFormAnew";
import { useModalReset } from "./useModalReset";
import { useSubmitButton } from "./useSubmitButton";

interface EditModelProps<Full> {
  type?: "modal" | "form" | "empty";
  slice: SliceMeta;
  className?: string;
  draftBarClassName?: string;
  /** Re-checks submit eligibility when the form changes. */
  checkSubmit?: boolean;
  edit?: ClientEdit<string, Full> | Partial<Full>;
  /** The store modal name that opens this editor. */
  modal?: string;
  children: ReactNode;
  /** `false` disables the default loading overlay. */
  loadingWrapper?: boolean | ((props: { children?: any; className?: string }) => ReactNode);
  /** Draft recovery for this form. `false` turns it off; a string names the scope explicitly. */
  draft?: DraftProp;
}

interface OpenEditorProps<Full> extends EditModelProps<Full> {
  /** The shell's own dismissal. Absent when the shell draws none, and then nothing is published. */
  cancelEdit?: () => void;
}

const EditModel = <Full,>({
  type = "modal",
  slice,
  className,
  draftBarClassName,
  checkSubmit = true,
  edit,
  modal,
  children,
  loadingWrapper,
  cancelEdit,
}: OpenEditorProps<Full>) => {
  const { refName } = slice;
  const [modelName, ModelName] = useMemo(() => [lowerlize(refName), capitalize(refName)], []);
  const names = useMemo(() => modelNames(modelName), []);
  const modelModal = useModelState(names, "modelModal");
  const modelForm = useModelState(names, "modelForm");
  // An upload that settles without touching the form (a failure) must still re-open submit.
  const modelFormUploading = useModelState(names, "modelFormUploading", { agent: false });
  // A date field may come and go with a tab, which touches no form either.
  const askedDates = useSyncExternalStore(onAskedDates, askedDateChanges, () => 0);

  // This component mounts only while the editor is open, which is what keeps one registration on a list that
  // renders an editor per row: at most one of them is ever open.
  st.tool(cancelEdit ? `cancelEditOf${ModelName}` : null)
    .desc(`Close the ${modelName} form without saving.`)
    .exec(() => cancelEdit?.());

  const checkSubmitable = useDebounce(() => {
    void namedStore.do[names.checkModelSubmitable]();
  });

  useEffect(() => {
    if (checkSubmit) checkSubmitable();
  }, [modelModal, modelForm, modelFormUploading, askedDates]);

  const LoadingWrapper = useMemo(() => {
    return loadingWrapper === false
      ? ({ children }: { children?: ReactNode; className?: string }) => children
      : typeof loadingWrapper === "function"
        ? loadingWrapper
        : ({ children, className }: { children?: ReactNode; className?: string }) => {
            const modelFormLoading = useModelState(names, "modelFormLoading");
            return (
              <div className={cn("", className)}>
                {children}
                {modelFormLoading ? <div className="absolute inset-0 animate-pulse bg-background/50" /> : null}
              </div>
            );
          };
  }, []);

  return (
    <LoadingWrapper className={cn("w-full", className)}>
      <DraftBar className={draftBarClassName} slice={slice} />
      {children}
    </LoadingWrapper>
  );
};

interface EditModalProps<Full extends { id: string }> extends EditModelProps<Full>, ModalSurfaceProps {
  id?: string;
  disabled?: boolean;
  checkSubmit?: boolean;
  modalClassName?: string;
  renderTitle?: ((model: Full) => string | ReactNode) | string;
  submitText?: ReactNode;
  submitClassName?: string;
  submitOption?: CreateOption<Full>;
  /** `false` hides the default submit button. */
  renderSubmit?: boolean | ((arg: any) => ReactNode);
  /** A callback, `"back"`, `"reset"` (the form of a page opens again, any other closes), or a path to replace to
   *  (`[<model>Id]` is filled in). */
  onSubmit?: string | ((model: Full) => void);
  /** A callback, `"back"`, `"reset"`, or a path to replace to. */
  onCancel?: string | ((form?: any) => any);
}

export default function EditModal<Full extends { id: string }>({
  type = "modal",
  slice,
  id,
  className,
  draftBarClassName,
  disabled,
  checkSubmit = true,
  modalClassName,
  presentation,
  placement,
  edit,
  modal,
  renderTitle,
  children,
  submitText,
  submitClassName,
  submitOption,
  renderSubmit,
  loadingWrapper,
  draft,
  onSubmit,
  onCancel,
}: EditModalProps<Full>) {
  const { l, path } = usePage();
  const modelEdit = ((edit as Promise<any> | { then?: any } | undefined)?.then
    ? use(edit as Usable<any>)
    : edit) as unknown as ServerEdit<string, Full> | Full | undefined;
  const { refName, sliceName } = slice;
  const modelName = useMemo(() => lowerlize(refName), []);
  const names = useMemo(() => modelNames(modelName), []);
  const setModelModal = stateSetterName(names.modelModal);
  const modelModal = useModelState(names, "modelModal");
  const modelFormId = namedStore.sel((state) => modelStateAt(state, names, "modelForm").id);
  const modelFormLoading = useModelState(names, "modelFormLoading");
  const modalId = id ?? ((modelEdit as DynamicRecord)?.[names.modelObj] as Full | undefined)?.id ?? undefined;
  const kind = modelEdit ? "page" : type === "modal" ? "dialog" : "step";
  const isOfPage = namedStore.sel(() => isBroughtAs(broughtIn(st, names.model), modal ?? "edit"));
  const opensNewForm = NewFormOrigin.useEditor(modelName, sliceName, modal ?? "edit", !modalId);
  const isModalOpen =
    modelModal === (modal ?? "edit") &&
    !(kind === "dialog" && isOfPage) &&
    (modelFormLoading === false || modelFormLoading === modalId) &&
    ((!modelFormId && !modalId && opensNewForm) || (!!modalId && modalId === modelFormId));
  useEffect(() => {
    if (!modelModal) NewFormOrigin.clear(modelName);
  }, [modelModal]);
  const seedRef = useEditSeed({ slice, modelEdit, modal, draft, path, modelModal, isModalOpen, kind });

  useModalReset({ slice, modal, modalId, isModalOpen, kind, editor: seedRef });
  const { turn, bringSaved, bringLeft } = useFormAnew({ slice, modelEdit, modal, draft, path, editor: seedRef });
  const fieldsKey = useEmptiedForm(slice, kind === "dialog" && isModalOpen, bringLeft);

  const handleCancel = useCallback(() => {
    const modelForm = namedStore.get()[names.modelForm] as Full;
    const form = deepObjectify(modelForm);
    void namedStore.do[setModelModal](null);
    if (typeof onCancel === "function") onCancel(form);
    else if (onCancel === "back") router.back();
    else if (onCancel === "reset") void namedStore.do[names.resetModel]();
    else if (typeof onCancel === "string") router.replace(onCancel);
  }, []);

  const Title: () => ReactNode = () => {
    const modelFormLoading = useModelState(names, "modelFormLoading");
    // `fill<Model>Form` belongs to the editor body below, which subscribes the same key — reading it here to
    // label the modal would register that tool a second time.
    const modelForm = namedStore.use[names.modelForm]({ agent: false }) as Full;
    return modelFormLoading
      ? null
      : renderTitle
        ? typeof renderTitle === "string"
          ? `${l(`${modelName}.modelName` as "base.success")}${renderTitle === "default" ? "" : ` - ${(modelForm as DynamicRecord)[renderTitle] || l("base.new")}`}`
          : renderTitle(modelForm)
        : null;
  };
  const Submit = useSubmitButton<Full>({
    slice,
    l,
    type,
    disabled,
    modelFormId,
    submitText,
    submitClassName,
    submitOption,
    renderSubmit,
    onSubmit,
    bringSaved: kind === "page" && type !== "modal" ? bringSaved : undefined,
  });
  const editProps = { type, slice, className, draftBarClassName, checkSubmit, edit, modal, loadingWrapper };
  if (type === "modal")
    return (
      <Modal
        open={isModalOpen}
        onCancel={() => {
          handleCancel();
        }}
        className={modalClassName}
        presentation={presentation}
        placement={placement}
        aria-label={renderTitle ? undefined : dictLabel(l._, `${refName}.modelName`, refName)}
        title={<Title />}
        action={<Submit />}
      >
        {isModalOpen ? (
          <EditModel key={fieldsKey} {...editProps} cancelEdit={handleCancel}>
            {children}
          </EditModel>
        ) : null}
      </Modal>
    );
  else if (isModalOpen)
    return (
      <EditModel key={fieldsKey} {...editProps}>
        <Title />
        <Fragment key={turn}>{children}</Fragment>
        {type === "form" ? <Submit /> : null}
      </EditModel>
    );
}
