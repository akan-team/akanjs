"use client";
import { cn } from "akanjs/client";
import { lowerlize } from "akanjs/common";
import type { SliceMeta } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageTool } from "akanjs/webkit";
import { useSlicePaging } from "../Load/useSlicePaging";
import { Pagination as Pagn } from "../Pagination";
import { sliceNamesOf } from "../sliceNamesOf";

interface PaginationProps<_T extends string> {
  className?: string;
  slice: SliceMeta;
}
export default function Pagination<T extends string>({ className, slice }: PaginationProps<T>) {
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const { namesOfSlice: names } = sliceNamesOf(lowerlize(slice.refName), slice.sliceName);
  const { model, page, limit, total, lastPage, paged } = useSlicePaging(slice);
  const setPageOfModel = usePageTool({
    name: paged ? names.setPageOfModel : null,
    model,
    page,
    lastPage,
    total,
    onSelect: (page) => void storeDo[names.setPageOfModel](page),
  });
  return (
    <div className={cn("mt-4 flex flex-wrap justify-center", className)}>
      {paged ? <Pagn currentPage={page} total={total} onPageSelect={setPageOfModel} itemsPerPage={limit} /> : null}
    </div>
  );
}
