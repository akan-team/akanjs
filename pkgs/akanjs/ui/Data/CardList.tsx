"use client";
import { cn, type DataAction, type DataColumn } from "akanjs/client";
import type { FilterInstance } from "akanjs/document";
import type { FetchInitForm, SliceMeta } from "akanjs/fetch";
import { Fragment, type ReactNode, useEffect } from "react";
import { Empty } from "../Empty";
import { Loading } from "../Loading";
import { Model } from "../Model";
import { useModelState } from "../namedStore";
import { sliceNamesOf } from "../sliceNamesOf";
import DataItem from "./Item";
import DataPagination from "./Pagination";
import SliceEditModal from "./SliceEditModal";
import { useFirstLoad } from "./useFirstLoad";
import { useSliceList } from "./useSliceList";

const gridClassName = "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

type DataItemProps<T extends string, _M extends { id: string }, L extends { id: string }> = {
  [key in T]: L;
} & { slice: SliceMeta };

interface CardListProps<
  T extends string,
  Input,
  Full extends { id: string },
  Light extends { id: string },
  Filter extends FilterInstance,
> {
  className?: string;
  cardListClassName?: string;
  init?: FetchInitForm<Input, Filter>;
  slice: SliceMeta;
  columns: DataColumn<any>[];
  actions?: DataAction[] | ((item: Light, idx: number) => DataAction[]);
  renderItem: (args: DataItemProps<T, Full, Light>) => ReactNode;
  renderLoading?: () => ReactNode;
  renderTemplate?: (props: any) => ReactNode | null;
  renderView?: (model: Full) => ReactNode | null;
  renderTitle?: (model: Full) => string | ReactNode;
}
export default function CardList<
  T extends string,
  Input,
  Full extends { id: string },
  Light extends { id: string },
  Filter extends FilterInstance,
>({
  className,
  cardListClassName = "",
  init,
  slice,
  actions,
  columns,
  renderItem,
  renderLoading,
  renderTemplate,
  renderView,
  renderTitle,
}: CardListProps<T, Input, Full, Light, Filter>) {
  const { refName, sliceName } = slice;
  const { namesOfSlice } = sliceNamesOf(refName, sliceName);
  const { modelList, modelListLoading, isRefreshing } = useSliceList<Light>(slice);
  const limitOfModel = useModelState(namesOfSlice, "limitOfModel");
  const RenderItem: any = renderItem;
  const { load, loadFailure } = useFirstLoad(slice, () => [
    ...(new Array(slice.argLength).fill(null) as unknown[]),
    init,
  ]);
  useEffect(() => {
    if (init) load();
  }, []);
  return (
    <div className={className}>
      {modelListLoading && !isRefreshing ? (
        <div className={cn(gridClassName, cardListClassName)}>
          {new Array(limitOfModel || 20)
            .fill(0)
            .map((_, idx) => `skeleton-${idx}`)
            .map((key) =>
              renderLoading ? (
                <Fragment key={key}>{renderLoading()}</Fragment>
              ) : (
                <Loading.Skeleton key={key} className="rounded-box border border-border bg-card p-4" active />
              ),
            )}
        </div>
      ) : !modelList.length ? (
        (loadFailure ?? <Empty />)
      ) : (
        <div className={cn(gridClassName, cardListClassName)}>
          {modelList.map((model, idx) => {
            return (
              <DataItem
                key={model.id}
                model={model}
                slice={slice}
                actions={typeof actions === "function" ? actions(model, idx) : actions}
                columns={columns}
              >
                <RenderItem
                  {...({
                    [sliceName]: model,
                    slice,
                    actions: typeof actions === "function" ? actions(model, idx) : actions,
                    columns,
                    idx,
                  } as DataItemProps<T, Full, Light>)}
                />
              </DataItem>
            );
          })}
        </div>
      )}
      <DataPagination slice={slice} />
      {renderTemplate ? (
        <SliceEditModal slice={slice} renderTitle={renderTitle} renderTemplate={renderTemplate} />
      ) : null}
      {renderView ? <Model.ViewModal slice={slice} renderTitle={renderTitle} renderView={renderView} /> : null}
    </div>
  );
}
