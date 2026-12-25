"use client";
import type { DataList } from "akanjs/base";
import { cn, router } from "akanjs/client";
import { lowerlize } from "akanjs/common";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import type { ClientInit, ServerInit } from "akanjs/fetch";
import { usePageTool, useScreenScope } from "akanjs/webkit";
import { memo, type ReactNode, type RefObject, useMemo, useState } from "react";
import { Empty } from "../Empty";
import { Loading } from "../Loading";
import { More } from "../More";
import { namedStore } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import { UiError } from "../uiError";
import { LoadingMark } from "./LoadingMark";
import Stream from "./Stream";
import type { StreamError } from "./StreamBoundary";
import type { useSlicePaging } from "./useSlicePaging";
import { useUnitsSlice } from "./useUnitsSlice";

interface DefaultProps<L extends { id: string }> {
  containerRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  style?: React.CSSProperties;
  noDiv?: boolean;
  from?: number;
  to?: number;
  loading?: ReactNode;
  error?: StreamError;
  filter?: (item: L, idx: number) => boolean;
  sort?: (a: L, b: L) => number;
  /** Placeholder for a slice with no rows. Takes precedence over `renderEmpty`. */
  empty?: ReactNode;
  renderEmpty?: null | (() => ReactNode) | false;
  renderItem?: (item: L, idx: number) => ReactNode;
  renderList?: (list: DataList<L>) => ReactNode;
  reverse?: boolean;
  pagination?: boolean;
  /** Max age in ms of the cached slice data before the client refetches on mount; `0` always refetches. */
  staleTime?: number;
}

const keepAll = () => true;
const keepOrder = () => 0;

/**
 * Counts the lists that hold the very rows of the one before. A store that changes a row in place and commits the list
 * says so by nothing else, and then every row is drawn anew.
 */
const useCommittedInPlace = <L extends { id: string }>(list: DataList<L>): number => {
  //? A copy: `set` and `delete` change the list a store commits next, which is the one held here.
  const [seen, setSeen] = useState(() => ({ list, rows: [...list], count: 0 }));
  if (seen.list === list) return seen.count;
  const isSame = list.length === seen.rows.length && list.every((row, idx) => row === seen.rows[idx]);
  const count = seen.count + (isSame ? 1 : 0);
  setSeen({ list, rows: [...list], count });
  return count;
};

interface UnitsProps<RefName extends string, Light extends { id: string }> extends DefaultProps<Light> {
  init: ClientInit<RefName, Light>;
}

interface RenderProps<RefName extends string, Light extends { id: string }> extends DefaultProps<Light> {
  init: ServerInit<RefName, Light>;
}

const useMoreProps = (
  { total, page, limit, hasMore }: ReturnType<typeof useSlicePaging>,
  loadMore: () => Promise<void>,
  setPage: (page: number) => Promise<void>,
  reverse: boolean | undefined,
): MoreProps =>
  useMemo(
    () => ({
      total,
      currentPage: page,
      itemsPerPage: limit || total,
      hasMore,
      onLoadMore: async () => {
        await loadMore();
      },
      onPageSelect: (page: number, option?: { scrollToTop?: boolean }) => {
        void setPage(page);
        if (option?.scrollToTop !== false) {
          router.postPathChange({ page });
          window.scrollTo({ top: 0, behavior: "instant" });
        }
      },
      reverse,
    }),
    [total, page, limit, hasMore, reverse, loadMore, setPage],
  );

function Render<RefName extends string, Light extends { id: string }>({
  containerRef,
  className,
  style,
  init,
  noDiv,
  from,
  to,
  loading = <Loading.Area />,
  empty,
  renderItem,
  renderList,
  renderEmpty = noDiv
    ? () => null
    : () => (
        <div className="flex size-full items-center justify-center">
          <Empty />
        </div>
      ),
  filter = keepAll,
  sort = keepOrder,
  reverse,
  pagination,
  staleTime,
}: RenderProps<RefName, Light>) {
  const { refName, sliceName } = init;
  const modelName = lowerlize(refName);
  const cnst = ConstantRegistry.getDatabase(refName);
  const { namesOfSlice } = sliceNamesOf(modelName, sliceName);
  const { loadMoreOfModel, setPageOfModel } = namesOfSlice;
  const { paging, modelList, modelListLoading, isRefreshing, modelInitList } = useUnitsSlice(init, staleTime);
  const { loaded, page, total } = paging;

  const moreProps = useMoreProps(paging, namedStore.do[loadMoreOfModel], namedStore.do[setPageOfModel], reverse);
  usePageTool({
    name: pagination && paging.paged ? namesOfSlice.setPageOfModel : null,
    model: modelName,
    page,
    lastPage: paging.lastPage,
    total,
    onSelect: (page) => moreProps.onPageSelect(page, { scrollToTop: false }),
  });

  const shownList = loaded ? modelList : modelInitList;
  const committed = useCommittedInPlace(shownList);
  const modelDataList = useMemo(() => shownList.filter(filter).sort(sort), [shownList, filter, sort]);
  const orderedList = useMemo(() => (reverse ? [...modelDataList].reverse() : modelDataList), [modelDataList, reverse]);
  const scopePath = useScreenScope({
    id: sliceName,
    kind: refName,
    items: () =>
      modelDataList.map((item) => {
        const label = labelOf(cnst.full, item);
        return { id: item.id, ...(label ? { label } : {}) };
      }),
  });
  const reloadMark = loaded && modelListLoading ? <LoadingMark>{isRefreshing ? null : loading}</LoadingMark> : null;
  if (renderList)
    return (
      <>
        {modelDataList.length || renderEmpty === false ? (
          <ContainerWrapper
            containerRef={containerRef}
            className={cn(className, modelDataList.length === 0 && "grid-cols-1 md:grid-cols-1 lg:grid-cols-1")}
            noDiv={noDiv}
            pagination={pagination}
            moreProps={moreProps}
            scope={scopePath}
          >
            {renderList(modelDataList)}
          </ContainerWrapper>
        ) : empty !== undefined ? (
          empty
        ) : typeof renderEmpty === "function" ? (
          renderEmpty()
        ) : null}
        {reloadMark}
      </>
    );
  else if (!renderItem) throw new UiError("missingRenderItem", "renderItem is required");

  return (
    <>
      <ContainerWrapper
        containerRef={containerRef}
        className={className}
        noDiv={noDiv}
        pagination={pagination}
        moreProps={moreProps}
        scope={scopePath}
      >
        {modelDataList.length
          ? orderedList
              .slice(from ?? 0, to ?? modelDataList.length + 1)
              .map((model: Light, idx: number) => (
                <RenderItem
                  key={model.id}
                  renderItem={renderItem as (item: { id: string }, idx: number) => ReactNode}
                  model={model}
                  idx={idx}
                  committed={committed}
                />
              ))
          : empty !== undefined
            ? empty
            : typeof renderEmpty === "function"
              ? renderEmpty()
              : null}
      </ContainerWrapper>
      {reloadMark}
    </>
  );
}

export default function Units<RefName extends string, Light extends { id: string }>({
  noDiv,
  renderEmpty = noDiv
    ? () => null
    : () => (
        <div className="flex size-full items-center justify-center">
          <Empty />
        </div>
      ),
  pagination = true,
  ...props
}: UnitsProps<RefName, Light>) {
  return (
    <Stream
      of={props.init}
      error={props.error}
      fallback={
        props.loading === undefined ? (
          <div className="flex size-full items-center justify-center">
            <Loading.Skeleton active />
          </div>
        ) : (
          props.loading
        )
      }
    >
      {(serverInit) =>
        serverInit ? (
          <Render {...props} noDiv={noDiv} renderEmpty={renderEmpty} pagination={pagination} init={serverInit} />
        ) : props.empty !== undefined ? (
          props.empty
        ) : renderEmpty ? (
          renderEmpty()
        ) : (
          <div className="flex size-full items-center justify-center">
            <Empty />
          </div>
        )
      }
    </Stream>
  );
}

interface RenderItemProps {
  renderItem: (item: { id: string }, idx: number) => ReactNode;
  model: { id: string };
  idx: number;
  committed: number;
}
const RenderItem = memo(
  ({ renderItem, model, idx }: RenderItemProps) => renderItem(model, idx),
  (drawn, next) =>
    drawn.renderItem === next.renderItem &&
    drawn.model === next.model &&
    drawn.committed === next.committed &&
    //? Rows loaded above a `reverse` list move every index, which a `renderItem` of one parameter does not read.
    (drawn.idx === next.idx || next.renderItem.length === 1),
);

interface MoreProps {
  total: number;
  itemsPerPage: number;
  currentPage: number;
  hasMore: boolean;
  onLoadMore: () => Promise<void>;
  onPageSelect: (page: number, option?: { scrollToTop?: boolean }) => void;
  children?: React.ReactNode;
  className?: string;
  reverse?: boolean;
}

interface MoreWrapperProps {
  children: ReactNode;
  pagination?: boolean;
  moreProps: MoreProps;
}
const MoreWrapper = ({ children, pagination, moreProps }: MoreWrapperProps) => {
  return pagination ? <More {...moreProps}>{children}</More> : children;
};

interface ContainerWrapperProps {
  children: ReactNode;
  className?: string;
  containerRef?: RefObject<HTMLDivElement | null>;
  noDiv?: boolean;
  pagination?: boolean;
  moreProps: MoreProps;
  scope?: string;
}
const ContainerWrapper = ({
  children,
  className,
  containerRef,
  noDiv,
  pagination,
  moreProps,
  scope,
}: ContainerWrapperProps) => {
  return noDiv ? (
    <MoreWrapper pagination={pagination} moreProps={moreProps}>
      {children}
    </MoreWrapper>
  ) : pagination ? (
    <MoreWrapper pagination={pagination} moreProps={moreProps}>
      <div ref={containerRef} className={className} data-agent-scope={scope}>
        {children}
      </div>
    </MoreWrapper>
  ) : (
    <div ref={containerRef} className={className} data-agent-scope={scope}>
      <MoreWrapper pagination={pagination} moreProps={moreProps}>
        {children}
      </MoreWrapper>
    </div>
  );
};
