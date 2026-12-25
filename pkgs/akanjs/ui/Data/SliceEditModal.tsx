"use client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import type { ReactNode } from "react";
import { Model } from "../Model";
import { namedStore } from "../namedStore";

interface SliceEditModalProps {
  slice: SliceMeta;
  renderTitle?: (model: any) => string | ReactNode;
  renderTemplate?: (props: any) => ReactNode | null;
  newForm?: boolean;
}

export default function SliceEditModal({ slice, renderTitle, renderTemplate, newForm }: SliceEditModalProps) {
  const names = modelNames(slice.refName);
  const formId = namedStore.sel((state) => (state[names.modelForm] as { id: string | null } | undefined)?.id ?? null);
  if (!formId && !newForm) return null;
  const Template = renderTemplate;
  return (
    <Model.EditModal key={formId ?? "new"} id={formId ?? undefined} slice={slice} renderTitle={renderTitle}>
      {Template ? <Template {...(formId ? { [names.modelId]: formId } : {})} /> : null}
    </Model.EditModal>
  );
}
