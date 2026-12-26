"use client";
import { type DataAction, type DataColumn, usePage } from "akanjs/client";
import type { FilterInstance } from "akanjs/document";
import type { FetchInitForm, SliceMeta } from "akanjs/fetch";
import { type MouseEvent, type ReactNode, useEffect } from "react";

import { Loading } from "../Loading";
import { Model } from "../Model";
import { Table } from "../Table";
import { columnKey } from "./dataExport";
import { dictLabel } from "./dataText";
import { Action, convToAntdColumn } from "./Item";
import DataPagination from "./Pagination";
import SliceEditModal from "./SliceEditModal";
import { useFirstLoad } from "./useFirstLoad";
import { useSliceList } from "./useSliceList";

// React hands a click in an action's confirmation, portalled out of the table, up to the row as well.
const keepFromRow = (event: MouseEvent) => event.stopPropagation();

interface TableListProps<
  _T extends string,
  Input,
  Full extends { id: string },
  Light extends { id: string },
  Filter extends FilterInstance,
> {
  className?: string;
  queryArgs?: any[];
  init?: FetchInitForm<Input, Filter>;
  slice: SliceMeta;
  columns: DataColumn<any>[];
  renderTemplate?: (props: any) => ReactNode | null;
  renderTitle?: (model: Full) => string | ReactNode;
  renderView?: (model: Full) => ReactNode | null;
  actions?: DataAction[] | ((item: Light, idx: number) => DataAction[]);
  onItemClick?: (item: Light, idx: number) => void;
}
export default function TableList<
  T extends string,
  Input,
  Full extends { id: string },
  Light extends { id: string },
  Filter extends FilterInstance,
>({
  className,
  init,
  queryArgs = [],
  slice,
  columns,
  actions,
  renderTemplate,
  renderTitle,
  renderView,
  onItemClick,
}: TableListProps<T, Input, Full, Light, Filter>) {
  const { l } = usePage();
  const { sliceName } = slice;
  const { modelList, modelListLoading, isRefreshing } = useSliceList<Light>(slice);
  const { load, loadFailure } = useFirstLoad(slice, () => [...queryArgs, init]);
  useEffect(() => {
    if (queryArgs.length) load();
  }, []);
  const firstCol = {
    ...convToAntdColumn(columns[0]),
    title:
      typeof columns[0] !== "string" && columns[0].title
        ? columns[0].title
        : dictLabel(l._, `${sliceName}.${columnKey(columns[0])}`, columnKey(columns[0])),
  };
  const cols = [
    {
      ...firstCol,
      render: (value, model: Light, idx: number) => (
        <div key={`${model.id}-${idx}`} className="flex items-center">
          <div className="me-2">{firstCol.render ? firstCol.render(value, model) : value}</div>
          {actions ? (
            <div className="contents" onClick={keepFromRow}>
              {(typeof actions === "function" ? actions(model, idx) : actions)
                .filter((action) => typeof action === "string")
                .map((action) => (
                  <Action
                    key={`${model.id}-${action as unknown as string}`}
                    model={model}
                    action={action}
                    slice={slice}
                  />
                ))}
            </div>
          ) : null}
        </div>
      ),
    },
    ...columns.slice(1).map((col) => ({
      ...convToAntdColumn(col),
      title:
        typeof col !== "string" && col.title
          ? col.title
          : dictLabel(l._, `${sliceName}.${columnKey(col)}`, columnKey(col)),
    })),
    ...(actions
      ? [
          {
            key: "actions",
            dataIndex: "id",
            title: l("base.actions"),
            render: (_: any, model: Light, idx: number) => (
              <div className="flex gap-1" onClick={keepFromRow}>
                {(typeof actions === "function" ? actions(model, idx) : actions)
                  .filter((action) => typeof action !== "string")
                  .map((action, idx) => (
                    <Action key={`${model.id}-${idx}`} model={model} action={action} slice={slice} />
                  ))}
              </div>
            ),
          },
        ]
      : []),
  ] as { key: string; dataIndex: string; title: string; render: (...args: any[]) => ReactNode }[];
  return (
    <div className={className}>
      {/* Blanking the rows while loading would drop the table to its own empty state on every refresh. */}
      {modelListLoading && !modelList.length ? (
        <Loading.Skeleton className="rounded-box border border-border bg-card p-4" active />
      ) : (
        (loadFailure ?? (
          <Table
            dataSource={[...modelList] as unknown[]}
            columns={cols}
            loading={!!modelListLoading && !isRefreshing}
            bordered
            size="small"
            rowKey={(model: Light) => model.id}
            pagination={false}
            onRow={
              onItemClick ? (model: Light, idx: number) => ({ onClick: () => onItemClick(model, idx) }) : undefined
            }
          />
        ))
      )}
      <DataPagination slice={slice} />
      {renderTemplate ? (
        <SliceEditModal slice={slice} renderTitle={renderTitle} renderTemplate={renderTemplate} />
      ) : null}
      {renderView ? <Model.ViewModal slice={slice} renderTitle={renderTitle} renderView={renderView} /> : null}
    </div>
  );
}
