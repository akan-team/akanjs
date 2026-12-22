"use client";
import { cn, router, usePage } from "akanjs/client";
import { capitalize, deepObjectify, type DynamicRecord, lowerlize, modelNames, stateSetterName } from "akanjs/common";
import type { ClientEdit, ServerEdit, SliceMeta } from "akanjs/fetch";
import { type CreateOption, st } from "akanjs/store";
import { useDebounce } from "akanjs/webkit";
import { type ReactNode, type Usable, use, useCallback, useEffect, useMemo } from "react";
import type { ModalSurfaceProps } from "../Dialog/modalSurface";
import { Modal } from "../Modal";
import DraftBar from "./DraftBar";
import type { DraftProp } from "./draftScope";
import { NewFormOrigin } from "./newFormOrigin";
import { useEditSeed } from "./useEditSeed";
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
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => void };
  const { refName } = slice;
  const [modelName, ModelName] = useMemo(() => [lowerlize(refName), capitalize(refName)], []);
  const names = useMemo(() => modelNames(modelName), []);
  const modelModal = storeUse[names.modelModal]() as string | null;
  const modelForm = storeUse[names.modelForm]() as { id: string | null; [key: string]: any };
  // An upload that settles without touching the form (a failure) must still re-open submit.
  const modelFormUploading = storeUse[names.modelFormUploading]({ agent: false });

  // This component mounts only while the editor is open, which is what keeps one registration on a list that
  // renders an editor per row: at most one of them is ever open.
  st.tool(cancelEdit ? `cancelEditOf${ModelName}` : null)
    .desc(`Close the ${modelName} form without saving.`)
    .exec(() => cancelEdit?.());

  const checkSubmitable = useDebounce(() => {
    storeDo[names.checkModelSubmitable]();
  });

  useEffect(() => {
    if (checkSubmit) checkSubmitable();
  }, [modelModal, modelForm, modelFormUploading]);

  const LoadingWrapper = useMemo(() => {
    return loadingWrapper === false
      ? ({ children, className }: { children?: any; className?: string }) => children as ReactNode
      : typeof loadingWrapper === "function"
        ? loadingWrapper
        : ({ children, className }: { children?: any; className?: string }) => {
            const modelFormLoading = storeUse[names.modelFormLoading]();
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
  /** A callback, `"back"`, `"reset"`, or a path to replace to (`[<model>Id]` is filled in). */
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
  const storeUse = st.use as { [key: string]: (option?: { agent?: boolean }) => unknown };
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const storeSel = st.sel as <Ret>(selector: (state: unknown) => Ret) => Ret;
  const modelEdit = ((edit as Promise<any> | { then?: any } | undefined)?.then
    ? use(edit as Usable<any>)
    : edit) as unknown as ServerEdit<string, Full> | Full | undefined;
  const { refName, sliceName } = slice;
  const modelName = useMemo(() => lowerlize(refName), []);
  const names = useMemo(() => modelNames(modelName), []);
  const setModelModal = stateSetterName(names.modelModal);
  const modelModal = storeUse[names.modelModal]() as string | null;
  const modelFormId = storeSel<string | null>(
    (state: unknown) => (state as { [key: string]: { id: string | null } })[names.modelForm].id,
  );
  const modelFormLoading = storeUse[names.modelFormLoading]() as string | boolean;
  const modalId = id ?? ((modelEdit as DynamicRecord)?.[names.modelObj] as Full | undefined)?.id ?? undefined;
  const opensNewForm = NewFormOrigin.useEditor(modelName, sliceName, modal ?? "edit", !modalId);
  const isModalOpen =
    modelModal === (modal ?? "edit") &&
    (modelFormLoading === false || modelFormLoading === modalId) &&
    ((!modelFormId && !modalId && opensNewForm) || (!!modalId && modalId === modelFormId));
  useEffect(() => {
    if (!modelModal) NewFormOrigin.clear(modelName);
  }, [modelModal]);
  useEditSeed({ modelEdit, modelName, sliceName, names, modal, draft, path });

  useModalReset({ modelName, names, modal, modalId, isModalOpen });

  const handleCancel = useCallback(() => {
    const modelForm = (st.get() as DynamicRecord)[names.modelForm] as Full;
    const form = deepObjectify(modelForm);
    void storeDo[setModelModal](null);
    if (typeof onCancel === "function") onCancel(form);
    else if (onCancel === "back") router.back();
    else if (onCancel === "reset") void storeDo[names.resetModel]();
    else if (typeof onCancel === "string") router.replace(onCancel);
  }, []);

  const Title: () => ReactNode = () => {
    const modelFormLoading = storeUse[names.modelFormLoading]() as string | boolean;
    // `fill<Model>Form` belongs to the editor body below, which subscribes the same key — reading it here to
    // label the modal would register that tool a second time.
    const modelForm = storeUse[names.modelForm]({ agent: false }) as Full;
    return modelFormLoading
      ? null
      : renderTitle
        ? typeof renderTitle === "string"
          ? `${l(`${modelName}.modelName` as "base.success")}${renderTitle === "default" ? "" : ` - ${(modelForm as DynamicRecord)[renderTitle] || l("base.new")}`}`
          : renderTitle(modelForm)
        : null;
  };
  const Submit = useSubmitButton<Full>({
    l,
    type,
    disabled,
    modelFormId,
    sliceName,
    names,
    submitText,
    submitClassName,
    submitOption,
    renderSubmit,
    onSubmit,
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
        title={<Title />}
        action={<Submit />}
      >
        {isModalOpen ? (
          <EditModel {...editProps} cancelEdit={handleCancel}>
            {children}
          </EditModel>
        ) : null}
      </Modal>
    );
  else if (isModalOpen)
    return (
      <EditModel {...editProps}>
        <Title />
        {children}
        {type === "form" ? <Submit /> : null}
      </EditModel>
    );
}
