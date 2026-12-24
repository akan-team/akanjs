"use client";
import { cn, usePage } from "akanjs/client";
import { type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject, useId } from "react";
import { BiChevronDown, BiX } from "react-icons/bi";
import { TiDelete } from "react-icons/ti";
import { type ControlNameProps, joinIds } from "./controlName";
import type { LabelOption } from "./Select";

interface SelectControlProps<T> {
  naming: ControlNameProps;
  fieldRef: RefObject<HTMLDivElement | null>;
  listId: string;
  isOpen: boolean;
  /** Nothing to choose from, once whatever was loading is in. */
  isEmpty: boolean;
  activeIdx: number;
  disabled?: boolean;
  searchable?: boolean;
  multiple?: boolean;
  nullable?: boolean;
  placeholder?: string;
  selectClassName?: string;
  searchText: string;
  selectedValues: T[];
  hasSelection: boolean;
  labeledOptions: LabelOption<T>[];
  renderSelected?: (value: T) => ReactNode;
  setIsOpen: (isOpen: boolean) => void;
  close: () => void;
  focusField: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  onSearchText: (text: string) => void;
  onSelect: (value: T) => void;
  onClear: () => void;
}

export const SelectControl = <T,>({
  naming,
  fieldRef,
  listId,
  isOpen,
  isEmpty,
  activeIdx,
  disabled,
  searchable,
  multiple,
  nullable,
  placeholder,
  selectClassName,
  searchText,
  selectedValues,
  hasSelection,
  labeledOptions,
  renderSelected,
  setIsOpen,
  close,
  focusField,
  onKeyDown,
  onSearchText,
  onSelect,
  onClear,
}: SelectControlProps<T>) => {
  const { l } = usePage();
  const valueId = useId();
  // Off the value: options can lag behind it or never carry it, and dropping the chip blanks the field.
  // Off the whole list, not the filtered one: typing a search must not blank out what is selected.
  const labelOf = (v: T) => labeledOptions.find((option) => option.value === v)?.label ?? String(v);
  const selectedLabel = (v: T) => (renderSelected ? renderSelected(v) : labelOf(v));
  const activeId = isOpen && activeIdx >= 0 ? `${listId}-${activeIdx}` : undefined;
  // The button pressed goes away with what it removed, so focus moves to the field. A tap leaves a search box alone:
  // focus there brings a phone's keyboard up.
  const run = (e: MouseEvent<HTMLButtonElement>, action: () => void) => {
    e.stopPropagation();
    e.preventDefault();
    action();
    if (!searchable || e.detail === 0) focusField();
  };

  return (
    // The clear button is drawn over the box but stands beside it: a combobox reads out all it holds as its value.
    <div className="flex items-center">
      <div
        {...naming}
        ref={fieldRef}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-disabled={disabled}
        aria-activedescendant={searchable ? undefined : activeId}
        tabIndex={disabled || searchable ? -1 : 0}
        data-open={isOpen}
        className={cn(
          "flex h-auto min-h-[40px] w-full shrink-0 cursor-pointer items-center rounded-field border border-input px-0 py-1 pr-5 pl-1 focus:outline-hidden",
          "bg-background focus-visible:border-primary data-[open=true]:border-primary",
          disabled && "pointer-events-none opacity-50",
          selectClassName,
          isOpen && "border-border",
        )}
        onKeyDown={onKeyDown}
        onClick={() => {
          if (disabled) return;
          if (isOpen) close();
          else setIsOpen(true);
        }}
      >
        <span className="flex w-full flex-wrap items-center gap-1">
          {multiple ? (
            <span id={valueId} className="contents">
              {selectedValues.map((v, index) => (
                <div
                  key={index}
                  className="flex items-center gap-2 rounded-field bg-primary px-2 py-1 text-xs text-primary-foreground"
                >
                  {selectedLabel(v)}
                  <button
                    type="button"
                    aria-label={l("base.removeItem", { name: String(labelOf(v)) })}
                    disabled={disabled}
                    onClick={(e) => run(e, () => onSelect(v))}
                    className="opacity-50 duration-300 hover:opacity-100"
                  >
                    <BiX className="text-base" />
                  </button>
                </div>
              ))}
            </span>
          ) : null}
          {!multiple && hasSelection ? (
            <div id={valueId} className="px-2 py-1">
              {selectedLabel(selectedValues[0] as T)}
            </div>
          ) : null}
          {!hasSelection && !searchable && placeholder ? (
            <span className="px-2 py-1 text-muted-foreground">{placeholder}</span>
          ) : null}
          {searchable ? (
            <input
              {...naming}
              type="text"
              aria-describedby={joinIds(hasSelection && valueId, naming["aria-describedby"])}
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-controls={listId}
              aria-activedescendant={activeId}
              disabled={disabled}
              className="w-full flex-1 border-none bg-transparent shadow-none outline-none focus:border-none focus:shadow-none focus:outline-none"
              placeholder={hasSelection ? "" : placeholder}
              value={searchText}
              onChange={(e) => {
                if (!isOpen) setIsOpen(true);
                onSearchText(e.target.value);
              }}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                setIsOpen(!isOpen);
              }}
            />
          ) : null}
        </span>
        <BiChevronDown
          className={cn("absolute top-1/2 right-2 -translate-y-1/2 text-lg duration-100", isOpen && "rotate-180")}
        />
      </div>
      {nullable && hasSelection ? (
        <button
          type="button"
          aria-label={l("base.clear")}
          data-dropdown-keep-open
          disabled={disabled}
          className={cn(
            "absolute right-8 z-2 flex h-10 max-h-full items-center text-lg duration-300 hover:opacity-50",
            disabled ? "pointer-events-none opacity-50" : "hover:cursor-pointer",
          )}
          onClick={(e) => run(e, onClear)}
        >
          <TiDelete />
        </button>
      ) : null}
      <span aria-live="polite" className="sr-only">
        {isOpen && isEmpty ? l("base.noOptions") : null}
      </span>
    </div>
  );
};
