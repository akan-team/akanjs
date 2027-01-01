"use client";
import type { DataList } from "akanjs/base";
import { cn, router } from "akanjs/client";
import { lowerlize } from "akanjs/common";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import type { ClientInit, ServerInit } from "akanjs/fetch";
import { usePageTool, useScreenScope } from "akanjs/webkit";
import { memo, type ReactNode, type RefObject, useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { layerDrawingContext } from "../../webkit/layerDrawingContext";
import { Empty } from "../Empty";
import { Loading } from "../Loading";
import { More } from "../More";
import { namedStore } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import { UiError } from "../uiError";
import { useListOutcome } from "../useListOutcome";
import { GrowingWindow } from "./GrowingWindow";
import { LoadingMark } from "./LoadingMark";
import type { SliceClaim } from "./sliceClaim";
import Stream from "./Stream";
import { noticeOf, type StreamError } from "./StreamBoundary";
import type { useSlicePaging } from "./useSlicePaging";
import { type Reader, readerOf } from "./useTurn";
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

const rowsMaxAgeMs = 60_000;

/**
 * Counts the changes of a list after which every row is drawn again, not only those whose record is a new one: a store
 * changed a row in place, or what a row reads by itself, such as the clock, may have moved on.
 */
const useRowsCount = <L extends { id: string }>(list: DataList<L>): number => {
  const seenNow = () => ({ list, values: list.values, rows: [...list], drawnAt: Date.now() });
  const [seen, setSeen] = useState(() => ({ ...seenNow(), count: 0 }));
  //? React does not follow the store for a page it keeps hidden, so what changed there meanwhile is not known.
  useLayoutEffect(() => () => setSeen((seen) => ({ ...seen, drawnAt: 0 })), []);
  if (seen.list === list) return seen.count;
  //? The framework's own actions copy a list before they change it. A store that writes `list.set(row).save()` changes
  //? the one held here, often with the very row it already had.
  const isHeldChanged = seen.list.values !== seen.values || seen.list.length !== seen.rows.length;
  const isSame = list.length === seen.rows.length && list.every((row, idx) => row === seen.rows[idx]);
  const isAll = isHeldChanged || isSame || Date.now() - seen.drawnAt > rowsMaxAgeMs;
  const count = seen.count + (isAll ? 1 : 0);
  setSeen({ ...seenNow(), drawnAt: isAll ? Date.now() : seen.drawnAt, count });
  return count;
};

interface UnitsProps<RefName extends string, Light extends { id: string }> extends DefaultProps<Light> {
  init: ClientInit<RefName, Light>;
}

interface RenderProps<RefName extends string, Light extends { id: string }> {
  init: ServerInit<RefName, Light>;
  reader: Reader;
  props: DefaultProps<Light>;
}

const useMoreProps = (
  { total, page, limit, hasMore }: ReturnType<typeof useSlicePaging>,
  claim: Pick<SliceClaim, "isElsewhere">,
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
        if (!claim.isElsewhere) await loadMore();
      },
      onPageSelect: (page: number, option?: { scrollToTop?: boolean }) => {
        if (claim.isElsewhere) return;
        void setPage(page);
        if (option?.scrollToTop !== false) {
          router.postPathChange({ page });
          window.scrollTo({ top: 0, behavior: "instant" });
        }
      },
      reverse,
    }),
    [total, page, limit, hasMore, claim, reverse, loadMore, setPage],
  );

function Render<RefName extends string, Light extends { id: string }>({
  init,
  reader,
  props,
}: RenderProps<RefName, Light>) {
  const ownBox = useRef<HTMLDivElement>(null);
  const {
    containerRef = ownBox,
    className,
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
  } = props;
  const { refName, sliceName } = init;
  const modelName = lowerlize(refName);
  const cnst = ConstantRegistry.getDatabase(refName);
  const { namesOfSlice } = sliceNamesOf(modelName, sliceName);
  const { loadMoreOfModel, setPageOfModel } = namesOfSlice;
  const slice = useUnitsSlice(init, reader, staleTime);
  const { claim, paging, shownList, isKept, modelListLoading, isRefreshing, unread } = slice;
  const { loaded, page, total } = paging;

  const { [loadMoreOfModel]: loadMore, [setPageOfModel]: setPage } = namedStore.do;
  const moreProps = useMoreProps(paging, claim, loadMore, setPage, reverse);
  usePageTool({
    name: pagination && !isKept && paging.paged ? namesOfSlice.setPageOfModel : null,
    model: modelName,
    page,
    lastPage: paging.lastPage,
    total,
    onSelect: (page) => moreProps.onPageSelect(page, { scrollToTop: false }),
  });

  useListOutcome(init, { ...paging, isFollowed: loaded && !isKept });
  const count = useRowsCount(shownList);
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
  if (unread?.failure) return noticeOf(props.error, unread.failure, unread.retry);
  if (unread) return isKept ? loading : <LoadingMark>{loading}</LoadingMark>;
  const isSorted = sort !== keepOrder;
  const growing = <GrowingWindow slice={init} isShown={() => claim.holds} box={containerRef} isSorted={isSorted} />;
  const reloadMark =
    loaded && !isKept && modelListLoading ? <LoadingMark>{isRefreshing ? null : loading}</LoadingMark> : null;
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
            {growing}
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
                  props={props}
                  count={count}
                />
              ))
          : empty !== undefined
            ? empty
            : typeof renderEmpty === "function"
              ? renderEmpty()
              : null}
        {growing}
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
  //? Taken as the read is handed over: its rows may land once somebody else is signed in.
  const drawing = useContext(layerDrawingContext);
  const reader = useMemo(() => readerOf(props.init, drawing), [props.init]);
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
          <Render init={serverInit} reader={reader} props={{ ...props, noDiv, renderEmpty, pagination }} />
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
  props: object;
  count: number;
}
const RenderItem = memo(
  ({ renderItem, model, idx }: RenderItemProps) => renderItem(model, idx),
  (drawn, next) =>
    //? The same object only while the list alone changed: whoever draws the list hands it new ones, and may do so for
    //? something a row reads by itself, such as the language of the page.
    drawn.props === next.props &&
    drawn.model === next.model &&
    drawn.count === next.count &&
    //? A row that takes its index may look at its neighbours or at the end of the list, which moved.
    next.renderItem.length === 1,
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
