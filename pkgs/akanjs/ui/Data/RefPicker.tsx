"use client";
import { cn, fetch, usePage } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import type { SliceMeta } from "akanjs/fetch";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { AiOutlineClose, AiOutlineSearch } from "react-icons/ai";
import { buttonRecipe } from "../Button";
import { joinIds, useControlName } from "../controlName";
import { useRelationWindow } from "../Field/useRelationWindow";
import { LoadFailed } from "../Load/LoadFailed";
import { Modal } from "../Modal";
import Arg from "../Signal/Arg";
import { dictLabel, enumLabel } from "./dataText";
import { QueryMakerKey } from "./QueryMakerKey";
import { RefPickerRows, type RefRow } from "./RefPickerRows";
import {
  defaultArg,
  isReadyQuery,
  type QueryMakerState,
  type ResolvedQuerySetting,
  useQueryMaker,
} from "./useQueryMaker";
import "../modelRuntime";

interface QueryMakerArgsProps {
  className?: string;
  slice: SliceMeta;
  state: QueryMakerState;
}
interface RefPickerProps {
  className?: string;
  /** The model this id points at, named by the filter arg's `ref`. */
  refName: string;
  value: string | null;
  onChange: (id: string | null) => void;
}

const pageSize = 20;

export const QueryMakerArgs = ({ className, slice, state }: QueryMakerArgsProps) => {
  const { l } = usePage();
  const { args, setting, setArg } = state;
  if (!args.length) return null;
  return (
    <div className={cn("mb-4 flex w-full flex-col gap-1 rounded-box border border-border p-3", className)}>
      {args.map((arg, idx) => {
        // An id the filter declared against a model is picked from that model, not typed as hex. The picker
        // runs the same maker against the ref's own filters, so a ref of a ref keeps nesting.
        const ref = arg.ref && fetch.slice[arg.ref] ? arg.ref : undefined;
        return (
          <Arg.Query
            key={arg.name}
            endpointKey={setting.queryKey}
            arg={arg}
            label={dictLabel(l._, `${slice.refName}.query.${setting.queryKey}.arg.${arg.name}`, arg.name)}
            labelOf={(option) => enumLabel(l._, arg.enum, option)}
            value={setting.args[idx] ?? defaultArg(arg)}
            onChange={(value: unknown) => {
              setArg(idx, value);
            }}
            renderScalar={
              ref
                ? (value: string | null, onChange: (value: string | null) => void) => (
                    <RefPicker refName={ref} value={value} onChange={onChange} />
                  )
                : undefined
            }
          />
        );
      })}
    </div>
  );
};

// Rows stay local, not in the ref model's singleton store, which would overwrite the listing on screen (or a picker
// inside a picker). The search is the ref's Admin-guarded root slice, so this is for admin surfaces.
export default function RefPicker({ className, refName, value, onChange }: RefPickerProps) {
  const { l } = usePage();
  const valueId = useId();
  const naming = useControlName({});
  const slice = fetch.slice[refName];
  const filterQuery = fetch.filterQueryMap?.get(refName) ?? {};
  // `bySearch` is the conventional text-search filter; a model without one opens on the newest rows.
  const initialKey = filterQuery.bySearch ? "bySearch" : "any";
  const initialQuery: ResolvedQuerySetting = { queryKey: initialKey, args: [] };

  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [applied, setApplied] = useState<ResolvedQuerySetting>(initialQuery);
  const [page, setPage] = useState(1);
  const { list, hasNext, loading, load } = useRelationWindow<{ id: string }>(slice);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<RefRow | null>(null);

  const state = useQueryMaker({
    slice,
    query: initialQuery,
    onApply: (setting) => {
      setPage(1);
      setApplied(setting);
    },
  });

  const ready = isReadyQuery(filterQuery[applied.queryKey] ?? [], applied.args);
  useEffect(() => {
    if (!open || !ready) return;
    let cancelled = false;
    setFailure(null);
    void load(
      { queryArgs: [applied.queryKey, applied.args], limit: pageSize, sort: "latest", page },
      { again: true },
    ).catch((error: unknown) => {
      if (!cancelled) setFailure({ error });
    });
    return () => {
      cancelled = true;
    };
  }, [open, applied, page, refName, tries]);
  const rows = useMemo<RefRow[]>(() => {
    if (!ready || failure) return [];
    const cnst = ConstantRegistry.getDatabase(refName);
    return [...list].map((row) => ({ id: String(row.id), label: labelOf(cnst.full, row) }));
  }, [list, ready, failure, refName]);

  const modelLabel = dictLabel(l._, `${refName}.modelName`, refName);
  const selectLabel = l("base.selectModel", { model: modelLabel });
  const selected = picked?.id === value ? picked.label : undefined;
  const isFirst = page <= 1;
  const isLast = !hasNext || !!failure || !ready;
  const unlabeled = !!rows.length && rows.every((row) => !row.label);

  return (
    <div className={cn("flex w-full items-center gap-2", className)}>
      <button
        {...naming}
        ref={triggerRef}
        aria-haspopup="dialog"
        aria-labelledby={naming["aria-labelledby"] ? joinIds(naming["aria-labelledby"], valueId) : undefined}
        aria-required={undefined}
        className={buttonRecipe({ variant: "outline", size: "sm" }, "min-w-0 flex-1 justify-start")}
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        <AiOutlineSearch className="shrink-0 text-foreground/60" />
        <span id={valueId} className={cn("truncate", value ? (selected ? "" : "font-mono") : "text-foreground/60")}>
          {selected ?? value ?? selectLabel}
        </span>
      </button>
      {value ? (
        <button
          aria-label={l("base.clear")}
          className={buttonRecipe({ variant: "ghost", size: "icon" }, "size-8 shrink-0 text-foreground/60")}
          onClick={() => {
            setPicked(null);
            onChange(null);
            //? This button goes with the value it takes away.
            triggerRef.current?.focus();
          }}
          type="button"
        >
          <AiOutlineClose />
        </button>
      ) : null}
      <Modal
        className="max-w-xl"
        open={open}
        onCancel={() => {
          setOpen(false);
        }}
        title={selectLabel}
      >
        <div className="flex flex-col gap-2">
          <QueryMakerKey slice={slice} state={state} />
          <QueryMakerArgs className="mb-0" slice={slice} state={state} />
          {unlabeled ? (
            <div className="rounded-box border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-foreground/70">
              {l("base.rowsWithoutLabel", { model: refName, light: `Light${capitalize(refName)}` })}
            </div>
          ) : null}
          {failure ? (
            <LoadFailed error={failure.error} onRetry={() => setTries(tries + 1)} />
          ) : (
            <RefPickerRows
              loading={loading}
              onPick={(row) => {
                setPicked(row);
                onChange(row.id);
                setOpen(false);
              }}
              rows={rows}
              value={value}
            />
          )}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              aria-disabled={isFirst || undefined}
              className={buttonRecipe({ variant: "ghost", size: "sm" }, isFirst && "pointer-events-none opacity-50")}
              onClick={() => {
                if (!isFirst) setPage(page - 1);
              }}
              type="button"
            >
              {l("base.prev")}
            </button>
            <span className="text-xs text-foreground/60">{page}</span>
            <button
              aria-disabled={isLast || undefined}
              className={buttonRecipe({ variant: "ghost", size: "sm" }, isLast && "pointer-events-none opacity-50")}
              onClick={() => {
                if (!isLast) setPage(page + 1);
              }}
              type="button"
            >
              {l("base.next")}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
