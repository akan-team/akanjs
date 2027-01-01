"use client";
import { type DataAction, usePage } from "akanjs/client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { Fragment } from "react";
import { AiOutlineDelete, AiOutlineEdit } from "react-icons/ai";
import { buttonRecipe } from "../Button";
import { namedStore } from "../namedStore";
import { Popconfirm } from "../Popconfirm";
import { announceRemoved } from "../removed";

interface ViewActionsProps {
  model: { id: string };
  slice: SliceMeta;
  actions: DataAction[];
  onEdit: (id: string) => void;
}
export default function ViewActions({ model, slice, actions, onEdit }: ViewActionsProps) {
  const { l } = usePage();
  const names = modelNames(slice.refName);
  const remove = () => {
    //? The action has already shown the error; the view stays open on the record it failed to remove.
    void namedStore.do[names.removeModel](model.id).then(
      () => {
        announceRemoved(l, slice.refName);
        return namedStore.do[names.resetModel]();
      },
      () => null,
    );
  };
  return (
    <div className="flex w-full flex-wrap justify-end gap-2">
      {actions.map((action, idx) =>
        action === "edit" ? (
          <button
            key="edit"
            type="button"
            className={buttonRecipe({ variant: "outline", size: "sm" })}
            onClick={() => {
              onEdit(model.id);
            }}
          >
            <AiOutlineEdit /> {l("base.edit")}
          </button>
        ) : action === "remove" ? (
          <Popconfirm key="remove" title={l("base.removeMsg")} onConfirm={remove}>
            <button
              type="button"
              className={buttonRecipe({ variant: "outline", size: "sm" }, "text-destructive hover:text-destructive")}
            >
              <AiOutlineDelete /> {l("base.remove")}
            </button>
          </Popconfirm>
        ) : (
          <Fragment key={idx}>{action}</Fragment>
        ),
      )}
    </div>
  );
}
