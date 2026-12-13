"use client";
import { modelNames } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import type { ReactNode } from "react";
import { Model } from "../Model";

interface SliceEditModalProps {
  slice: SliceMeta;
  renderTitle?: (model: any) => string | ReactNode;
  renderTemplate?: (props: any) => ReactNode | null;
  newForm?: boolean;
}

export default function SliceEditModal({ slice, renderTitle, renderTemplate, newForm }: SliceEditModalProps) {
  const storeSel = st.sel as <Ret>(selector: (state: unknown) => Ret) => Ret;
  const names = modelNames(slice.refName);
  const formId = storeSel(
    (state) => (state as { [key: string]: { id: string | null } | undefined })[names.modelForm]?.id ?? null,
  );
  if (!formId && !newForm) return null;
  const Template = renderTemplate;
  return (
    <Model.EditModal key={formId ?? "new"} id={formId ?? undefined} slice={slice} renderTitle={renderTitle}>
      {Template ? <Template {...(formId ? { [names.modelId]: formId } : {})} /> : null}
    </Model.EditModal>
  );
}
