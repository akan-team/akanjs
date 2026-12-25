"use client";
import { usePage } from "akanjs/client";
import { capitalize, modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import type { ReactNode } from "react";

import { dictLabel } from "../Data/dataText";
import type { ModalSurfaceProps } from "../Dialog/modalSurface";
import { Modal } from "../Modal";
import { namedStore, useModelState } from "../namedStore";
import View from "./View";

interface ViewToolsProps {
  modelName: string;
  closeView: () => void;
}

// Mounted only by the open modal, so a list of per-row `ViewModal`s publishes the close verb once.
const ViewTools = ({ modelName, closeView }: ViewToolsProps) => {
  st.tool(`closeViewOf${capitalize(modelName)}`, { taint: "exempt" })
    .desc(`Close the ${modelName} detail view.`)
    .exec(closeView);
  return null;
};

interface ViewModalProps extends ModalSurfaceProps {
  /** Left out, the modal opens for whichever record `view<Model>` loads, listed or not. */
  id?: string;
  modal?: string;
  modalClassName?: string;
  viewClassName?: string;
  slice: SliceMeta;
  renderTitle?: (model: any) => ReactNode | string;
  /** The bottom bar's content; a `null` answer leaves the bar out. */
  renderAction?: (model: any) => ReactNode;
  renderView: (model: any) => ReactNode | null;
}
export default function ViewModal({
  id,
  modal,
  modalClassName,
  presentation,
  placement,
  viewClassName,
  slice,
  renderTitle,
  renderAction,
  renderView,
}: ViewModalProps) {
  const { l } = usePage();
  const { refName } = slice;
  const names = modelNames(refName);
  const model = useModelState(names, "model");
  const modelModal = useModelState(names, "modelModal");
  const modelLoading = useModelState(names, "modelLoading");
  const isModalOpen =
    modelModal === (modal ?? "view") &&
    (id === undefined ? !!modelLoading || !!model : modelLoading === id || model?.id === id);
  const Title = () => {
    if (!model || modelLoading || !renderTitle) return null;
    const render = renderTitle(model);
    if (typeof render === "string") return <h2 className="flex items-center text-2xl">{render}</h2>;
    else return render;
  };
  //? Called, not mounted: an action's own open modal survives a re-render, and a `null` answer draws no bar.
  const action = isModalOpen && model && !modelLoading && renderAction ? renderAction(model) : null;

  const closeView = () => {
    void namedStore.do[names.resetModel]();
  };
  return (
    <>
      {isModalOpen ? <ViewTools modelName={refName} closeView={closeView} /> : null}
      <Modal
        open={isModalOpen}
        onCancel={closeView}
        className={modalClassName}
        presentation={presentation}
        placement={placement}
        title={renderTitle ? <Title /> : null}
        aria-label={renderTitle ? undefined : dictLabel(l._, `${refName}.modelName`, refName)}
        action={action}
      >
        <View className={viewClassName} model={model} modelLoading={modelLoading} render={renderView} />
      </Modal>
    </>
  );
}
