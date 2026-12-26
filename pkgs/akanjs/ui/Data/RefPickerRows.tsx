"use client";
import { cn } from "akanjs/client";
import { Empty } from "../Empty";
import { Loading } from "../Loading";

export interface RefRow {
  id: string;
  label?: string;
}

interface RefPickerRowsProps {
  rows: RefRow[];
  value: string | null;
  loading: boolean;
  onPick: (row: RefRow) => void;
}

export const RefPickerRows = ({ rows, value, loading, onPick }: RefPickerRowsProps) => {
  if (loading) return <Loading.Skeleton active />;
  if (!rows.length) return <Empty minHeight={160} />;
  return (
    <div className="flex flex-col divide-y divide-border">
      {rows.map((row) => (
        <button
          className={cn(
            "flex items-center justify-between gap-3 px-2 py-2.5 text-start hover:bg-muted",
            row.id === value && "bg-primary/10",
          )}
          aria-current={row.id === value || undefined}
          key={row.id}
          onClick={() => {
            onPick(row);
          }}
          type="button"
        >
          <span className={cn("min-w-0 truncate text-sm", row.label ? "" : "font-mono")}>{row.label ?? row.id}</span>
          {row.label ? <span className="shrink-0 font-mono text-xs text-foreground/60">{row.id}</span> : null}
        </button>
      ))}
    </div>
  );
};
