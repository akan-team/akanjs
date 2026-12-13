"use client";
import { cn, router } from "akanjs/client";
import { lowerlize } from "akanjs/common";
import type { ClientInit, ServerInit } from "akanjs/fetch";
import { st } from "akanjs/store";
import { usePageTool } from "akanjs/webkit";

import { Empty } from "../Empty";
import { Pagination as Pagn } from "../Pagination";
import { sliceNamesOf } from "../sliceNamesOf";
import Stream from "./Stream";
import type { StreamError } from "./StreamBoundary";
import { useSlicePaging } from "./useSlicePaging";

interface PaginationProps<RefName extends string, Light> {
  className?: string;
  init: ClientInit<RefName, Light>;
  scrollToTop?: boolean;
  /** Rendered when `init` rejects; nothing by default, since the list sharing that `init` shows the notice. */
  error?: StreamError;
}

interface RenderProps<RefName extends string, Light> {
  className?: string;
  init: ServerInit<RefName, Light>;
  scrollToTop?: boolean;
}
function Render<RefName extends string, Light>({ className, init, scrollToTop }: RenderProps<RefName, Light>) {
  const storeDo = st.do as unknown as { [key: string]: (...args: any[]) => Promise<void> };
  const { namesOfSlice: names } = sliceNamesOf(lowerlize(init.refName), init.sliceName);
  const { model, page, limit, total, lastPage, paged } = useSlicePaging(init);
  const selectPage = usePageTool({
    name: paged ? names.setPageOfModel : null,
    model,
    page,
    lastPage,
    total,
    onSelect: (page) => {
      void storeDo[names.setPageOfModel](page);
      if (!scrollToTop) return;
      router.postPathChange({ page });
      window.scrollTo({ top: 0, behavior: "instant" });
    },
  });

  return (
    <div className={cn("mt-4 flex flex-wrap justify-center", className)}>
      {paged ? <Pagn currentPage={page} total={total} itemsPerPage={limit} onPageSelect={selectPage} /> : null}
    </div>
  );
}

export default function Pagination<T extends string, L>({
  className,
  init,
  scrollToTop,
  error = null,
}: PaginationProps<T, L>) {
  return (
    <Stream of={init} fallback={null} error={error}>
      {(serverInit) =>
        serverInit ? <Render className={className} init={serverInit} scrollToTop={scrollToTop} /> : <Empty />
      }
    </Stream>
  );
}
