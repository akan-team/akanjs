"use client";
import { cn, type InsetBreakpoint } from "akanjs/client";
import { st } from "akanjs/store";
import type React from "react";
import type { KeyboardEvent } from "react";
import { type ReactNode, useMemo } from "react";
import { AiOutlineLoading3Quarters } from "react-icons/ai";

import { Empty } from "./Empty";
import { Pagination, type PaginationProps } from "./Pagination";
import { createOverridable } from "./UiOverride";

export interface Column {
  /** Defaults to the index. */
  key?: string;
  title: ReactNode;
  /** The field read from each row. */
  dataIndex: string;
  render?: (text: any, record: any, idx: number) => React.ReactNode;
  /** Breakpoints the column shows at. */
  responsive?: InsetBreakpoint[];
}

export interface TableProps {
  columns: Column[];
  dataSource: any[];
  /** Dims the rows under a centered spinner. */
  loading?: boolean;
  size?: "small" | "middle";
  bordered?: boolean;
  /** `false` hides the pager. */
  pagination?: PaginationProps | false;
  /** An array shows the header only at those breakpoints. */
  showHeader?: boolean | InsetBreakpoint[];
  onRow?: (record: any, index: number) => { onClick: (() => void) | (() => Promise<boolean>) };
  rowClassName?: string | ((record: any, index: number) => string) | undefined;
  rowKey?: (model: any) => string;
  header?: ReactNode;
  /** Drawn under the pager. */
  footer?: ReactNode;
  empty?: ReactNode;
  loadingIndicator?: ReactNode;
}

const rowKeyProps = {
  tabIndex: 0,
  onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
    if (event.key === "Enter" && event.target === event.currentTarget) event.currentTarget.click();
  },
};

export const DefaultTable = ({
  columns,
  dataSource,
  loading,
  size,
  bordered,
  pagination,
  showHeader = true,
  onRow,
  rowClassName,
  rowKey,
  header,
  footer,
  empty,
  loadingIndicator,
}: TableProps) => {
  const responsive = st.use.responsive({ agent: false });
  const visible = useMemo(
    () => columns.filter((column) => !column.responsive || column.responsive.includes(responsive)),
    [columns, responsive],
  );
  const withHeader = showHeader === true || (Array.isArray(showHeader) && showHeader.includes(responsive));

  return (
    <div className="w-full">
      {header}
      <div className="relative">
        <div
          className={cn(
            "scrollbar-thin w-full overflow-x-auto",
            bordered && "rounded-box border border-border",
            loading && "opacity-30",
          )}
        >
          <table
            aria-busy={loading || undefined}
            className={cn("w-full border-collapse text-start text-sm", size === "small" && "[&_td]:py-1 [&_th]:py-1")}
          >
            {withHeader ? (
              <thead className="bg-muted/40">
                <tr className="border-b border-border">
                  {visible.map((column, idx) => (
                    <th
                      key={column.key ?? idx}
                      className="px-3 py-2 text-start font-medium whitespace-nowrap text-muted-foreground"
                    >
                      {column.title}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            {dataSource.length ? (
              <tbody>
                {dataSource.map((rowData: { [key: string]: any }, rowIndex) => (
                  <tr
                    key={rowKey?.(rowData) ?? rowIndex}
                    className={cn(
                      "border-b border-border transition-colors last:border-b-0 hover:bg-muted/40",
                      onRow && "cursor-pointer",
                      typeof rowClassName === "string" ? rowClassName : rowClassName?.(rowData, rowIndex),
                    )}
                    {...(onRow ? rowKeyProps : null)}
                    {...onRow?.(rowData, rowIndex)}
                  >
                    {visible.map((column, idx) => (
                      <td key={column.key ?? idx} className="px-3 py-2 align-middle whitespace-nowrap">
                        {column.render
                          ? column.render(rowData[column.dataIndex], rowData, rowIndex)
                          : column.dataIndex
                            ? rowData[column.dataIndex]
                            : null}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
          {dataSource.length ? null : (empty ?? <Empty minHeight={160} />)}
        </div>
        {loading ? (
          <div className="absolute inset-0 flex items-center justify-center">
            {loadingIndicator ?? <AiOutlineLoading3Quarters className="animate-spin text-3xl text-primary/70" />}
          </div>
        ) : null}
      </div>
      {pagination ? (
        <div className="mt-3 flex justify-center">
          <Pagination
            currentPage={pagination.currentPage}
            total={pagination.total}
            onPageSelect={pagination.onPageSelect}
            itemsPerPage={pagination.itemsPerPage}
          />
        </div>
      ) : null}
      {footer}
    </div>
  );
};

export const Table = /* @__PURE__ */ createOverridable("Table", DefaultTable);
