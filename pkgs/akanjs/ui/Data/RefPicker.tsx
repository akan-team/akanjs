"use client";
import { cn, fetch, usePage } from "akanjs/client";
import { capitalize } from "akanjs/common";
import { ConstantRegistry, labelOf } from "akanjs/constant";
import { useEffect, useId, useMemo, useState } from "react";
import { AiOutlineClose, AiOutlineSearch } from "react-icons/ai";
import { buttonRecipe } from "../Button";
import { joinIds, useControlName } from "../controlName";
import { useRelationWindow } from "../Field/useRelationWindow";
import { LoadFailed } from "../Load/LoadFailed";
import { Modal } from "../Modal";
import { dictLabel } from "./dataText";
import { isReadyQuery, QueryMakerArgs, QueryMakerKey, type ResolvedQuerySetting, useQueryMaker } from "./QueryMaker";
import { RefPickerRows, type RefRow } from "./RefPickerRows";
import "../modelRuntime";

interface RefPickerProps {
  className?: string;
  /** The model this id points at, named by the filter arg's `ref`. */
  refName: string;
  value: string | null;
  onChange: (id: string | null) => void;
}

const pageSize = 20;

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
  const selectLabel = l.trans({ en: `Select ${modelLabel}`, ko: `${modelLabel} 선택` });
  const selected = picked?.id === value ? picked.label : undefined;
  const unlabeled = !!rows.length && rows.every((row) => !row.label);

  return (
    <div className={cn("flex w-full items-center gap-2", className)}>
      <button
        {...naming}
        aria-haspopup="dialog"
        aria-labelledby={naming["aria-labelledby"] ? joinIds(naming["aria-labelledby"], valueId) : undefined}
        aria-required={undefined}
        className={buttonRecipe({ variant: "outline", size: "sm" }, "min-w-0 flex-1 justify-start")}
        onClick={() => {
          setOpen(true);
        }}
        type="button"
      >
        <AiOutlineSearch className="shrink-0 text-foreground/50" />
        <span id={valueId} className={cn("truncate", value ? (selected ? "" : "font-mono") : "text-foreground/45")}>
          {selected ?? value ?? selectLabel}
        </span>
      </button>
      {value ? (
        <button
          aria-label={l("base.clear")}
          className={buttonRecipe({ variant: "ghost", size: "icon" }, "size-8 shrink-0 text-foreground/50")}
          onClick={() => {
            setPicked(null);
            onChange(null);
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
              {l.trans({
                en: `These rows show their id because "${refName}" has no label. Add a label() method to Light${capitalize(refName)}, or mark one field with { text: "title" }.`,
                ko: `"${refName}"에 라벨이 없어 id를 표시합니다. Light${capitalize(refName)}에 label() 메서드를 추가하거나 필드 하나에 { text: "title" }을 지정하세요.`,
              })}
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
              className={buttonRecipe({ variant: "ghost", size: "sm" })}
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
              }}
              type="button"
            >
              {l.trans({ en: "Prev", ko: "이전" })}
            </button>
            <span className="text-xs text-foreground/45">{page}</span>
            <button
              className={buttonRecipe({ variant: "ghost", size: "sm" })}
              disabled={!hasNext || !!failure || !ready}
              onClick={() => {
                setPage(page + 1);
              }}
              type="button"
            >
              {l.trans({ en: "Next", ko: "다음" })}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
