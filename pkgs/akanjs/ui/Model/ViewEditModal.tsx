"use client";
import { fetch, usePage } from "akanjs/client";
import { capitalize, modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { type ReactNode, useRef } from "react";
import { AiOutlineEdit, AiOutlineSave } from "react-icons/ai";
import { BiDotsVertical, BiTrash } from "react-icons/bi";

import { modelStateAt } from "../../store/modelState";
import { servedEndpointOf } from "../../store/servedEndpointOf";
import { agentAttrs } from "../agentAttrs";
import { buttonRecipe } from "../Button";
import { dictLabel } from "../Data/dataText";
import type { ModalSurfaceProps } from "../Dialog/modalSurface";
import { Dropdown } from "../Dropdown";
import { useFocusHandOver } from "../focusables";
import { Modal } from "../Modal";
import { namedStore, useModelState } from "../namedStore";
import Remove from "./Remove";
import { useEmptiedForm } from "./useEmptiedForm";
import View from "./View";

// Declared from whichever face is mounted (the view's body when it offers no edit), so the shared close verb is
// published once and withdrawn on close.
const useCloseViewTool = (modelName: string, closeView: () => void) =>
  st
    .tool(`closeViewOf${capitalize(modelName)}`, { taint: "exempt" })
    .desc(`Close the open ${modelName} modal.`)
    .exec(closeView);

interface CloseViewToolProps {
  modelName: string;
  closeView: () => void;
}
const CloseViewTool = ({ modelName, closeView }: CloseViewToolProps) => {
  useCloseViewTool(modelName, closeView);
  return null;
};

interface ActionProps {
  modelName: string;
  label: ReactNode;
  onAct: () => void;
  closeView: () => void;
  isBlocked?: boolean;
}

const EditAction = ({ modelName, label, onAct, closeView }: ActionProps) => {
  const ref = useRef<HTMLButtonElement>(null);
  useFocusHandOver(ref);
  useCloseViewTool(modelName, closeView);
  const editModel = st
    .tool(modelNames(modelName).editModel)
    .desc(`Turn the open ${modelName} from its detail view into the edit form.`)
    .exec(onAct);
  return (
    <button
      ref={ref}
      type="button"
      className={buttonRecipe({ variant: "primary" }, "w-full leading-tight whitespace-normal")}
      onClick={editModel}
      {...agentAttrs(editModel)}
    >
      <AiOutlineEdit /> {label}
    </button>
  );
};

const SaveAction = ({ modelName, label, onAct, closeView, isBlocked = false }: ActionProps) => {
  const ref = useRef<HTMLButtonElement>(null);
  useFocusHandOver(ref);
  useCloseViewTool(modelName, closeView);
  const submitModel = st
    .tool(modelNames(modelName).submitModel, {
      guard: () => (isBlocked ? `The ${modelName} form is not ready to submit.` : true),
    })
    .desc(`Save the ${modelName} the open form holds.`)
    .exec(onAct);
  return (
    <button
      ref={ref}
      type="button"
      className={buttonRecipe({ variant: "primary" }, "w-full leading-tight whitespace-normal")}
      disabled={isBlocked}
      onClick={submitModel}
      {...agentAttrs(submitModel)}
    >
      <AiOutlineSave /> {label}
    </button>
  );
};

interface ViewEditModalProps extends ModalSurfaceProps {
  modalClassName?: string;
  viewClassName?: string;
  slice: SliceMeta;
  renderTitle?: (model: any) => ReactNode | string;
  renderView: (model: any) => ReactNode | null;
  renderTemplate: () => ReactNode | null;
  /** The kebab menu beside the title. `false` draws none, which also takes the remove entry off the modal. */
  menu?: ReactNode | false;
  editLabel?: ReactNode;
  saveLabel?: ReactNode;
}
export default function ViewEditModal({
  modalClassName,
  presentation,
  placement,
  viewClassName,
  slice,
  renderTitle,
  renderView,
  renderTemplate,
  menu,
  editLabel,
  saveLabel,
}: ViewEditModalProps) {
  const { l } = usePage();
  const { refName, sliceName } = slice;
  const names = modelNames(refName);
  const model = useModelState(names, "model");
  const modelModal = useModelState(names, "modelModal");
  const modelLoading = useModelState(names, "modelLoading");
  const modelFormLoading = useModelState(names, "modelFormLoading");
  const modelFormId = namedStore.sel((state) => modelStateAt(state, names, "modelForm").id);
  const isUploading = Object.keys(useModelState(names, "modelFormUploading", { agent: false })).length > 0;
  const canUpdate = !!servedEndpointOf(fetch, names.updateModel);
  const canRemove = !!servedEndpointOf(fetch, names.removeModel);
  const isModalOpen = modelModal === "view" || (modelModal === "edit" && (!!modelFormLoading || !!modelFormId));
  useEmptiedForm(slice, modelModal === "edit");
  const Title = () => {
    if (!model || modelLoading || !renderTitle) return null;
    const render = renderTitle(model);
    if (typeof render === "string")
      return <h2 className="flex items-center text-sm md:text-base lg:text-lg xl:text-2xl">{render}</h2>;
    else return render;
  };
  const Template = renderTemplate;
  const closeView = () => {
    void namedStore.do[names.resetModel]();
  };

  return (
    <Modal
      open={isModalOpen}
      onCancel={closeView}
      className={modalClassName}
      presentation={presentation}
      placement={placement}
      aria-label={renderTitle ? undefined : dictLabel(l._, `${refName}.modelName`, refName)}
      title={
        <div className="flex w-full items-center justify-between">
          <Title />
          {menu === false || (menu === undefined && !canRemove)
            ? null
            : (menu ?? (
                <Dropdown
                  buttonClassName="m-1 size-10 px-0"
                  aria-label={l("base.more")}
                  value={<BiDotsVertical />}
                  content={
                    model ? (
                      <li>
                        <Remove
                          className="flex items-center gap-2 text-destructive"
                          slice={slice}
                          modelId={model.id}
                          modal={null}
                        >
                          <BiTrash /> {l("base.remove")}
                        </Remove>
                      </li>
                    ) : null
                  }
                />
              ))}
        </div>
      }
      action={
        modelModal === "view" ? (
          canUpdate ? (
            <EditAction
              modelName={refName}
              label={editLabel ?? l("base.edit")}
              closeView={closeView}
              onAct={() => {
                if (model) void namedStore.do[names.editModel](model.id);
              }}
            />
          ) : null
        ) : (
          <SaveAction
            modelName={refName}
            label={saveLabel ?? l("base.save")}
            closeView={closeView}
            isBlocked={isUploading}
            onAct={() => {
              void namedStore.do[names.submitModel]({ sliceName, modal: "view" });
            }}
          />
        )
      }
    >
      {modelModal === "view" ? (
        <>
          {canUpdate ? null : <CloseViewTool modelName={refName} closeView={closeView} />}
          <View className={viewClassName} model={model} modelLoading={modelLoading} render={renderView} />
        </>
      ) : modelModal === "edit" ? (
        <Template />
      ) : null}
    </Modal>
  );
}
