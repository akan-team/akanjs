"use client";
import { cn, usePage } from "akanjs/client";
import { createOverridable } from "../UiOverride";

export interface MenuRow {
  /** Unique among the rows; `name` repeats when two records share a title. */
  id: string;
  name: string;
  description?: string;
  /** The argument names a row takes. */
  hint?: string;
  pick: () => void;
}

export interface MenuProps {
  className?: string;
  rows: MenuRow[];
  selected: number;
  /** Drawn before each row name; `/` by default. */
  prefix?: string;
  onPick: (row: MenuRow) => void;
}

export const DefaultAgentMenu = ({ className, rows, selected, prefix = "/", onPick }: MenuProps) => {
  const { l } = usePage();
  if (!rows.length) return null;
  return (
    <div
      className={cn(
        "scrollbar-thin flex max-h-40 flex-col overflow-y-auto border-t border-foreground/5 py-1",
        className,
      )}
      aria-label={l("base.agentSuggestions")}
      role="listbox"
    >
      {/* The focus stays in the composer while its arrows move the pick, so a reader is told the pick here. */}
      <span aria-live="polite" className="sr-only">
        {rows[selected]?.name}
      </span>
      {rows.map((row, idx) => (
        <button
          aria-selected={idx === selected}
          className={cn(
            "flex items-baseline gap-2 px-4 py-1.5 text-start hover:bg-muted",
            idx === selected && "bg-muted",
          )}
          key={row.id}
          onClick={() => onPick(row)}
          // Keeps focus in the composer: on a phone a blur drops the keyboard and the panel shrinks under the tap.
          onMouseDown={(event) => event.preventDefault()}
          role="option"
          type="button"
        >
          <span className="shrink-0 font-mono text-xs">
            {prefix}
            {row.name}
          </span>
          {row.hint ? <span className="shrink-0 font-mono text-[10px] text-foreground/60">{row.hint}</span> : null}
          {row.description ? (
            <span className="ms-auto truncate text-[10px] text-foreground/60">{row.description}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
};

export default createOverridable("AgentMenu", DefaultAgentMenu);
