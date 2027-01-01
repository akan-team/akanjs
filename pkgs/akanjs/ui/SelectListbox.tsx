"use client";
import { cn, usePage } from "akanjs/client";
import { memo, type ReactNode, type RefObject, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { BiCheck } from "react-icons/bi";
import { BsQuestionCircleFill } from "react-icons/bs";
import type { ControlNameProps } from "./controlName";
import { Spin } from "./Loading/Spin";
import { overlayZ, type useOverlayLayerProps } from "./overlayLayer";
import type { useOverlayPosition } from "./overlayPosition";
import type { LabelOption } from "./Select";
import { createOverridable } from "./UiOverride";

// Not `Loading.Spin`: that namespace reaches the `akanjs/ui` barrel, whose cycle back through `Field/index.tsx`
// half-initializes `Field/Relation`. A slot is looked up at render, so binding the name twice is harmless.
const LoadingSpin = /* @__PURE__ */ createOverridable("LoadingSpin", Spin);

interface OptionRowProps<T> {
  id: string;
  idx: number;
  /** `null` is the clear row. */
  row: LabelOption<T> | null;
  isSelected: boolean;
  isActive: boolean;
  className?: string;
  placeholder?: string;
  renderOption?: (value: T) => ReactNode;
  onPick: (idx: number, isTouch: boolean) => void;
}

const DrawnOptionRow = <T,>({
  id,
  idx,
  row,
  isSelected,
  isActive,
  className,
  placeholder,
  renderOption,
  onPick,
}: OptionRowProps<T>) => {
  const { l } = usePage();
  return (
    <div className="group [contain-intrinsic-size:auto_2.8rem] [content-visibility:auto]">
      <div
        id={id}
        role="option"
        aria-selected={isSelected}
        data-idx={idx}
        data-active={isActive}
        className={cn(
          "relative mx-1 my-0.5 cursor-pointer rounded-field p-2 transition-colors last:border-b-0 hover:bg-muted data-[active=true]:bg-muted",
          !row && "text-foreground/60",
          className,
          isSelected && "bg-primary/10 text-popover-foreground",
        )}
        onClick={(e) => onPick(idx, (e.nativeEvent as PointerEvent).pointerType === "touch")}
      >
        {row ? (renderOption ? renderOption(row.value) : row.label) : (placeholder ?? l("base.noSelection"))}
        <div className="absolute inset-e-2 top-1/2 -translate-y-1/2 flex-wrap duration-200">
          <div className={cn("duration-200", isSelected ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0")}>
            <BiCheck />
          </div>
        </div>
      </div>
      <div className="h-px w-full px-2 group-last:hidden">
        <div className="size-full bg-foreground/10" />
      </div>
    </div>
  );
};
const OptionRow = memo(DrawnOptionRow) as typeof DrawnOptionRow;

interface SelectListboxProps<T> {
  naming: ControlNameProps;
  portal: HTMLElement | null;
  optionsRef: RefObject<HTMLDivElement | null>;
  listId: string;
  isOpen: boolean;
  /** Whether it holds its rows: while open, and while closing. */
  isDrawn: boolean;
  multiple?: boolean;
  overlayLayerProps: ReturnType<typeof useOverlayLayerProps>;
  position: ReturnType<typeof useOverlayPosition>;
  selectorClassName?: string;
  selectedClassName?: string;
  placeholder?: string;
  rows: (LabelOption<T> | null)[];
  selectedValues: T[];
  hasSelection: boolean;
  activeIdx: number;
  /** Whether the search left any option, the clear row aside. */
  hasOptions: boolean;
  loading?: boolean;
  empty?: ReactNode;
  renderOption?: (value: T) => ReactNode;
  commit: (idx: number) => void;
  focusField: () => void;
}

export const SelectListbox = <T,>({
  naming,
  portal,
  optionsRef,
  listId,
  isOpen,
  isDrawn,
  multiple,
  overlayLayerProps,
  position,
  selectorClassName,
  selectedClassName,
  placeholder,
  rows,
  selectedValues,
  hasSelection,
  activeIdx,
  hasOptions,
  loading,
  empty,
  renderOption,
  commit,
  focusField,
}: SelectListboxProps<T>) => {
  const { l } = usePage();
  const latest = useRef({ commit, focusField });
  useEffect(() => {
    latest.current = { commit, focusField };
  });
  const onPick = useCallback((idx: number, isTouch: boolean) => {
    latest.current.commit(idx);
    //? Focus on a search box brings a phone's keyboard up, so a tapped option leaves it where it was.
    if (!isTouch) latest.current.focusField();
  }, []);
  const selected = (v: T) => (multiple ? selectedValues.includes(v) : v === selectedValues[0]);
  if (!portal) return null;
  return createPortal(
    <div
      ref={optionsRef}
      id={listId}
      role="listbox"
      aria-label={naming["aria-label"]}
      aria-labelledby={naming["aria-labelledby"]}
      aria-multiselectable={multiple}
      aria-hidden={!isOpen}
      {...overlayLayerProps}
      data-open={isOpen}
      // Inline: a computed position cannot be a class.
      style={{
        position: "fixed",
        zIndex: overlayZ.select,
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        width: position?.anchorWidth,
        visibility: position ? undefined : "hidden",
      }}
      className={cn(
        "scrollbar-thin scrollbar-thumb-foreground/20 scrollbar-track-foreground/40 overflow-y-auto rounded-box border border-border bg-popover text-popover-foreground shadow-lg",
        // max-height because height cannot ease to `auto`; easing anything else would lag the fixed
        // top/left behind the field on scroll.
        "origin-center transition-[max-height] duration-200 data-[open=false]:max-h-0 data-[open=false]:border-none data-[open=true]:max-h-[min(270px,calc(100dvh-1rem))] data-[open=true]:border",
        selectorClassName,
      )}
    >
      {(isDrawn ? rows : []).map((row, idx) => {
        const isSelected = row ? selected(row.value) : !hasSelection;
        return (
          <OptionRow<T>
            key={idx}
            id={`${listId}-${idx}`}
            idx={idx}
            row={row}
            isSelected={isSelected}
            isActive={idx === activeIdx}
            className={!multiple && isSelected ? selectedClassName : undefined}
            placeholder={placeholder}
            renderOption={renderOption}
            onPick={onPick}
          />
        );
      })}
      {hasOptions || !isDrawn ? null : loading ? (
        <div className="flex size-full items-center justify-center p-4">
          <LoadingSpin />
        </div>
      ) : (
        (empty ?? (
          <div className="flex size-full flex-col items-center justify-center gap-2 p-2 text-center text-5xl text-foreground/60">
            <BsQuestionCircleFill />
            <div className="text-sm">{l("base.noOptions")}</div>
          </div>
        ))
      )}
    </div>,
    portal,
  );
};
